/**
 * Đồng bộ đơn đang mở theo bàn (localStorage 'pos_table_orders') giữa các thiết bị qua /api/open-orders.
 *
 * Cách hoạt động:
 *  - localStorage vẫn là nguồn dữ liệu cho giao diện (các hàm cũ không phải sửa). Mọi lần ghi 'pos_table_orders'
 *    được bắt lại (patch Storage.setItem) và gửi lên máy chủ theo từng bàn.
 *  - Mỗi bàn trên máy chủ có Version. Ghi kèm baseVersion: nếu thiết bị khác đã sửa trước thì máy chủ trả 409 và
 *    BẢN CỦA MÁY CHỦ THẮNG (thay đổi chưa lưu của máy này bị bỏ, có thông báo). Không tự trộn giỏ hàng.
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

    function notice(msg) { if (typeof onNotice === 'function') onNotice(msg); }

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

    // Máy chủ thắng: nhận bản của máy chủ cho một bàn (current = null nghĩa là bàn đã bị xóa/thanh toán)
    function adoptServer(key, current, local) {
        if (current) {
            local[key] = current.Data;
            snapshot[key] = { version: current.Version, json: canon(current.Data) };
        } else {
            delete local[key];
            delete snapshot[key];
        }
    }

    async function pushOnce() {
        const local = readLocal();
        const changedFromServer = [];
        let mutatedLocal = false;

        // Bàn mới hoặc đã sửa
        for (const key of Object.keys(local)) {
            const data = local[key];
            if (!data || !Array.isArray(data.cart)) continue;
            const json = canon(data);
            const snap = snapshot[key];
            if (snap && snap.json === json) continue;
            const r = await call('PUT', '/api/open-orders/' + encodeURIComponent(key), { data, baseVersion: snap ? snap.version : 0 });
            if (r.status === 200 && r.json && r.json.success) {
                snapshot[key] = { version: r.json.data.Version, json };
            } else if (r.status === 409 && r.json) {
                const cur = r.json.current || null;
                if (cur && canon(cur.Data) === json) {
                    snapshot[key] = { version: cur.Version, json };        // hai máy ghi cùng nội dung
                } else {
                    adoptServer(key, cur, local); mutatedLocal = true; changedFromServer.push(key);
                    notice(cur ? 'Đơn bàn ' + key + ' vừa được thiết bị khác cập nhật - đã tải bản mới nhất, thay đổi chưa lưu của máy này bị bỏ.'
                               : 'Đơn bàn ' + key + ' đã được thanh toán/hủy ở thiết bị khác - thay đổi chưa lưu của máy này bị bỏ.');
                }
            } else if (r.status === 400 || r.status === 403) {
                // Dữ liệu bị từ chối vĩnh viễn: ghi nhận để không lặp lại mãi
                snapshot[key] = { version: (snap && snap.version) || 0, json };
                notice('Máy chủ từ chối lưu đơn bàn ' + key + ' (' + ((r.json && r.json.error) || r.status) + ').');
            } else {
                throw new Error('push failed ' + r.status);            // 401/5xx: thử lại lượt sau
            }
        }

        // Bàn đã bị xóa ở máy này (thanh toán, hủy, chuyển bàn)
        for (const key of Object.keys(snapshot)) {
            if (local[key]) continue;
            const snap = snapshot[key];
            if (!snap.version) { delete snapshot[key]; continue; }
            const r = await call('DELETE', '/api/open-orders/' + encodeURIComponent(key) + '?baseVersion=' + snap.version);
            if (r.status === 200) {
                delete snapshot[key];
            } else if (r.status === 409 && r.json && r.json.current) {
                // Thiết bị khác vừa thêm món sau khi mình xóa: giữ lại đơn của họ (món mới chưa thanh toán)
                adoptServer(key, r.json.current, local); mutatedLocal = true; changedFromServer.push(key);
                notice('Bàn ' + key + ' vừa có món mới từ thiết bị khác nên được giữ lại.');
            } else if (r.status === 400 || r.status === 403) {
                delete snapshot[key];
            } else {
                throw new Error('delete failed ' + r.status);
            }
        }

        if (mutatedLocal) writeLocal(local);
        saveSnapshot();
        return changedFromServer;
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
            do {
                again = false;
                const a = await pushOnce();
                const b = await pullOnce();
                const changed = a.concat(b);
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

    global.CafeOpenOrders = { start, stop, syncNow, _canon: canon };
})(window);
