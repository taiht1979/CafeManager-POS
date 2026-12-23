// Test đơn vị cho phần trộn giỏ hàng của frontend/js/openorders.js (chạy bằng Node, giả lập môi trường trình duyệt tối thiểu)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const win = { addEventListener() {}, localStorage: {} };
const code = fs.readFileSync(path.join(__dirname, '../frontend/js/openorders.js'), 'utf8');
new Function('window', 'Storage', 'localStorage', code)(win, { prototype: { setItem() {} } }, win.localStorage);
const { mergeCarts, mergeOrders, deltaCart } = win.CafeOpenOrders._merge;

const line = (id, name, qty, extra = {}) => ({ id, name, unitPrice: 30000, quantity: qty, note: 'Size M', ...extra });
const qtyOf = (cart, id) => (cart.find(l => l.id === id) || { quantity: 0 }).quantity;

test('hai máy thêm món khác nhau -> có cả hai', () => {
    const base = [line(1, 'A', 1)];
    const merged = mergeCarts(base, [line(1, 'A', 1), line(2, 'B', 1)], [line(1, 'A', 1), line(3, 'C', 2)]);
    assert.deepEqual(merged.map(l => [l.id, l.quantity]), [[1, 1], [3, 2], [2, 1]]);
});

test('cùng một món, hai máy cùng tăng -> cộng hai mức tăng', () => {
    const merged = mergeCarts([line(1, 'A', 2)], [line(1, 'A', 5)], [line(1, 'A', 3)]);
    assert.equal(qtyOf(merged, 1), 6);                        // 3 (server) + (5 - 2)
});

test('một máy xóa món, máy kia không đụng -> món bị xóa; máy kia tăng -> trừ phần đã xóa', () => {
    assert.equal(mergeCarts([line(1, 'A', 2)], [], [line(1, 'A', 2)]).length, 0);
    assert.equal(qtyOf(mergeCarts([line(1, 'A', 2)], [], [line(1, 'A', 3)]), 1), 1);
});

test('số lượng không âm; món chỉ giảm ở cả hai máy vẫn không âm', () => {
    assert.equal(mergeCarts([line(1, 'A', 2)], [], [line(1, 'A', 1)]).length, 0);
});

test('khác size/topping/ghi chú là món khác nhau; dòng trùng khóa được cộng gộp', () => {
    const merged = mergeCarts([], [line(1, 'A', 1, { note: 'Size L' }), line(1, 'A', 2, { note: 'Size L' })], [line(1, 'A', 1)]);
    assert.equal(merged.length, 2);
    assert.equal(merged.find(l => l.note === 'Size L').quantity, 3);
    const t = mergeCarts([], [line(1, 'A', 1, { toppings: [{ name: 'X', price: 1 }] })], [line(1, 'A', 1)]);
    assert.equal(t.length, 2);
});

test('base rỗng (hai máy cùng mở một bàn mới): cộng cả hai', () => {
    assert.equal(qtyOf(mergeCarts([], [line(1, 'A', 2)], [line(1, 'A', 1)]), 1), 3);
});

test('itemTotal kiểu "cả dòng" được tính lại, kiểu "đơn giá" giữ nguyên', () => {
    const whole = mergeCarts([line(1, 'A', 2, { itemTotal: 60000 })], [line(1, 'A', 3, { itemTotal: 90000 })], [line(1, 'A', 2, { itemTotal: 60000 })]);
    assert.equal(whole[0].quantity, 3); assert.equal(whole[0].itemTotal, 90000);
    const unit = mergeCarts([line(1, 'A', 2, { itemTotal: 30000 })], [line(1, 'A', 3, { itemTotal: 30000 })], [line(1, 'A', 2, { itemTotal: 30000 })]);
    assert.equal(unit[0].itemTotal, 30000);
});

test('trường khác: chỉ máy này đổi -> lấy máy này; cả hai đổi -> lấy máy chủ', () => {
    const base = { cart: [], status: 'occupied', directDiscount: 0, customer: null };
    const local = { cart: [line(1, 'A', 1)], status: 'billing', directDiscount: 5, customer: null };
    const server = { cart: [], status: 'occupied', directDiscount: 10, customer: { name: 'K' } };
    const m = mergeOrders(base, local, server);
    assert.equal(m.status, 'billing');            // chỉ máy này đổi
    assert.equal(m.directDiscount, 10);           // cả hai đổi -> máy chủ
    assert.deepEqual(m.customer, { name: 'K' });  // chỉ máy chủ đổi
    assert.equal(m.cart.length, 1);
});

test('deltaCart: chỉ giữ phần món tăng thêm so với bản gốc', () => {
    const d = deltaCart([line(1, 'A', 2), line(2, 'B', 1)], [line(1, 'A', 3), line(2, 'B', 1), line(3, 'C', 4)]);
    assert.deepEqual(d.map(l => [l.id, l.quantity]), [[1, 1], [3, 4]]);
    assert.equal(deltaCart([line(1, 'A', 2)], [line(1, 'A', 1)]).length, 0);
});
