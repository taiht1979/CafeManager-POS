/**
 * Đồng bộ đơn đang mở theo bàn (localStorage 'pos_table_orders') giữa các thiết bị qua /api/open-orders.
 *
 * Cách hoạt động:
 *  - localStorage vẫn là nguồn dữ liệu cho giao diện (các hàm cũ không phải sửa). Mọi lần ghi 'pos_table_orders'
 *    được bắt lại (patch Storage.setItem) và gửi lên máy chủ theo từng bàn.
 *  - Mỗi bàn trên máy chủ có Version. Ghi kèm baseVersion: nếu thiết bị khác đã sửa trước thì máy chủ trả 409 và
 *    máy này TRỘN BA CHIỀU (bản gốc lần đồng bộ trước, bản máy này, bản máy chủ) theo từng dòng món rồi gửi lại:
 *    số lượng mỗi món = bản máy chủ + (bản máy này - bản gốc). Các trường khác (khách, giảm giá, trạng thái...):
 *    bên nào đổi thì lấy bên đó, cả hai cùng đổi thì lấy của máy chủ.
 *  - Bàn bị thanh toán/xóa ở máy khác trong lúc máy này vừa thêm món: chỉ giữ phần món mới thêm (không hồi sinh
 *    các món đã thanh toán). Ngược lại, máy này vừa thanh toán mà máy khác vừa thêm món: chỉ giữ phần món mới đó.
 *  - Cứ 4 giây kéo trạng thái mới từ máy chủ về. Bàn đang có thay đổi chưa gửi thì không bị ghi đè khi kéo.
 *  - Mất mạng: thay đổi vẫn nằm ở localStorage và được gửi lại ở lượt sau. Ảnh chụp trạng thái máy chủ
 *    (key 'open_orders_sync_snapshot') giúp nhận ra bàn đã bị thanh toán/xóa ở máy khác trong lúc offline.
 *  - Chỉ chạy khi đã đăng nhập thật (JWT). Chế độ demo offline không đụng tới máy chủ.
 */
(function (global) {
    const ORDERS_KEY = 'pos_table_orders';
    let SNAP_KEY = 'open_orders_sync_snapshot';
    const POLL_MS = 4000;

    let snapshot = {};        // key -> { version, json }  (json = canonical string của Data trên máy chủ)
    let running = false;
    let inFlight = false;
    let again = false;
    let onRemoteChange = null;
    let onNotice = null;
    let timer = null;

    function canon(v) {
        if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
        if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
        return JSON.stringify(v === undefined ? null : v);
    }

    const readLocal = () => { try { return JSON.parse(localStorage.getItem(ORDERS_KEY) || '{}') || {}; } catch (e) { return {}; } };
    // Ảnh chụp tách theo quán để đăng nhập quán khác trên cùng trình duyệt không bị nhầm là "bàn đã bị xóa"
    function scopeSnapshotKey() {
        try {
            const t = localStorage.getItem('cafemanager_auth_token') || '';
            const payload = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
            SNAP_KEY = 'open_orders_sync_snapshot_' + (payload.storeId || '0');
        } catch (e) { SNAP_KEY = 'open_orders_sync_snapshot'; }
    }
    function loadSnapshot() {
        scopeSnapshotKey(); try { snapshot = JSON.parse(localStorage.getItem(SNAP_KEY) || '{}') || {}; } catch (e) { snapshot = {}; } }
    const saveSnapshot = () => { try { localStorage.setItem(SNAP_KEY, JSON.stringify(snapshot)); } catch (e) {} };

    // Ghi localStorage mà không kích hoạt lượt đẩy mới
    let silent = false;
    function writeLocal(obj) {
        silent = true;
        try { localStorage.setItem(ORDERS_KEY, JSON.stringify(obj)); } finally { silent = false; }
    }

    // ----- Trộn giỏ hàng -----
    const lineKey = (l) => [l.id, l.name, l.size || '', l.note || '', canon(l.toppings || []), l.unitPrice].join('|');

    function aggregate(cart) {
        const m = new Map();
        for (const l of (cart || [])) {
            const k = lineKey(l), q = Number(l.quantity) || 0;
            const cur = m.get(k);
            if (cur) cur.qty += q; else m.set(k, { line: l, qty: q });
        }
        return m;
    }

    function withQty(line, qty) {
        const out = Object.assign({}, line, { quantity: qty });
        // POS mẫu lưu itemTotal = thành tiền cả dòng; waiter lưu theo đơn giá. Chỉ cập nhật khi đúng kiểu "cả dòng".
        const oldQty = Number(line.quantity) || 0;
        if (oldQty > 0 && Number(line.itemTotal) === Number(line.unitPrice) * oldQty && oldQty !== qty) out.itemTotal = Number(line.unitPrice) * qty;
        return out;
    }

    // Số lượng mỗi món = server + (local - base), tối thiểu 0. Thứ tự: theo bản máy chủ, rồi món mới của máy này.
    function mergeCarts(base, local, server) {
        const b = aggregate(base), l = aggregate(local), s = aggregate(server);
        const keys = [...s.keys(), ...[...l.keys()].filter(k => !s.has(k))];
        const out = [];
        for (const k of keys) {
            const bq = b.has(k) ? b.get(k).qty : 0, lq = l.has(k) ? l.get(k).qty : 0, sq = s.has(k) ? s.get(k).qty : 0;
            const qty = Math.max(0, sq + (lq - bq));
            if (qty > 0) out.push(withQty((s.get(k) || l.get(k)).line, qty));
        }
        return out;
    }

    // order.sent = { khóa dòng món: số ly đã gửi pha chế }. Cộng dồn theo thay đổi của từng máy, giống số lượng món.
    function combineSent(base, local, server) {
        const b = base || {}, l = local || {}, s = server || {}, out = {};
        for (const k of new Set([...Object.keys(l), ...Object.keys(s)])) {
            const q = (s[k] || 0) + (l[k] || 0) - (b[k] || 0);
            if (q > 0) out[k] = q;
        }
        return out;
    }

    // Đơn chỉ gồm phần món mới so với bản gốc (kèm phần "đã gửi pha chế" tương ứng); null nếu không có món mới
    function deltaOrder(base, other) {
        const cart = deltaCart((base || {}).cart, other.cart);
        if (!cart.length) return null;
        const out = Object.assign({}, other, { cart });
        if (other.sent) out.sent = combineSent((base || {}).sent, other.sent, {});
        return out;
    }

    // Các món chưa gửi pha chế của một đơn (số lượng còn thiếu so với order.sent)
    function unsentLines(order) {
        const sent = (order && order.sent) || {}, out = [];
        for (const [k, v] of aggregate((order || {}).cart)) {
            const q = v.qty - (sent[k] || 0);
            if (q > 0) out.push(withQty(v.line, q));
        }
        return out;
    }

    function markSent(order) {
        const sent = Object.assign({}, order.sent);
        for (const [k, v] of aggregate(order.cart)) sent[k] = Math.max(sent[k] || 0, v.qty);
        order.sent = sent;
    }

    function mergeOrders(base, local, server) {
        const b = base || {}, out = {};
        for (const f of new Set([...Object.keys(b), ...Object.keys(local), ...Object.keys(server)])) {
            if (f === 'cart' || f === 'sent') continue;
            const bj = canon(b[f]), lj = canon(local[f]), sj = canon(server[f]);
            const v = (lj !== bj && sj === bj) ? local[f] : server[f];   // chỉ máy này đổi -> lấy máy này; còn lại lấy máy chủ
            if (v !== undefined) out[f] = v;
        }
        out.cart = mergeCarts(b.cart, local.cart, server.cart);
        if (local.sent || server.sent) out.sent = combineSent(b.sent, local.sent, server.sent);
        return out;
    }

    // Các món có số lượng tăng so với bản gốc (món mới thêm sau thời điểm gốc)
    function deltaCart(base, other) {
        const b = aggregate(base), o = aggregate(other), out = [];
        for (const [k, v] of o) {
            const diff = v.qty - (b.has(k) ? b.get(k).qty : 0);
            if (diff > 0) out.push(withQty(v.line, diff));
        }
        return out;
    }

    function notice(msg) { if (typeof onNotice === 'function') onNotice(msg); }

    // Tên bàn để hiện trong thông báo
    function label(key) {
        if (key === 'takeaway') return 'Đơn mang đi';
        try {
            const t = (JSON.parse(localStorage.getItem('admin_store_tables') || '[]') || []).find(x => String(x.id) === key);
            if (t) return t.name;
        } catch (e) {}
        return 'Bàn ' + key;
    }

    function hasSession() { return !!(global.CafeCatalog && global.CafeCatalog.hasServerSession()); }

    async function call(method, path, body) {
        const res = await fetch(path, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined
        });
        let json = null;
        try { json = await res.json(); } catch (e) {}
        return { status: res.status, json };
    }

    // Ghi kết quả đồng bộ của MỘT bàn. Luôn đọc lại localStorage ngay trước khi ghi (người dùng có thể vừa sửa bàn khác
    // trong lúc chờ mạng) và báo giao diện nạp lại ngay để biến trong bộ nhớ không ghi đè bản mới bằng bản cũ.
    function commitTable(key, order) {
        const local = readLocal();
        if (order) local[key] = order; else delete local[key];
        writeLocal(local);
        saveSnapshot();
        if (typeof onRemoteChange === 'function') onRemoteChange([key]);
    }

    async function pushOnce() {
        // Bàn mới hoặc đã sửa
        for (const key of Object.keys(readLocal())) {
            const data = readLocal()[key];
            if (!data || !Array.isArray(data.cart)) continue;
            const json = canon(data);
            const snap = snapshot[key];
            if (snap && snap.json === json) continue;
            const r = await call('PUT', '/api/open-orders/' + encodeURIComponent(key), { data, baseVersion: snap ? snap.version : 0 });
            if (r.status === 200 && r.json && r.json.success) {
                snapshot[key] = { version: r.json.data.Version, json };
            } else if (r.status === 409 && r.json) {
                const cur = r.json.current || null;
                const base = snap ? JSON.parse(snap.json) : { cart: [] };
                const now = readLocal()[key];                              // bản mới nhất, kể cả sửa trong lúc chờ mạng
                again = true;
                if (!now) continue;                                        // vừa thanh toán/xóa ở máy này: để phần xóa bên dưới xử lý
                if (cur && canon(cur.Data) === json) {
                    snapshot[key] = { version: cur.Version, json };        // hai máy ghi cùng nội dung
                } else if (cur) {
                    // Trộn: gốc = lần đồng bộ trước của máy này; lượt sau gửi bản đã trộn với version mới của máy chủ
                    const merged = mergeOrders(base, now, cur.Data);
                    snapshot[key] = { version: cur.Version, json: canon(cur.Data) };
                    commitTable(key, merged.cart.length ? merged : null);
                    notice(label(key) + ': đã gộp thay đổi của máy này với thiết bị khác.');
                } else {
                    // Bàn đã bị thanh toán/hủy ở máy khác: chỉ giữ món mới thêm sau thời điểm gốc, tạo thành đơn mới
                    const fresh = deltaOrder(base, now);
                    delete snapshot[key];
                    commitTable(key, fresh);
                    notice(label(key) + ' đã được thanh toán/hủy ở thiết bị khác' + (fresh ? ' - chỉ giữ lại các món mới thêm của máy này.' : '.'));
                }
            } else if (r.status === 400 || r.status === 403) {
                // Dữ liệu bị từ chối vĩnh viễn: ghi nhận để không lặp lại mãi
                snapshot[key] = { version: (snap && snap.version) || 0, json };
                notice('Máy chủ từ chối lưu đơn ' + label(key) + ' (' + ((r.json && r.json.error) || r.status) + ').');
            } else {
                throw new Error('push failed ' + r.status);            // 401/5xx: thử lại lượt sau
            }
        }

        // Bàn đã bị xóa ở máy này (thanh toán, hủy, chuyển bàn)
        for (const key of Object.keys(snapshot)) {
            if (readLocal()[key]) continue;
            const snap = snapshot[key];
            if (!snap.version) { delete snapshot[key]; continue; }
            const r = await call('DELETE', '/api/open-orders/' + encodeURIComponent(key) + '?baseVersion=' + snap.version);
            if (r.status === 200) {
                delete snapshot[key];
            } else if (r.status === 409 && r.json && r.json.current) {
                // Máy này vừa thanh toán/xóa nhưng thiết bị khác vừa sửa: chỉ giữ món mới của họ, không hồi sinh món đã thanh toán
                const cur = r.json.current;
                const fresh = deltaOrder(JSON.parse(snap.json), cur.Data);
                const now = readLocal()[key];                              // bàn vừa được mở lại trong lúc chờ mạng
                snapshot[key] = { version: cur.Version, json: canon(cur.Data) };
                again = true;                                              // lượt sau: gửi bản rút gọn hoặc xóa hẳn
                if (fresh) {
                    commitTable(key, now ? mergeOrders({ cart: [] }, now, fresh) : fresh);
                    notice(label(key) + ' vừa có món mới từ thiết bị khác nên được giữ lại (chỉ các món mới).');
                }
            } else if (r.status === 400 || r.status === 403) {
                delete snapshot[key];
            } else {
                throw new Error('delete failed ' + r.status);
            }
        }
        saveSnapshot();
    }

    async function pullOnce() {
        const r = await call('GET', '/api/open-orders');
        if (r.status !== 200 || !r.json || !r.json.success) throw new Error('pull failed ' + r.status);
        const server = {};
        for (const row of r.json.data) server[row.TableKey] = row;
        const local = readLocal();
        const changed = [];

        for (const key of Object.keys(server)) {
            const row = server[key];
            const snap = snapshot[key];
            if (snap && snap.version === row.Version) continue;                 // không có gì mới
            const localJson = local[key] ? canon(local[key]) : null;
            const clean = snap ? localJson === snap.json : localJson === null;  // máy này chưa sửa gì kể từ lần đồng bộ trước
            if (!clean) continue;                                               // có thay đổi chưa gửi: để lượt push xử lý (409 nếu xung đột)
            local[key] = row.Data;
            snapshot[key] = { version: row.Version, json: canon(row.Data) };
            changed.push(key);
        }
        // Bàn đã biến mất trên máy chủ (thanh toán/hủy ở máy khác)
        for (const key of Object.keys(snapshot)) {
            if (server[key]) continue;
            const localJson = local[key] ? canon(local[key]) : null;
            if (localJson === snapshot[key].json || localJson === null) {
                delete local[key]; delete snapshot[key]; changed.push(key);
            }
        }
        if (changed.length) writeLocal(local);
        saveSnapshot();
        return changed;
    }

    async function syncNow() {
        if (!running || !hasSession()) return;
        if (inFlight) { again = true; return; }
        inFlight = true;
        try {
            let rounds = 0;
            do {
                again = false;
                if (++rounds > 6) break;
                await pushOnce();
                const changed = await pullOnce();
                if (changed.length && typeof onRemoteChange === 'function') onRemoteChange(changed);
            } while (again);
        } catch (e) {
            /* mất mạng/401/5xx: giữ nguyên localStorage, lượt sau thử lại */
        } finally {
            inFlight = false;
        }
    }

    // Bắt mọi lần ghi 'pos_table_orders' để đẩy lên máy chủ ngay
    const origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
        origSetItem.apply(this, arguments);
        if (running && !silent && this === global.localStorage && k === ORDERS_KEY) setTimeout(syncNow, 150);
    };

    function start(opts) {
        if (running || !hasSession()) return false;
        opts = opts || {};
        onRemoteChange = opts.onRemoteChange || null;
        onNotice = opts.onNotice || null;
        loadSnapshot();
        running = true;
        syncNow();
        timer = setInterval(syncNow, POLL_MS);
        global.addEventListener('online', syncNow);
        return true;
    }

    function stop() { running = false; if (timer) clearInterval(timer); timer = null; }

    global.CafeOpenOrders = { start, stop, syncNow, _canon: canon, unsentLines, markSent, _merge: { mergeCarts, mergeOrders, deltaCart, deltaOrder } };
})(window);
