/**
 * Đồng bộ danh mục (bàn + thực đơn + topping) từ máy chủ về localStorage cho các màn hình POS / Order.
 * Chỉ chạy khi đã đăng nhập thật (JWT) và máy chủ đang dùng DB; danh sách rỗng trên máy chủ thì giữ nguyên dữ liệu cục bộ.
 * Đơn đang mở khóa theo ID bàn nên mọi máy phải dùng chung danh sách bàn của máy chủ.
 */
(function (global) {
    function hasServerSession() {
        return /^[\w-]+\.[\w-]+\.[\w-]+$/.test(localStorage.getItem('cafemanager_auth_token') || '');
    }

    async function getList(path) {
        const res = await fetch(path);
        if (!res.ok) return null;
        const body = await res.json();
        return body && body.source === 'Neon DB' && Array.isArray(body.data) && body.data.length > 0 ? body.data : null;
    }

    function mapMenu(rows) {
        return rows.map(m => {
            let allowed = [];
            try { allowed = typeof m.AvailableToppings === 'string' ? JSON.parse(m.AvailableToppings || '[]') : (m.AvailableToppings || []); } catch (e) {}
            return {
                id: m.ItemID, name: m.ItemName, cat: m.CategoryName, sku: m.SKU, price: parseFloat(m.BasePrice),
                img: m.ImageUrl || '☕', desc: m.Description || '', available: m.IsAvailable !== false,
                allowTopping: m.AllowsTopping || false, allowedToppings: allowed
            };
        });
    }

    function mapToppings(rows) {
        return rows.filter(t => t.IsAvailable !== false).map(t => ({ id: t.ToppingID, name: t.ToppingName, price: Number(t.Price) }));
    }

    function mapTables(rows) {
        return rows.map(t => ({
            id: t.TableID, name: t.TableName, area: t.AreaName, capacity: t.Capacity,
            status: String(t.Status || '').toLowerCase() === 'maintenance' ? 'maintenance' : 'active'
        }));
    }

    function escapeHtml(v) {
        return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function saveIfChanged(key, value) {
        const next = JSON.stringify(value);
        if (localStorage.getItem(key) === next) return false;
        localStorage.setItem(key, next);
        return true;
    }

    // onChange({menu, toppings, tables: boolean}) chỉ được gọi khi dữ liệu thay đổi
    async function refresh(onChange) {
        if (!hasServerSession()) return { menu: false, toppings: false, tables: false };
        const out = { menu: false, toppings: false, tables: false };
        try {
            const [menu, toppings, tables] = await Promise.all([getList('/api/menu'), getList('/api/toppings'), getList('/api/tables')]);
            if (menu) out.menu = saveIfChanged('admin_store_menu', mapMenu(menu));
            if (toppings) out.toppings = saveIfChanged('admin_store_toppings', mapToppings(toppings));
            if (tables) out.tables = saveIfChanged('admin_store_tables', mapTables(tables));
        } catch (e) { /* mất mạng: dùng dữ liệu cục bộ */ }
        if ((out.menu || out.toppings || out.tables) && typeof onChange === 'function') onChange(out);
        return out;
    }

    global.CafeCatalog = { refresh, mapMenu, mapToppings, mapTables, escapeHtml, hasServerSession };
})(window);
