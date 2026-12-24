// Với DATABASE_URL (Postgres thật) cần DB sạch mỗi lần chạy: các test tạo nhân viên/đơn hàng cố định.
// Chạy: npm test   (mock mode) hoặc DATABASE_URL=... npm test (kiểm thử với Postgres thật)
process.env.NODE_ENV = 'development';
process.env.VERCEL = '';
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../api/index.js');

let base;
let server;
test.before(async () => {
    await new Promise(r => { server = app.listen(0, r); });
    base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, json: await res.json().catch(() => null) };
};
const login = async (username, password) => (await call('POST', '/auth/login', { body: { username, password } })).json.token;

test('đăng nhập đúng/sai mật khẩu, PIN không thay được mật khẩu', async () => {
    assert.equal((await call('POST', '/auth/login', { body: { username: 'manager', password: 'Manager@2026!' } })).status, 200);
    assert.equal((await call('POST', '/auth/login', { body: { username: 'manager', password: 'sai' } })).status, 401);
    assert.equal((await call('POST', '/auth/login', { body: { username: 'manager', password: '8888' } })).status, 401);
    assert.equal((await call('POST', '/auth/pin', { body: { pin: '8888' } })).status, 200);
    assert.equal((await call('POST', '/auth/pin', { body: { pin: '12' } })).status, 400);
});

test('API không có token bị chặn; token giả/không chữ ký bị từ chối', async () => {
    for (const p of ['/staff', '/menu', '/tables', '/orders', '/stores', '/barista/tickets']) {
        assert.equal((await call('GET', p)).status, 401, p);
    }
    assert.equal((await call('DELETE', '/staff/5')).status, 401);
    const forged = Buffer.from(JSON.stringify({ role: 'SuperAdmin', storeId: 1 })).toString('base64');
    assert.equal((await call('GET', '/staff', { token: forged })).status, 401);
    const wrongKey = jwt.sign({ role: 'StoreOwner', storeId: 1 }, 'khac');
    assert.equal((await call('GET', '/staff', { token: wrongKey })).status, 401);
    const none = jwt.sign({ role: 'StoreOwner', storeId: 1 }, '', { algorithm: 'none' });
    assert.equal((await call('GET', '/staff', { token: none })).status, 401);
});

test('phân quyền theo vai trò', async () => {
    const cashier = await login('cashier', 'Cashier@1234!');
    const manager = await login('manager', 'Manager@2026!');
    const superadmin = await login('superadmin', 'SuperAdmin@2026!');
    assert.equal((await call('GET', '/staff', { token: cashier })).status, 403);
    assert.equal((await call('POST', '/menu', { token: cashier, body: { name: 'x' } })).status, 403);
    assert.equal((await call('POST', '/orders/void', { token: cashier, body: { code: 'A' } })).status, 403);
    assert.equal((await call('GET', '/menu', { token: cashier })).status, 200);
    assert.ok([200, 404].includes((await call('POST', '/orders/void', { token: manager, body: { code: 'A' } })).status)); // 404 khi chạy với DB thật (không có đơn)
    assert.equal((await call('GET', '/stores', { token: manager })).status, 403);
    assert.equal((await call('GET', '/stores', { token: superadmin })).status, 200);
    assert.equal((await call('GET', '/menu', { token: superadmin })).status, 403);
});

test('GET /staff không lộ mật khẩu; PIN trùng bị từ chối; không tự xóa mình', async () => {
    const manager = await login('manager', 'Manager@2026!');
    const r = await call('GET', '/staff', { token: manager });
    assert.ok(r.json.data.length >= 4);
    for (const s of r.json.data) { assert.equal(s.Password, undefined); assert.equal(s.PasswordHash, undefined); }
    const dup = await call('POST', '/staff', { token: manager, body: { name: 'Trùng', role: 'Waiter', pin: '1234', username: 'trung' } });
    assert.equal(dup.status, 409);
    const bad = await call('POST', '/staff', { token: manager, body: { name: 'X', role: 'SuperAdmin', pin: '7777' } });
    assert.equal(bad.status, 400);
    const ok = await call('POST', '/staff', { token: manager, body: { name: 'Mới', role: 'Waiter', pin: '7777', username: 'moi' } });
    assert.equal(ok.status, 200);
    assert.equal((await call('POST', '/auth/login', { body: { username: 'moi', password: '7777' } })).status, 200);
    const me = jwt.decode(manager).uid;
    assert.equal((await call('DELETE', '/staff/' + me, { token: manager })).status, 400);
});

test('StoreID lấy từ token, client không giả được store khác', async () => {
    const manager = await login('manager', 'Manager@2026!');
    const r = await call('POST', '/menu', { token: manager, body: { name: 'Món X', price: 1000, storeId: 999 } });
    assert.equal(r.status, 200);
    const list = await call('GET', '/menu?store_id=999', { token: manager });
    assert.ok(list.json.data.every(m => (m.StoreID ?? m.storeid) === 1));
});

test('JSON sai cú pháp trả JSON 400', async () => {
    const res = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).success, false);
});

test('bàn: thêm bằng id timestamp, sửa, xóa, trạng thái sai bị từ chối', async () => {
    const manager = await login('manager', 'Manager@2026!');
    const clientId = Date.now();
    const made = await call('POST', '/tables', { token: manager, body: { id: clientId, name: 'Bàn Test', area: 'Sân Vườn', capacity: 6, status: 'active' } });
    assert.equal(made.status, 200);
    const tid = made.json.data.TableID;
    assert.ok(tid, 'phải tạo bản ghi mới thay vì update id timestamp');
    if (process.env.DATABASE_URL) assert.notEqual(tid, clientId);
    const upd = await call('POST', '/tables', { token: manager, body: { id: tid, name: 'Bàn Test 2', status: 'maintenance', capacity: '8' } });
    assert.equal(upd.status, 200);
    let list = await call('GET', '/tables', { token: manager });
    const row = list.json.data.find(t => t.TableID === tid);
    assert.equal(row.TableName, 'Bàn Test 2');
    assert.equal(row.Status, 'Maintenance');
    assert.equal(row.Capacity, 8);
    assert.equal((await call('POST', '/tables', { token: manager, body: { name: 'x', status: 'zzz' } })).status, 400);
    const cashier = await login('cashier', 'Cashier@1234!');
    assert.equal((await call('POST', '/tables', { token: cashier, body: { name: 'x' } })).status, 403);
    assert.equal((await call('DELETE', '/tables/' + tid, { token: manager })).status, 200);
    list = await call('GET', '/tables', { token: manager });
    assert.ok(!list.json.data.some(t => t.TableID === tid));
});

test('hóa đơn POS: lưu, idempotent, chi tiết, hủy, kiểm tra dữ liệu, tách theo quán/vai trò', async () => {
    const cashier = await login('cashier', 'Cashier@1234!');
    const manager = await login('manager', 'Manager@2026!');
    const waiter = await login('waiter', 'Waiter@2345!');
    const code = 'INV-T' + Date.now();
    const payload = {
        code, tableId: '1', tableName: 'Bàn 01', payMethod: 'Tiền mặt', cashier: 'Thu ngân',
        subtotal: 126000, discount: 0, tax: 10080, total: 136080,
        items: [
            { id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 43000, quantity: 2, note: 'Size L • 100% Đá', itemTotal: 43000 },
            { id: 1700000000001, name: 'Món không có trong DB', unitPrice: 40000, quantity: 1, note: '', itemTotal: 40000 }
        ]
    };
    assert.equal((await call('POST', '/orders', { token: waiter, body: payload })).status, 403);
    assert.equal((await call('POST', '/orders', { body: payload })).status, 401);
    const first = await call('POST', '/orders', { token: cashier, body: payload });
    assert.equal(first.status, 200);
    assert.equal(first.json.duplicate, false);
    const again = await call('POST', '/orders', { token: cashier, body: payload });
    assert.equal(again.status, 200);
    assert.equal(again.json.duplicate, true);
    const bad = [
        { ...payload, code: 'X1', items: [] },
        { ...payload, code: 'X2', items: [{ name: 'a', unitPrice: -1, quantity: 1 }] },
        { ...payload, code: 'X3', items: [{ name: 'a', unitPrice: 1, quantity: 0 }] },
        { ...payload, code: 'X4', total: 'abc' },
        { ...payload, code: '' }
    ];
    for (const b of bad) assert.equal((await call('POST', '/orders', { token: cashier, body: b })).status, 400);
    const list = await call('GET', '/orders?details=1', { token: manager });
    const mine = list.json.data.filter(o => o.OrderCode === code);
    assert.equal(mine.length, 1, 'gửi lại cùng mã không được tạo trùng');
    assert.equal(mine[0].PaymentMethod, 'Cash');
    assert.equal(mine[0].OrderStatus, 'Completed');
    assert.equal(Number(mine[0].TotalAmount), 136080);
    assert.equal(mine[0].PriceCheck, 'Unverified'); // có món không có trong thực đơn nên không đối chiếu hết được
    assert.equal(Number(mine[0].Items[0].TotalLineAmount), 86000, 'thành tiền dòng = đơn giá x số lượng do server tính');
    assert.equal(mine[0].Items.length, 2);
    assert.equal(mine[0].Items[0].Size, 'L');
    assert.equal((await call('POST', '/orders/void', { token: cashier, body: { code } })).status, 403);
    assert.equal((await call('POST', '/orders/void', { token: manager, body: { code, reason: 'test' } })).status, 200);
    const after = (await call('GET', '/orders', { token: manager })).json.data.find(o => o.OrderCode === code);
    assert.equal(after.OrderStatus, 'Cancelled');
});

test('phiếu barista: waiter bắn đơn, barista đổi trạng thái, idempotent, phân quyền', async () => {
    const waiter = await login('waiter', 'Waiter@2345!');
    const barista = await login('barista', 'Barista@3456!');
    const manager = await login('manager', 'Manager@2026!');
    const code = 'TKT-T' + Date.now().toString(36);
    const body = { code, tableId: '3', tableName: 'Bàn 03', waiterName: 'Hoàng Nhân', items: [{ name: 'Cà phê muối', size: 'M', quantity: 2, note: 'Size M • Ít đá' }] };
    assert.equal((await call('POST', '/barista/tickets', { body })).status, 401);
    assert.equal((await call('POST', '/barista/tickets', { token: barista, body })).status, 403);
    assert.equal((await call('POST', '/barista/tickets', { token: waiter, body: { ...body, items: [] } })).status, 400);
    assert.equal((await call('POST', '/barista/tickets', { token: waiter, body: { ...body, code: 'a b' } })).status, 400);
    const a = await call('POST', '/barista/tickets', { token: waiter, body });
    assert.equal(a.status, 200); assert.equal(a.json.duplicate, false);
    assert.equal((await call('POST', '/barista/tickets', { token: waiter, body })).json.duplicate, true);
    let list = (await call('GET', '/barista/tickets', { token: barista })).json.data.filter(t => t.TicketCode === code);
    assert.equal(list.length, 1);
    assert.equal(list[0].Status, 'pending');
    assert.equal(list[0].Items[0].quantity, 2);
    assert.equal((await call('PATCH', '/barista/tickets/' + code, { token: waiter, body: { status: 'brewing' } })).status, 403);
    assert.equal((await call('PATCH', '/barista/tickets/' + code, { token: barista, body: { status: 'xyz' } })).status, 400);
    assert.equal((await call('PATCH', '/barista/tickets/KHONGCO', { token: barista, body: { status: 'ready' } })).status, 404);
    assert.equal((await call('PATCH', '/barista/tickets/' + code, { token: barista, body: { status: 'brewing' } })).status, 200);
    list = (await call('GET', '/barista/tickets', { token: manager })).json.data.filter(t => t.TicketCode === code);
    assert.equal(list[0].Status, 'brewing');
    assert.equal((await call('PATCH', '/barista/tickets/' + code, { token: barista, body: { status: 'archived' } })).status, 200);
    list = (await call('GET', '/barista/tickets', { token: barista })).json.data.filter(t => t.TicketCode === code);
    assert.equal(list.length, 0, 'phiếu đã lưu trữ không còn trong danh sách đang hoạt động');
});

test('đối chiếu giá: khớp, sai giá, sai phép tính, chế độ nghiêm ngặt', async () => {
    const cashier = await login('cashier', 'Cashier@1234!');
    const manager = await login('manager', 'Manager@2026!');
    const base = (extra = {}) => ({
        code: 'INV-P' + Math.random().toString(36).slice(2, 9), tableId: '2', tableName: 'Bàn 02', payMethod: 'Tiền mặt',
        subtotal: 35000, discount: 0, tax: 0, total: 35000,
        items: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 35000, quantity: 1, size: 'M', note: 'Size M' }], ...extra
    });
    const get = async (code) => (await call('GET', '/orders?details=1', { token: manager })).json.data.find(o => o.OrderCode === code);

    const ok = base();
    assert.equal((await call('POST', '/orders', { token: cashier, body: ok })).status, 200);
    const okRow = await get(ok.code);
    assert.equal(okRow.PriceCheck, 'Verified');
    assert.equal(Number(okRow.Items[0].ExpectedUnitPrice), 35000);

    const cheap = base({ subtotal: 20000, total: 20000, items: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 20000, quantity: 1, size: 'M', note: 'Size M' }] });
    assert.equal((await call('POST', '/orders', { token: cashier, body: cheap })).status, 200, 'mặc định chỉ gắn cờ, không từ chối');
    const cheapRow = await get(cheap.code);
    assert.equal(cheapRow.PriceCheck, 'Mismatch');
    assert.match(cheapRow.PriceCheckNote, /35\.000/);
    assert.equal(Number(cheapRow.Items[0].ExpectedUnitPrice), 35000);
    assert.equal(Number(cheapRow.Items[0].UnitPrice), 20000, 'lưu đúng số tiền thực thu');

    const badMath = base({ total: 10000 });
    assert.equal((await call('POST', '/orders', { token: cashier, body: badMath })).status, 200);
    assert.equal((await get(badMath.code)).PriceCheck, 'Mismatch');

    const sizeL = base({ subtotal: 43000, total: 43000, items: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 43000, quantity: 1, size: 'L', note: 'Size L' }] });
    await call('POST', '/orders', { token: cashier, body: sizeL });
    assert.equal((await get(sizeL.code)).PriceCheck, 'Verified', 'size L = +8.000');

    process.env.STRICT_PRICE_CHECK = '1';
    try {
        const strict = base({ subtotal: 1, total: 1, items: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 1, quantity: 1, size: 'M', note: 'Size M' }] });
        assert.equal((await call('POST', '/orders', { token: cashier, body: strict })).status, 422);
        assert.equal(await get(strict.code), undefined, 'bị từ chối thì không được lưu');
        assert.equal((await call('POST', '/orders', { token: cashier, body: base() })).status, 200, 'hóa đơn đúng giá vẫn qua');
    } finally { delete process.env.STRICT_PRICE_CHECK; }
});

test('topping: CRUD, phân quyền, dùng để đối chiếu giá hóa đơn', async () => {
    const manager = await login('manager', 'Manager@2026!');
    const cashier = await login('cashier', 'Cashier@1234!');
    const name = 'Topping Test ' + Date.now().toString(36);
    assert.equal((await call('GET', '/toppings')).status, 401);
    assert.equal((await call('POST', '/toppings', { token: cashier, body: { name, price: 5000 } })).status, 403);
    assert.equal((await call('POST', '/toppings', { token: manager, body: { name: '', price: 5000 } })).status, 400);
    assert.equal((await call('POST', '/toppings', { token: manager, body: { name, price: -1 } })).status, 400);
    assert.equal((await call('POST', '/toppings', { token: manager, body: { name, price: 12.5 } })).status, 400);
    const made = await call('POST', '/toppings', { token: manager, body: { id: 'top-9', name, price: 7000 } });
    assert.equal(made.status, 200);
    const tid = made.json.data.ToppingID;
    assert.ok(Number.isInteger(tid));
    const list = (await call('GET', '/toppings', { token: cashier })).json.data;
    assert.equal(Number(list.find(x => x.ToppingID === tid).Price), 7000);
    // gửi lại cùng tên không tạo bản trùng (cập nhật giá)
    await call('POST', '/toppings', { token: manager, body: { name, price: 8000 } });
    const again = (await call('GET', '/toppings', { token: manager })).json.data.filter(x => x.ToppingName === name);
    assert.equal(again.length, 1);
    assert.equal(Number(again[0].Price), 8000);
    // hóa đơn dùng topping này: đúng giá -> Verified, topping khác giá DB -> Unverified
    const mk = (price, code) => ({ code, tableId: '2', tableName: 'Bàn 02', payMethod: 'Tiền mặt', subtotal: 35000 + price, discount: 0, tax: 0, total: 35000 + price,
        items: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 35000 + price, quantity: 1, size: 'M', note: 'Size M', toppings: [{ name, price }] }] });
    const c1 = 'INV-TP1' + Date.now().toString(36), c2 = 'INV-TP2' + Date.now().toString(36);
    await call('POST', '/orders', { token: cashier, body: mk(8000, c1) });
    await call('POST', '/orders', { token: cashier, body: mk(3000, c2) });
    const orders = (await call('GET', '/orders', { token: manager })).json.data;
    assert.equal(orders.find(o => o.OrderCode === c1).PriceCheck, 'Verified');
    assert.equal(orders.find(o => o.OrderCode === c2).PriceCheck, 'Unverified');
    assert.equal((await call('DELETE', '/toppings/' + tid, { token: cashier })).status, 403);
    assert.equal((await call('DELETE', '/toppings/' + tid, { token: manager })).status, 200);
    assert.ok(!(await call('GET', '/toppings', { token: manager })).json.data.some(x => x.ToppingID === tid));
});

test('đơn đang mở theo bàn: tạo, cập nhật có version, xung đột 409, xóa', async () => {
    const waiter = await login('waiter', 'Waiter@2345!');
    const cashier = await login('cashier', 'Cashier@1234!');
    const barista = await login('barista', 'Barista@3456!');
    const key = 'T' + Date.now().toString(36);
    const data = (qty) => ({ cart: [{ id: 1, name: 'Cà phê', unitPrice: 35000, quantity: qty, note: 'Size M' }], status: 'occupied' });
    assert.equal((await call('GET', '/open-orders')).status, 401);
    assert.equal((await call('GET', '/open-orders', { token: barista })).status, 403);
    assert.equal((await call('PUT', '/open-orders/bad key!', { token: waiter, body: { data: data(1), baseVersion: 0 } })).status, 400);
    assert.equal((await call('PUT', '/open-orders/' + key, { token: waiter, body: { data: { cart: 'x' }, baseVersion: 0 } })).status, 400);
    assert.equal((await call('PUT', '/open-orders/' + key, { token: waiter, body: { data: data(1), baseVersion: -1 } })).status, 400);
    const created = await call('PUT', '/open-orders/' + key, { token: waiter, body: { data: data(1), baseVersion: 0 } });
    assert.equal(created.status, 200); assert.equal(created.json.data.Version, 1);
    // tạo lần 2 với baseVersion 0 -> xung đột, trả về bản hiện tại
    const dupe = await call('PUT', '/open-orders/' + key, { token: cashier, body: { data: data(9), baseVersion: 0 } });
    assert.equal(dupe.status, 409); assert.equal(dupe.json.current.Version, 1);
    const upd = await call('PUT', '/open-orders/' + key, { token: cashier, body: { data: data(2), baseVersion: 1 } });
    assert.equal(upd.status, 200); assert.equal(upd.json.data.Version, 2);
    const stale = await call('PUT', '/open-orders/' + key, { token: waiter, body: { data: data(5), baseVersion: 1 } });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.current.Data.cart[0].quantity, 2, 'phiên bản cũ không ghi đè bản mới');
    const list = (await call('GET', '/open-orders', { token: waiter })).json.data;
    const row = list.find(o => o.TableKey === key);
    assert.equal(row.Version, 2); assert.equal(row.Data.cart[0].quantity, 2);
    assert.equal((await call('DELETE', '/open-orders/' + key + '?baseVersion=1', { token: cashier })).status, 409);
    assert.equal((await call('DELETE', '/open-orders/' + key, { token: cashier })).status, 400);
    assert.equal((await call('DELETE', '/open-orders/' + key + '?baseVersion=2', { token: cashier })).status, 200);
    assert.ok(!(await call('GET', '/open-orders', { token: waiter })).json.data.some(o => o.TableKey === key));
    assert.equal((await call('DELETE', '/open-orders/' + key + '?baseVersion=2', { token: cashier })).status, 200, 'xóa bản đã mất = idempotent');
});

test('trùng mã hóa đơn khác nội dung -> 409; không xóa được bàn đang có đơn mở', async () => {
    const manager = await login('manager', 'Manager@2026!');
    const code = 'INV-DUP' + Date.now().toString(36);
    const mk = (q) => ({ code, tableId: '1', tableName: 'Bàn 01', payMethod: 'Tiền mặt', subtotal: 35000 * q, discount: 0, tax: 0, total: 35000 * q,
        items: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 35000, quantity: q, size: 'M', note: '' }] });
    assert.equal((await call('POST', '/orders', { token: manager, body: mk(1) })).status, 200);
    const same = await call('POST', '/orders', { token: manager, body: mk(1) });
    assert.equal(same.status, 200); assert.equal(same.json.duplicate, true);
    const other = await call('POST', '/orders', { token: manager, body: mk(2) });
    assert.equal(other.status, 409); assert.equal(other.json.codeConflict, true);

    const t = await call('POST', '/tables', { token: manager, body: { name: 'Bàn xóa ' + Date.now().toString(36) } });
    const id = String(t.json.data.TableID);
    const o = await call('PUT', '/open-orders/' + id, { token: manager, body: { data: { cart: [{ id: 1, quantity: 1 }] }, baseVersion: 0 } });
    assert.equal(o.status, 200);
    assert.equal((await call('DELETE', '/tables/' + id, { token: manager })).status, 409);
    await call('DELETE', '/open-orders/' + id + '?baseVersion=1', { token: manager });
    assert.equal((await call('DELETE', '/tables/' + id, { token: manager })).status, 200);
});

// Chạy cuối cùng vì làm IP bị khóa đăng nhập
test('rate limit đăng nhập sai', async () => {
    let last;
    for (let i = 0; i < 12; i++) last = await call('POST', '/auth/pin', { body: { pin: '0000' } });
    assert.equal(last.status, 429);
});
