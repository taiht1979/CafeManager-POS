const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyInvoice, norm } = require('../api/pricing');

const catalog = {
    menu: [{ id: 1, name: 'Cà Phê Muối', price: 35000 }, { id: 2, name: 'Trà Đào', price: 42000 }],
    toppings: new Map([[norm('Trân châu đen'), 5000], [norm('Thạch đào'), 8000]])
};
const inv = (items, o = {}) => {
    const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
    return { items, subtotal, discount: 0, tax: 0, total: subtotal, ...o };
};
const it = (o) => ({ itemId: 1, name: 'Cà Phê Muối', unitPrice: 35000, quantity: 1, size: 'M', note: '', ...o });

test('khớp giá gốc, phụ thu size S/L', () => {
    assert.equal(verifyInvoice(inv([it()]), catalog).check, 'Verified');
    assert.equal(verifyInvoice(inv([it({ size: 'S', unitPrice: 30000 })]), catalog).check, 'Verified');
    assert.equal(verifyInvoice(inv([it({ size: 'L', unitPrice: 43000 })]), catalog).check, 'Verified');
    assert.equal(verifyInvoice(inv([it({ size: 'L', unitPrice: 35000 })]), catalog).check, 'Mismatch');
});

test('topping: tính theo giá DB; topping lạ hoặc khác giá DB -> Unverified; đơn giá thấp hơn công thức -> Mismatch', () => {
    const t = (name, price) => ({ name, price });
    assert.equal(verifyInvoice(inv([it({ unitPrice: 48000, toppings: [t('Trân châu đen', 5000), t('Thạch đào', 8000)] })]), catalog).check, 'Verified');
    const diff = verifyInvoice(inv([it({ unitPrice: 37000, toppings: [t('Trân châu đen', 2000)] })]), catalog);
    assert.equal(diff.check, 'Unverified', 'giá topping khác DB: chưa kết luận (topping chưa đồng bộ lên DB)');
    assert.match(diff.notes, /topping/);
    assert.equal(verifyInvoice(inv([it({ unitPrice: 36000, toppings: [t('Trân châu đen', 5000)] })]), catalog).check, 'Mismatch', 'giá món + topping đúng DB nhưng đơn giá bị giảm');
    assert.equal(verifyInvoice(inv([it({ unitPrice: 45000, toppings: [t('Topping lạ', 10000)] })]), catalog).check, 'Unverified');
    assert.equal(verifyInvoice(inv([it({ unitPrice: 40000, note: 'Size M • +Trân châu' })]), catalog).check, 'Unverified', 'chỉ có tên topping trong ghi chú, không có giá');
});

test('khớp món theo tên khi id cục bộ khác id DB; món lạ -> Unverified', () => {
    assert.equal(verifyInvoice(inv([it({ itemId: 99, name: 'trà đào', unitPrice: 42000 })]), catalog).check, 'Verified');
    assert.equal(verifyInvoice(inv([it({ itemId: 1, name: 'Trà Đào', unitPrice: 42000 })]), catalog).check, 'Verified', 'id trỏ nhầm món -> dò theo tên');
    assert.equal(verifyInvoice(inv([it({ itemId: 7, name: 'Món mới' })]), catalog).check, 'Unverified');
});

test('phép tính: tạm tính, giảm giá, VAT 8%, tổng', () => {
    const base = [it({ quantity: 2, unitPrice: 35000 })]; // 70.000
    assert.equal(verifyInvoice({ ...inv(base), discount: 7000, tax: 5040, total: 68040 }, catalog).check, 'Verified');
    assert.equal(verifyInvoice({ ...inv(base), tax: 5600, total: 75600 }, catalog).check, 'Verified');
    assert.equal(verifyInvoice({ ...inv(base), tax: 1000, total: 71000 }, catalog).check, 'Mismatch', 'VAT sai');
    assert.equal(verifyInvoice({ ...inv(base), total: 60000 }, catalog).check, 'Mismatch', 'tổng sai');
    assert.equal(verifyInvoice({ ...inv(base), subtotal: 50000, total: 50000 }, catalog).check, 'Mismatch', 'tạm tính không khớp các món');
    assert.equal(verifyInvoice({ ...inv(base), discount: 90000, total: 0 }, catalog).check, 'Mismatch', 'giảm giá vượt tạm tính');
});
