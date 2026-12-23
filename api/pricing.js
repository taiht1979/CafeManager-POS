/**
 * Đối chiếu giá hóa đơn POS với thực đơn trên máy chủ.
 *
 * Công thức giá 1 ly (khớp giao diện waiter): đơn giá = giá gốc món + phụ thu size (S -5.000, M 0, L +8.000) + tổng giá topping.
 * Kết quả mỗi hóa đơn:
 *   Verified   - mọi món đều khớp thực đơn và mọi phép tính đúng
 *   Unverified - có món/topping không tìm thấy hoặc khác giá trong DB nên không đối chiếu hết được (không kết luận là lỗi;
 *                topping của app chưa đồng bộ lên DB nên giá topping không được coi là căn cứ gắn cờ gian lận)
 *   Mismatch   - có món sai giá so với thực đơn, hoặc tổng tiền/VAT tính sai
 * Giảm giá (hội viên/trực tiếp) không kiểm chứng được từ phía máy chủ; chỉ kiểm tra giảm giá <= tạm tính và phép tính tổng.
 */

const SIZE_EXTRA = { S: -5000, M: 0, L: 8000 };
const VAT_RATE = 0.08;

const norm = (s) => String(s || '').trim().toLowerCase().normalize('NFC');
const vnd = (n) => Number(n).toLocaleString('vi-VN') + 'đ';

/**
 * @param inv      hóa đơn đã chuẩn hóa: { items:[{itemId,name,unitPrice,quantity,size,note,toppings}], subtotal, discount, tax, total }
 * @param catalog  { menu:[{id,name,price}], toppings: Map(tên chuẩn hóa -> giá) }
 */
function verifyInvoice(inv, catalog) {
    const notes = [];
    let hasMismatch = false, hasUnknown = false;
    const byId = new Map(catalog.menu.map(m => [m.id, m]));
    const byName = new Map(catalog.menu.map(m => [norm(m.name), m]));

    const items = inv.items.map(it => {
        const menuItem = (it.itemId && byId.get(it.itemId) && norm(byId.get(it.itemId).name) === norm(it.name))
            ? byId.get(it.itemId) : byName.get(norm(it.name));
        if (!menuItem) {
            hasUnknown = true;
            return { expectedUnitPrice: null, status: 'unknown', menuItemId: null };
        }
        let expected = menuItem.price + (SIZE_EXTRA[it.size] !== undefined ? SIZE_EXTRA[it.size] : 0);
        let toppingsKnown = true;
        const topList = Array.isArray(it.toppings) ? it.toppings : [];
        for (const t of topList) {
            const dbPrice = catalog.toppings.get(norm(t.name));
            if (dbPrice === undefined) toppingsKnown = false;
            else if (dbPrice !== t.price) {
                // Danh mục topping của app chưa đồng bộ lên DB nên chênh lệch giá topping không kết luận là gian lận:
                // chỉ ghi chú và để hóa đơn ở mức "Unverified".
                toppingsKnown = false;
                notes.push(`${it.name}: topping "${t.name}" giá ${vnd(t.price)} khác bảng topping trên máy chủ ${vnd(dbPrice)} (chưa kết luận được)`);
            }
        }
        // Ghi chú có "+topping" nhưng không kèm danh sách giá topping -> không tính được đơn giá
        if (!Array.isArray(it.toppings) && /\+\s*[^\s•*]/.test(it.note || '')) toppingsKnown = false;
        if (!toppingsKnown) {
            hasUnknown = true;
            return { expectedUnitPrice: null, status: 'unknown', menuItemId: menuItem.id };
        }
        expected += topList.reduce((s, t) => s + (catalog.toppings.get(norm(t.name)) !== undefined ? catalog.toppings.get(norm(t.name)) : t.price), 0);
        expected = Math.max(0, expected);
        if (expected !== it.unitPrice) {
            hasMismatch = true;
            notes.push(`${it.name} (size ${it.size}): đơn giá ${vnd(it.unitPrice)} ≠ dự kiến ${vnd(expected)}`);
            return { expectedUnitPrice: expected, status: 'mismatch', menuItemId: menuItem.id };
        }
        return { expectedUnitPrice: expected, status: 'ok', menuItemId: menuItem.id };
    });

    // Phép tính tổng (do máy chủ tính lại từ đơn giá x số lượng)
    const subtotal = inv.items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
    if (inv.subtotal !== subtotal) { hasMismatch = true; notes.push(`Tạm tính ${vnd(inv.subtotal)} ≠ tổng các món ${vnd(subtotal)}`); }
    if (inv.discount > subtotal) { hasMismatch = true; notes.push(`Giảm giá ${vnd(inv.discount)} lớn hơn tạm tính ${vnd(subtotal)}`); }
    const afterDiscount = Math.max(0, subtotal - inv.discount);
    if (inv.tax !== 0 && inv.tax !== Math.round(afterDiscount * VAT_RATE)) {
        hasMismatch = true; notes.push(`VAT ${vnd(inv.tax)} ≠ 8% của ${vnd(afterDiscount)}`);
    }
    if (inv.total !== afterDiscount + inv.tax) {
        hasMismatch = true; notes.push(`Tổng thanh toán ${vnd(inv.total)} ≠ ${vnd(afterDiscount + inv.tax)}`);
    }

    const check = hasMismatch ? 'Mismatch' : (hasUnknown ? 'Unverified' : 'Verified');
    return { check, notes: notes.join('; ').slice(0, 1000), items, subtotal };
}

module.exports = { verifyInvoice, SIZE_EXTRA, VAT_RATE, norm };
