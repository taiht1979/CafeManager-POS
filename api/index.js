/**
 * CafeManager POS - Vercel Serverless Backend API
 * Kết nối CSDL Neon Serverless PostgreSQL
 *
 * Bảo mật: mọi endpoint dữ liệu quán yêu cầu JWT (xem api/auth.js). StoreID lấy từ token.
 */

const express = require('express');
const cors = require('cors');
const db = require('./db');
const auth = require('./auth');
const pricing = require('./pricing');

const app = express();
app.set('trust proxy', 1);

// CORS: production chỉ cho các origin khai báo trong ALLOWED_ORIGINS (frontend cùng domain không cần CORS)
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const isProd = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;
app.use(cors({
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin) || (!isProd && allowedOrigins.length === 0))
}));
app.use(express.json({ limit: '1mb' }));

// =============================================================================
// MOCK DATA DỰ PHÒNG (FALLBACK KHI CHƯA NHẬP DATABASE_URL)
// =============================================================================
let mockPlans = [
    { PlanID: 1, PlanCode: 'STARTER', PlanName: 'Gói Khởi Nghiệp (Starter)', MonthlyPrice: 299000, MaxTables: 10, MaxStaff: 3, Feature_CRM: false },
    { PlanID: 2, PlanCode: 'PRO', PlanName: 'Gói Tiêu Chuẩn (Pro)', MonthlyPrice: 699000, MaxTables: 30, MaxStaff: 10, Feature_CRM: true },
    { PlanID: 3, PlanCode: 'ENTERPRISE', PlanName: 'Gói Doanh Nghiệp (Enterprise)', MonthlyPrice: 1499000, MaxTables: 999, MaxStaff: 50, Feature_CRM: true }
];

let mockStores = [
    { StoreID: 1, StoreCode: 'STORE-HCM-01', StoreName: 'Aroma Coffee Roastery', PlanID: 3, SubscriptionStatus: 'Active', Phone: '0901112222', BankCode: 'MB', BankAccountNumber: '99998888', BankAccountName: 'AROMA COFFEE ROASTERY' }
];

let mockTables = [
    { TableID: 1, StoreID: 1, TableName: 'Bàn 01', AreaName: 'Tầng 1', Capacity: 4, Status: 'Available' },
    { TableID: 2, StoreID: 1, TableName: 'Bàn 02', AreaName: 'Tầng 1', Capacity: 4, Status: 'Available' },
    { TableID: 3, StoreID: 1, TableName: 'Bàn 03', AreaName: 'Sân Vườn', Capacity: 6, Status: 'Available' },
    { TableID: 4, StoreID: 1, TableName: 'Bàn VIP 01', AreaName: 'Lầu 1', Capacity: 8, Status: 'Available' },
    { TableID: 5, StoreID: 1, TableName: 'Bàn 05', AreaName: 'Sân Vườn', Capacity: 4, Status: 'Available' },
    { TableID: 0, StoreID: 1, TableName: 'Mang đi (Take-away)', AreaName: 'Quầy bar', Capacity: 1, Status: 'Available' }
];

let mockMenu = [
    { ItemID: 1, StoreID: 1, CategoryName: 'Cà Phê', ItemName: 'Cà Phê Muối Đặc Biệt', SKU: 'CF-SALT', BasePrice: 35000, Img: '☕', Description: 'Kem muối béo mặn sánh mịn' },
    { ItemID: 2, StoreID: 1, CategoryName: 'Cà Phê', ItemName: 'Cà Phê Sữa Đá Sài Gòn', SKU: 'CF-MILK', BasePrice: 29000, Img: '🥤', Description: 'Robusta Buôn Ma Thuột đậm đà' },
    { ItemID: 3, StoreID: 1, CategoryName: 'Trà & Macchiato', ItemName: 'Trà Đào Cam Sả Tươi', SKU: 'TEA-PEACH', BasePrice: 42000, Img: '🍑', Description: 'Miếng đào giòn ngọt sảng khoái' },
    { ItemID: 4, StoreID: 1, CategoryName: 'Đá Xay - Freeze', ItemName: 'Matcha Đá Xay Hạnh Nhân', SKU: 'ICE-MATCHA', BasePrice: 48000, Img: '🍵', Description: 'Matcha Uji Nhật phủ kem tươi' },
    { ItemID: 5, StoreID: 1, CategoryName: 'Bánh Ngọt', ItemName: 'Bánh Tiramisu Truyền Thống', SKU: 'CAKE-TIRA', BasePrice: 40000, Img: '🍰', Description: 'Cacao Bỉ và rượu rum thượng hạng' }
];

let mockStaff = [
    { UserID: 1, StoreID: 1, Username: 'manager', Password: 'Manager@2026!', FullName: 'Lê Hữu Nghĩa (Chủ Quán)', Role: 'StoreOwner', Phone: '0901 112 222', Pin: '8888', IsActive: true },
    { UserID: 2, StoreID: 1, Username: 'cashier', Password: 'Cashier@1234!', FullName: 'Trần Thu Ngân', Role: 'Cashier', Phone: '0908 888 777', Pin: '1234', IsActive: true },
    { UserID: 3, StoreID: 1, Username: 'waiter', Password: 'Waiter@2345!', FullName: 'Hoàng Nhân (Order)', Role: 'Waiter', Phone: '0905 555 666', Pin: '2345', IsActive: true },
    { UserID: 4, StoreID: 1, Username: 'barista', Password: 'Barista@3456!', FullName: 'Nguyễn Văn Barista', Role: 'Barista', Phone: '0912 333 444', Pin: '3456', IsActive: true },
    { UserID: 5, StoreID: null, Username: 'superadmin', Password: 'SuperAdmin@2026!', FullName: 'Quản Trị Viên SaaS (Root)', Role: 'SuperAdmin', Phone: '0900 000 999', Pin: '9999', IsActive: true }
];

function getDefaultScreenForRole(role) {
    const r = (role || '').toLowerCase();
    if (r === 'waiter' || r === 'order') return 'waiter-order.html';
    if (r === 'cashier') return 'pos.html';
    if (r === 'barista') return 'barista.html';
    if (r === 'superadmin') return 'super-admin-dashboard.html';
    return 'store-admin-dashboard.html';
}

let mockToppings = [];
let mockOpenOrders = [];
let mockToppingSeq = 1000;
let mockOrders = [];
let mockTableSeq = 1000; // ID bàn mock nhỏ hơn ngưỡng timestamp của client (1e9)


const { requireAuth, MANAGER_ROLES, STORE_ROLES } = auth;
const ALL_STAFF_ROLES = ['StoreOwner', 'StoreManager', 'Manager', 'Cashier', 'Waiter', 'Barista'];
const STAFF_ROLE_ALIASES = { order: 'Waiter' };
const ROLE_NAMES = {
    SuperAdmin: 'Super Admin SaaS', StoreOwner: 'Quản Lý / Chủ Quán', StoreManager: 'Quản Lý / Chủ Quán',
    Manager: 'Quản Lý / Chủ Quán', Cashier: 'Thu Ngân POS', Waiter: 'Nhân Viên Order', Barista: 'Quầy Pha Chế'
};

// Mật khẩu mock được băm 1 lần khi khởi động (chỉ dùng khi chưa cấu hình DATABASE_URL)
mockStaff.forEach(s => { s.Password = auth.hashPassword(s.Password); });

// =============================================================================
// AUTH
// =============================================================================

// Trả về { user } | { error, status }. Khi đã cấu hình DB thì CHỈ dùng DB (không fallback sang tài khoản mock).
async function findUser({ username, pin }) {
    const loginUser = (username || '').toLowerCase().trim();
    if (db.isConfigured()) {
        try {
            let r;
            if (pin) r = await db.query('SELECT * FROM StaffUsers WHERE Pin = $1 AND IsActive = TRUE LIMIT 1', [pin]);
            else r = await db.query('SELECT * FROM StaffUsers WHERE (LOWER(Username) = $1 OR Phone = $1) AND IsActive = TRUE LIMIT 1', [loginUser]);
            return { user: r.rows[0] || null };
        } catch (e) {
            console.error('Lỗi đọc StaffUsers:', e.message);
            return { error: 'Không kết nối được cơ sở dữ liệu, vui lòng thử lại!', status: 503 };
        }
    }
    const user = pin
        ? mockStaff.find(s => s.Pin === pin && s.IsActive !== false)
        : mockStaff.find(s => (s.Username.toLowerCase() === loginUser || s.Phone === loginUser) && s.IsActive !== false);
    return { user: user || null };
}

async function getStoreName(storeId) {
    if (db.isConfigured() && storeId) {
        try {
            const r = await db.query('SELECT StoreName FROM Stores WHERE StoreID = $1', [storeId]);
            if (r.rows[0]) return r.rows[0].StoreName;
        } catch (e) { /* bỏ qua */ }
    }
    const st = mockStores.find(s => s.StoreID === storeId);
    return st ? st.StoreName : '';
}

async function issueSession(user, message) {
    let token;
    try { token = auth.signToken(user); }
    catch (e) { return { status: 500, body: { success: false, error: e.message } }; }
    return {
        status: 200,
        body: {
            success: true,
            message: `${message} ${user.FullName}`,
            token,
            user: {
                id: user.UserID,
                username: user.Username,
                fullName: user.FullName,
                role: user.Role,
                roleName: ROLE_NAMES[user.Role] || user.Role,
                storeId: user.StoreID,
                storeName: await getStoreName(user.StoreID),
                defaultScreen: getDefaultScreenForRole(user.Role)
            }
        }
    };
}

app.post('/api/auth/login', auth.loginRateLimit, async (req, res) => {
    const { username, password, pin } = req.body || {};
    const loginUser = (username || '').toString().toLowerCase().trim();
    const cleanPin = pin ? String(pin).trim() : null;

    if (!cleanPin && !loginUser) {
        return res.status(400).json({ success: false, error: 'Vui lòng nhập tên đăng nhập hoặc mã PIN!' });
    }

    const found = await findUser({ username: loginUser, pin: cleanPin });
    if (found.error) return res.status(found.status).json({ success: false, error: found.error });
    const user = found.user;

    if (cleanPin) {
        if (!user) {
            auth.recordLoginFailure(req.loginKey);
            return res.status(401).json({ success: false, error: 'Mã PIN không chính xác! Vui lòng kiểm tra lại.' });
        }
    } else {
        if (!user) {
            auth.recordLoginFailure(req.loginKey);
            return res.status(401).json({ success: false, error: 'Tài khoản không tồn tại trong hệ thống!' });
        }
        // Chỉ chấp nhận đúng mật khẩu (không còn chấp nhận PIN thay mật khẩu)
        if (!auth.verifyPassword(password, user.Password)) {
            auth.recordLoginFailure(req.loginKey);
            return res.status(401).json({ success: false, error: 'Mật khẩu không chính xác! Vui lòng kiểm tra lại.' });
        }
        // Tự động băm lại mật khẩu plaintext cũ
        if (db.isConfigured() && !auth.isHashed(user.Password)) {
            db.query('UPDATE StaffUsers SET Password = $1 WHERE UserID = $2', [auth.hashPassword(password), user.UserID]).catch(() => {});
        }
    }

    auth.clearLoginFailures(req.loginKey);
    const out = await issueSession(user, 'Đăng nhập thành công! Chào mừng');
    res.status(out.status).json(out.body);
});

app.post('/api/auth/pin', auth.loginRateLimit, async (req, res) => {
    const cleanPin = String((req.body || {}).pin || '').trim();
    if (!/^\d{4}$/.test(cleanPin)) {
        return res.status(400).json({ success: false, error: 'Mã PIN phải gồm đúng 4 chữ số!' });
    }
    const found = await findUser({ pin: cleanPin });
    if (found.error) return res.status(found.status).json({ success: false, error: found.error });
    if (!found.user) {
        auth.recordLoginFailure(req.loginKey);
        return res.status(401).json({ success: false, error: 'Mã PIN không chính xác!' });
    }
    auth.clearLoginFailures(req.loginKey);
    const out = await issueSession(found.user, 'Xác thực PIN thành công! Chào mừng');
    res.status(out.status).json(out.body);
});

// =============================================================================
// PUBLIC: health & plans
// =============================================================================
app.get('/api/health', async (req, res) => {
    const dbStatus = await db.testConnection();
    res.json({
        status: 'online',
        service: 'CafeManager POS - Vercel Serverless API',
        neonDatabase: { connected: !!dbStatus.connected },
        mode: db.isConfigured() ? 'NEON_POSTGRESQL_REALTIME' : 'MOCK_IN_MEMORY'
    });
});

app.get('/api/plans', async (req, res) => {
    if (db.isConfigured()) {
        try {
            const result = await db.query('SELECT * FROM Plans WHERE IsActive = TRUE ORDER BY MonthlyPrice ASC');
            return res.json({ success: true, data: result.rows, source: 'Neon DB' });
        } catch (e) {
            console.warn('Lỗi truy vấn Neon, fallback mock:', e.message);
        }
    }
    res.json({ success: true, data: mockPlans, source: 'Mock Data' });
});

// Danh sách toàn bộ quán: chỉ SuperAdmin
app.get('/api/stores', auth.requireSuperAdmin, async (req, res) => {
    if (db.isConfigured()) {
        try {
            const result = await db.query(`
                SELECT s.*, p.PlanName, p.MaxTables, p.Feature_CRM 
                FROM Stores s 
                LEFT JOIN Plans p ON s.PlanID = p.PlanID 
                ORDER BY s.StoreID ASC
            `);
            return res.json({ success: true, data: result.rows, source: 'Neon DB' });
        } catch (e) {
            console.warn('Lỗi truy vấn Neon:', e.message);
        }
    }
    res.json({ success: true, data: mockStores, source: 'Mock Data' });
});

// =============================================================================
// TABLES (đọc: mọi vai trò của quán; ghi: quản lý)
// =============================================================================
const TABLE_STATUS_MAP = {
    active: 'Available', available: 'Available', occupied: 'Occupied', billing: 'Billing',
    reserved: 'Reserved', merged: 'Merged', maintenance: 'Maintenance'
};

app.get('/api/tables', requireAuth(...STORE_ROLES), async (req, res) => {
    const storeId = req.storeId;
    if (db.isConfigured()) {
        try {
            const result = await db.query('SELECT * FROM Tables WHERE StoreID = $1 ORDER BY TableID ASC', [storeId]);
            return res.json({ success: true, data: result.rows, source: 'Neon DB' });
        } catch (e) {
            console.warn('Lỗi truy vấn Neon:', e.message);
        }
    }
    res.json({ success: true, data: mockTables.filter(t => t.StoreID === storeId), source: 'Mock Data' });
});

app.post('/api/tables', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const { name, area = 'Tầng 1' } = req.body || {};
    const capacity = parseInt((req.body || {}).capacity, 10) || 4;
    const storeId = req.storeId;
    // ID do trình duyệt tự sinh (timestamp) nghĩa là bản ghi mới chưa có trong DB
    const rawId = (req.body || {}).id;
    const id = (!rawId || Number(rawId) > 1000000000) ? null : parseInt(rawId, 10);
    const status = TABLE_STATUS_MAP[String((req.body || {}).status || 'active').toLowerCase()];
    if (!name) return res.status(400).json({ error: 'Tên bàn là bắt buộc!' });
    if (!status) return res.status(400).json({ error: 'Trạng thái bàn không hợp lệ!' });

    if (db.isConfigured()) {
        try {
            if (id) {
                const updateRes = await db.query(`
                    UPDATE Tables 
                    SET TableName = $1, AreaName = $2, Capacity = $3, Status = $4, UpdatedAt = CURRENT_TIMESTAMP
                    WHERE TableID = $5 AND StoreID = $6
                    RETURNING *
                `, [name, area, capacity, status, id, storeId]);
                if (!updateRes.rows[0]) return res.status(404).json({ error: 'Không tìm thấy bàn!' });
                return res.json({ success: true, message: 'Đã cập nhật bàn thành công', data: updateRes.rows[0] });
            }
            const insertRes = await db.query(`
                INSERT INTO Tables (StoreID, TableName, AreaName, Capacity, Status, QRToken)
                VALUES ($1, $2, $3, $4, $5, $6)
                RETURNING *
            `, [storeId, name, area, capacity, status, `QR-${storeId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`]);
            return res.json({ success: true, message: 'Đã thêm bàn mới thành công', data: insertRes.rows[0] });
        } catch (e) {
            return res.status(500).json({ error: e.message });
        }
    }

    if (id) {
        const table = mockTables.find(t => t.TableID === id && t.StoreID === storeId);
        if (!table) return res.status(404).json({ error: 'Không tìm thấy bàn!' });
        Object.assign(table, { TableName: name, AreaName: area, Capacity: capacity, Status: status });
    } else {
        const created = { TableID: ++mockTableSeq, StoreID: storeId, TableName: name, AreaName: area, Capacity: capacity, Status: status };
        mockTables.push(created);
        return res.json({ success: true, message: 'Đã lưu bàn (Mock Data)', data: created });
    }
    res.json({ success: true, message: 'Đã lưu bàn (Mock Data)', data: { name, area, capacity, status } });
});

app.delete('/api/tables/:id', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const tableId = parseInt(req.params.id, 10);
    if (db.isConfigured()) {
        try {
            const open = await db.query('SELECT 1 FROM OpenOrders WHERE StoreID = $1 AND TableKey = $2', [req.storeId, String(tableId)]);
            if (open.rows[0]) return res.status(409).json({ error: 'Bàn đang có đơn chưa thanh toán, không thể xóa!' });
            await db.query('DELETE FROM Tables WHERE TableID = $1 AND StoreID = $2', [tableId, req.storeId]);
            return res.json({ success: true, message: 'Đã xóa bàn thành công khỏi Neon DB' });
        } catch (e) {
            return res.status(500).json({ error: e.message });
        }
    }
    if (mockOpenOrders.some(o => o.StoreID === req.storeId && o.TableKey === String(tableId))) return res.status(409).json({ error: 'Bàn đang có đơn chưa thanh toán, không thể xóa!' });
    mockTables = mockTables.filter(t => !(t.TableID === tableId && t.StoreID === req.storeId));
    res.json({ success: true, message: 'Đã xóa bàn (Mock)' });
});

// =============================================================================
// MENU
// =============================================================================
app.get('/api/menu', requireAuth(...STORE_ROLES), async (req, res) => {
    const storeId = req.storeId;
    if (db.isConfigured()) {
        try {
            const result = await db.query('SELECT * FROM MenuItems WHERE StoreID = $1 ORDER BY ItemID ASC', [storeId]);
            return res.json({ success: true, data: result.rows, source: 'Neon DB' });
        } catch (e) {
            console.warn('Lỗi truy vấn Neon:', e.message);
        }
    }
    res.json({ success: true, data: mockMenu.filter(m => m.StoreID === storeId), source: 'Mock Data' });
});

app.post('/api/menu', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const { id, name, cat = 'Cà Phê', price = 30000, img = '☕', desc = '', sku, allowTopping = false, allowedToppings = [] } = req.body || {};
    const storeId = req.storeId;
    if (!name) return res.status(400).json({ error: 'Tên món là bắt buộc!' });
    if (!Number.isFinite(Number(price)) || Number(price) < 0) return res.status(400).json({ error: 'Giá món không hợp lệ!' });

    const finalSku = (sku || `SKU-${Date.now().toString().slice(-6)}`).toUpperCase().trim();
    const isClientTimestamp = id && Number(id) > 1000000000;
    const dbItemId = (!id || isClientTimestamp) ? null : parseInt(id, 10);

    if (db.isConfigured()) {
        try {
            if (dbItemId) {
                const updateRes = await db.query(`
                    UPDATE MenuItems 
                    SET ItemName = $1, CategoryName = $2, BasePrice = $3, ImageUrl = $4, Description = $5, AllowsTopping = $6, AvailableToppings = $7, SKU = COALESCE($8, SKU), UpdatedAt = CURRENT_TIMESTAMP
                    WHERE ItemID = $9 AND StoreID = $10
                    RETURNING *
                `, [name, cat, price, img, desc, allowTopping, JSON.stringify(allowedToppings), finalSku, dbItemId, storeId]);
                if (updateRes.rows.length > 0) {
                    return res.json({ success: true, message: 'Đã cập nhật món thành công trên Neon DB', data: updateRes.rows[0] });
                }
            }
            const insertRes = await db.query(`
                INSERT INTO MenuItems (StoreID, ItemName, CategoryName, BasePrice, ImageUrl, Description, SKU, AllowsTopping, AvailableToppings)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                ON CONFLICT (StoreID, SKU) DO UPDATE SET
                    ItemName = EXCLUDED.ItemName,
                    CategoryName = EXCLUDED.CategoryName,
                    BasePrice = EXCLUDED.BasePrice,
                    ImageUrl = EXCLUDED.ImageUrl,
                    Description = EXCLUDED.Description,
                    AllowsTopping = EXCLUDED.AllowsTopping,
                    AvailableToppings = EXCLUDED.AvailableToppings,
                    UpdatedAt = CURRENT_TIMESTAMP
                RETURNING *
            `, [storeId, name, cat, price, img, desc, finalSku, allowTopping, JSON.stringify(allowedToppings)]);
            return res.json({ success: true, message: 'Đã lưu món thành công vào Neon DB', data: insertRes.rows[0] });
        } catch (e) {
            console.error('Lỗi lưu MenuItems vào Neon:', e.message);
            return res.status(500).json({ error: e.message });
        }
    }

    if (dbItemId) {
        const item = mockMenu.find(m => m.ItemID === dbItemId && m.StoreID === storeId);
        if (item) {
            Object.assign(item, { ItemName: name, CategoryName: cat, BasePrice: price, Img: img, Description: desc, AllowTopping: allowTopping, AllowedToppings: allowedToppings });
        }
    } else {
        mockMenu.push({
            ItemID: Date.now(), StoreID: storeId, ItemName: name, CategoryName: cat, BasePrice: price,
            Img: img, Description: desc, AllowTopping: allowTopping, AllowedToppings: allowedToppings
        });
    }
    res.json({ success: true, message: 'Đã lưu món (Mock)' });
});

app.delete('/api/menu/:id', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const itemId = parseInt(req.params.id, 10);
    if (db.isConfigured()) {
        try {
            await db.query('DELETE FROM MenuItems WHERE ItemID = $1 AND StoreID = $2', [itemId, req.storeId]);
            return res.json({ success: true, message: 'Đã xóa món khỏi Neon DB' });
        } catch (e) {
            return res.status(500).json({ error: e.message });
        }
    }
    mockMenu = mockMenu.filter(m => !(m.ItemID === itemId && m.StoreID === req.storeId));
    res.json({ success: true, message: 'Đã xóa món (Mock)' });
});

// =============================================================================
// TOPPINGS (đọc: mọi vai trò của quán; ghi: quản lý). Dùng để đối chiếu giá hóa đơn.
// =============================================================================
function parseToppingPayload(body) {
    const b = body || {};
    const name = String(b.name || '').trim();
    const price = Number(b.price);
    if (!name || name.length > 100) return { error: 'Tên topping không hợp lệ (1-100 ký tự)!' };
    if (!Number.isInteger(price) || price < 0 || price > 10000000) return { error: 'Giá topping phải là số nguyên từ 0 đến 10.000.000!' };
    const rawId = Number(b.id);
    const id = Number.isInteger(rawId) && rawId > 0 && rawId < 1000000000 ? rawId : null; // id dạng 'top-1'/timestamp = chưa có trong DB
    return { value: { id, name, price, isAvailable: b.isAvailable !== false } };
}

app.get('/api/toppings', requireAuth(...STORE_ROLES), async (req, res) => {
    if (db.isConfigured()) {
        try {
            const r = await db.query('SELECT * FROM Toppings WHERE StoreID = $1 ORDER BY ToppingID ASC', [req.storeId]);
            return res.json({ success: true, data: r.rows, source: 'Neon DB' });
        } catch (e) {
            return res.status(500).json({ success: false, error: e.message });
        }
    }
    res.json({ success: true, data: mockToppings.filter(t => t.StoreID === req.storeId), source: 'Mock Data' });
});

app.post('/api/toppings', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const parsed = parseToppingPayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });
    const t = parsed.value;
    if (db.isConfigured()) {
        try {
            if (t.id) {
                const u = await db.query(`UPDATE Toppings SET ToppingName = $1, Price = $2, IsAvailable = $3 WHERE ToppingID = $4 AND StoreID = $5 RETURNING *`,
                    [t.name, t.price, t.isAvailable, t.id, req.storeId]);
                if (u.rows[0]) return res.json({ success: true, data: u.rows[0] });
            }
            const r = await db.query(`
                INSERT INTO Toppings (StoreID, ToppingName, Price, IsAvailable) VALUES ($1, $2, $3, $4)
                ON CONFLICT (StoreID, ToppingName) DO UPDATE SET Price = EXCLUDED.Price, IsAvailable = EXCLUDED.IsAvailable
                RETURNING *`, [req.storeId, t.name, t.price, t.isAvailable]);
            return res.json({ success: true, data: r.rows[0] });
        } catch (e) {
            if (e.code === '23505') return res.status(409).json({ success: false, error: 'Tên topping đã tồn tại!' });
            return res.status(500).json({ success: false, error: e.message });
        }
    }
    let row = (t.id && mockToppings.find(x => x.ToppingID === t.id && x.StoreID === req.storeId))
        || mockToppings.find(x => x.StoreID === req.storeId && x.ToppingName === t.name);
    if (row) Object.assign(row, { ToppingName: t.name, Price: t.price, IsAvailable: t.isAvailable });
    else { row = { ToppingID: ++mockToppingSeq, StoreID: req.storeId, ToppingName: t.name, Price: t.price, IsAvailable: t.isAvailable }; mockToppings.push(row); }
    res.json({ success: true, data: row });
});

app.delete('/api/toppings/:id', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ success: false, error: 'ID không hợp lệ!' });
    if (db.isConfigured()) {
        try {
            await db.query('DELETE FROM Toppings WHERE ToppingID = $1 AND StoreID = $2', [id, req.storeId]);
            return res.json({ success: true });
        } catch (e) {
            return res.status(500).json({ success: false, error: e.message });
        }
    }
    mockToppings = mockToppings.filter(t => !(t.ToppingID === id && t.StoreID === req.storeId));
    res.json({ success: true });
});

// =============================================================================
// STAFF (chỉ quản lý). Không bao giờ trả mật khẩu; PIN chỉ trả cho quản lý để cấp lại cho nhân viên.
// =============================================================================
function publicStaff(s) {
    const { Password, PasswordHash, ...rest } = s;
    return rest;
}

async function pinTakenByOther(pin, exceptUserId) {
    if (db.isConfigured()) {
        const r = await db.query('SELECT 1 FROM StaffUsers WHERE Pin = $1 AND UserID <> $2 LIMIT 1', [pin, exceptUserId || 0]);
        return r.rows.length > 0;
    }
    return mockStaff.some(s => s.Pin === pin && s.UserID !== exceptUserId);
}

app.get('/api/staff', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const storeId = req.storeId;
    if (db.isConfigured()) {
        try {
            const result = await db.query(`
                SELECT UserID, StoreID, Username, FullName, Role, Phone, Pin, IsActive, CreatedAt 
                FROM StaffUsers 
                WHERE StoreID = $1 
                ORDER BY UserID ASC
            `, [storeId]);
            return res.json({ success: true, data: result.rows, source: 'Neon DB' });
        } catch (e) {
            console.warn('Lỗi truy vấn Neon:', e.message);
        }
    }
    res.json({ success: true, data: mockStaff.filter(s => s.StoreID === storeId).map(publicStaff), source: 'Mock Data' });
});

app.post('/api/staff', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const { id, username, password, fullName, name, phone, isActive = true } = req.body || {};
    const storeId = req.storeId;
    const finalName = fullName || name;
    const finalUser = (username || phone || ('nv_' + Date.now().toString().slice(-4))).toString().toLowerCase().trim();
    const finalPin = req.body.pin ? String(req.body.pin).trim() : '1234';
    const rawRole = String(req.body.role || 'Waiter');
    const role = STAFF_ROLE_ALIASES[rawRole.toLowerCase()] || rawRole;

    if (!finalName) return res.status(400).json({ error: 'Tên nhân viên là bắt buộc!' });
    if (!ALL_STAFF_ROLES.includes(role)) return res.status(400).json({ error: 'Vai trò không hợp lệ!' });
    if (!/^\d{4}$/.test(finalPin)) return res.status(400).json({ error: 'Mã PIN phải gồm đúng 4 chữ số!' });

    const isClientTimestamp = id && Number(id) > 1000000000;
    const dbUserId = (!id || isClientTimestamp) ? null : parseInt(id, 10);

    try {
        if (await pinTakenByOther(finalPin, dbUserId)) {
            return res.status(409).json({ error: 'Mã PIN này đã được nhân viên khác sử dụng. Vui lòng chọn PIN khác!' });
        }
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }

    // Mật khẩu: nếu không nhập khi tạo mới thì mặc định = PIN (băm). Khi sửa chỉ đổi nếu có nhập.
    const newPassHash = password ? auth.hashPassword(password) : null;

    if (db.isConfigured()) {
        try {
            if (dbUserId) {
                const updateRes = await db.query(`
                    UPDATE StaffUsers 
                    SET FullName = $1, Role = $2, Phone = $3, Pin = $4, Username = $5, IsActive = $6,
                        Password = COALESCE($9, Password), UpdatedAt = CURRENT_TIMESTAMP
                    WHERE UserID = $7 AND StoreID = $8
                    RETURNING UserID, StoreID, Username, FullName, Role, Phone, Pin, IsActive
                `, [finalName, role, phone, finalPin, finalUser, isActive, dbUserId, storeId, newPassHash]);
                if (updateRes.rows.length > 0) {
                    return res.json({ success: true, message: 'Đã cập nhật nhân viên trên Neon DB', data: updateRes.rows[0] });
                }
            }
            const insertRes = await db.query(`
                INSERT INTO StaffUsers (StoreID, Username, Password, Pin, FullName, Role, Phone, IsActive)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                ON CONFLICT (StoreID, Username) DO UPDATE SET
                    FullName = EXCLUDED.FullName,
                    Role = EXCLUDED.Role,
                    Phone = EXCLUDED.Phone,
                    Pin = EXCLUDED.Pin,
                    Password = EXCLUDED.Password,
                    IsActive = EXCLUDED.IsActive,
                    UpdatedAt = CURRENT_TIMESTAMP
                RETURNING UserID, StoreID, Username, FullName, Role, Phone, Pin, IsActive
            `, [storeId, finalUser, newPassHash || auth.hashPassword(finalPin), finalPin, finalName, role, phone, isActive]);
            return res.json({ success: true, message: 'Đã lưu nhân viên thành công vào Neon DB', data: insertRes.rows[0] });
        } catch (e) {
            console.error('Lỗi lưu StaffUsers vào Neon:', e.message);
            return res.status(500).json({ error: e.message });
        }
    }

    if (dbUserId) {
        const staff = mockStaff.find(s => s.UserID === dbUserId && s.StoreID === storeId);
        if (staff) {
            Object.assign(staff, { FullName: finalName, Role: role, Phone: phone, Pin: finalPin, Username: finalUser, IsActive: isActive });
            if (newPassHash) staff.Password = newPassHash;
        }
    } else {
        mockStaff.push({
            UserID: Date.now(), StoreID: storeId, Username: finalUser, Password: newPassHash || auth.hashPassword(finalPin),
            FullName: finalName, Role: role, Phone: phone, Pin: finalPin, IsActive: isActive
        });
    }
    res.json({ success: true, message: 'Lưu nhân viên thành công' });
});

app.delete('/api/staff/:id', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (id === req.auth.uid) return res.status(400).json({ error: 'Không thể tự xóa tài khoản đang đăng nhập!' });

    if (db.isConfigured()) {
        try {
            await db.query('DELETE FROM StaffUsers WHERE UserID = $1 AND StoreID = $2', [id, req.storeId]);
            return res.json({ success: true, message: 'Đã xóa nhân viên' });
        } catch (e) {
            return res.status(500).json({ error: e.message });
        }
    }
    mockStaff = mockStaff.filter(s => !(s.UserID === id && s.StoreID === req.storeId));
    res.json({ success: true, message: 'Đã xóa nhân viên' });
});

// =============================================================================
// ORDERS
// =============================================================================
const PAY_METHOD_MAP = { 'tiền mặt': 'Cash', cash: 'Cash', 'vietqr napas': 'VietQR', vietqr: 'VietQR', 'thẻ pos': 'Card', card: 'Card', momo: 'Momo', zalopay: 'ZaloPay' };

const money = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 1e10 ? Math.round(n) : null;
};

// Kiểm tra & chuẩn hóa payload hóa đơn từ POS. Trả { error } hoặc { value }.
function parseInvoicePayload(body) {
    const b = body || {};
    const code = String(b.code || '').trim();
    if (!code || code.length > 50) return { error: 'Mã hóa đơn không hợp lệ!' };
    if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 200) return { error: 'Hóa đơn phải có từ 1 đến 200 món!' };
    const items = [];
    for (const it of b.items) {
        const quantity = Number(it && it.quantity);
        const unitPrice = money(it && it.unitPrice);
        const lineTotal = money(it && (it.itemTotal !== undefined ? it.itemTotal : unitPrice * quantity));
        const name = String((it && it.name) || '').trim().slice(0, 150);
        if (!name || !Number.isInteger(quantity) || quantity <= 0 || quantity > 1000 || unitPrice === null || lineTotal === null) {
            return { error: 'Có món trong hóa đơn không hợp lệ (tên/số lượng/đơn giá)!' };
        }
        const note = String(it.note || '').slice(0, 500);
        const sizeMatch = /Size\s*([SML])\b/i.exec(note);
        const itemId = Number.isInteger(Number(it.id)) && Number(it.id) > 0 && Number(it.id) < 1000000000 ? Number(it.id) : null;
        const explicitSize = String(it.size || '').toUpperCase();
        let toppings;
        if (Array.isArray(it.toppings)) {
            toppings = [];
            for (const t of it.toppings.slice(0, 20)) {
                const price = money(t && t.price);
                const tname = String((t && t.name) || '').trim().slice(0, 80);
                if (!tname || price === null) return { error: 'Có topping trong hóa đơn không hợp lệ!' };
                toppings.push({ name: tname, price });
            }
        }
        items.push({ itemId, name, unitPrice, quantity, lineTotal, note, toppings,
            size: ['S', 'M', 'L'].includes(explicitSize) ? explicitSize : (sizeMatch ? sizeMatch[1].toUpperCase() : 'M') });
    }
    const subtotal = money(b.subtotal), discount = money(b.discount || 0), tax = money(b.tax || 0), total = money(b.total);
    if (subtotal === null || discount === null || tax === null || total === null) return { error: 'Số tiền hóa đơn không hợp lệ!' };
    const payMethod = PAY_METHOD_MAP[String(b.payMethod || '').trim().toLowerCase()] || 'Cash';
    const rawTable = String(b.tableId === undefined || b.tableId === null ? '' : b.tableId);
    const isTakeAway = rawTable === 'takeaway';
    const tableId = /^\d+$/.test(rawTable) && Number(rawTable) < 1000000000 ? Number(rawTable) : null;
    const tableName = String(b.tableName || '').slice(0, 80);
    return { value: { code, items, subtotal, discount, tax, total, payMethod, isTakeAway, tableId, tableName } };
}

// Thực đơn + topping của quán để đối chiếu giá (q = hàm truy vấn DB, hoặc null khi chạy mock)
async function loadPriceCatalog(q, storeId) {
    if (q) {
        const m = await q('SELECT ItemID, ItemName, BasePrice FROM MenuItems WHERE StoreID = $1', [storeId]);
        const t = await q('SELECT ToppingName, Price FROM Toppings WHERE StoreID = $1', [storeId]);
        return {
            menu: m.rows.map(r => ({ id: r.ItemID, name: r.ItemName, price: Number(r.BasePrice) })),
            toppings: new Map(t.rows.map(r => [pricing.norm(r.ToppingName), Number(r.Price)]))
        };
    }
    return {
        menu: mockMenu.filter(x => x.StoreID === storeId).map(x => ({ id: x.ItemID, name: x.ItemName, price: Number(x.BasePrice) })),
        toppings: new Map(mockToppings.filter(t => t.StoreID === storeId).map(t => [pricing.norm(t.ToppingName), t.Price]))
    };
}
const STRICT_PRICE_CHECK = () => process.env.STRICT_PRICE_CHECK === '1';

app.get('/api/orders', requireAuth(...MANAGER_ROLES, 'Cashier'), async (req, res) => {
    const storeId = req.storeId;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const withDetails = req.query.details === '1';
    if (db.isConfigured()) {
        try {
            const result = await db.query('SELECT * FROM Orders WHERE StoreID = $1 ORDER BY OrderID DESC LIMIT $2', [storeId, limit]);
            const orders = result.rows;
            if (withDetails && orders.length) {
                const det = await db.query(
                    'SELECT OrderID, ItemID, ItemNameSnapshot, UnitPrice, Quantity, Size, CustomerNote, TotalLineAmount, ExpectedUnitPrice FROM OrderDetails WHERE StoreID = $1 AND OrderID = ANY($2) ORDER BY OrderDetailID',
                    [storeId, orders.map(o => o.OrderID)]);
                const byOrder = {};
                det.rows.forEach(d => { (byOrder[d.OrderID] = byOrder[d.OrderID] || []).push(d); });
                orders.forEach(o => { o.Items = byOrder[o.OrderID] || []; });
            }
            return res.json({ success: true, data: orders, source: 'Neon DB' });
        } catch (e) {
            console.warn('Lỗi truy vấn Neon:', e.message);
        }
    }
    res.json({ success: true, data: mockOrders.filter(o => o.StoreID === storeId).slice(0, limit), source: 'Mock Data' });
});

// Ghi hóa đơn đã thanh toán từ POS (idempotent theo mã hóa đơn: gửi lại cùng mã không tạo bản ghi trùng)
app.post('/api/orders', requireAuth(...MANAGER_ROLES, 'Cashier'), async (req, res) => {
    const parsed = parseInvoicePayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });
    const inv = parsed.value;
    const storeId = req.storeId;
    const note = [inv.tableName, req.body.cashier ? `Thu ngân: ${String(req.body.cashier).slice(0, 60)}` : ''].filter(Boolean).join(' | ');

    if (db.isConfigured()) {
        try {
            const out = await db.transaction(async (q) => {
                let tableId = null;
                if (inv.tableId) {
                    const t = await q('SELECT TableID FROM Tables WHERE TableID = $1 AND StoreID = $2', [inv.tableId, storeId]);
                    tableId = t.rows[0] ? t.rows[0].TableID : null;
                }
                const created = await q(`
                    INSERT INTO Orders (StoreID, OrderCode, TableID, CashierUserID, OrderType, OrderStatus, PaymentStatus, PaymentMethod,
                                        Subtotal, DiscountAmount, TaxAmount, TotalAmount, CashierNote, ClosedAt)
                    VALUES ($1, $2, $3, $4, $5, 'Completed', 'Paid', $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
                    ON CONFLICT (StoreID, OrderCode) DO NOTHING
                    RETURNING *`,
                    [storeId, inv.code, tableId, req.auth.uid || null, inv.isTakeAway ? 'TakeAway' : 'DineIn', inv.payMethod,
                     inv.subtotal, inv.discount, inv.tax, inv.total, note]);
                if (!created.rows[0]) {
                    const existing = await q('SELECT * FROM Orders WHERE StoreID = $1 AND OrderCode = $2', [storeId, inv.code]);
                    if (Number(existing.rows[0].TotalAmount) !== inv.total) return { codeConflict: true };
                    return { order: existing.rows[0], duplicate: true };
                }
                const order = created.rows[0];
                const check = pricing.verifyInvoice(inv, await loadPriceCatalog(q, storeId));
                if (STRICT_PRICE_CHECK() && check.check === 'Mismatch') {
                    const err = new Error(check.notes); err.priceMismatch = true; throw err; // rollback transaction
                }
                inv.items.forEach((it, i) => { it.expected = check.items[i]; });
                await q('UPDATE Orders SET PriceCheck = $1, PriceCheckNote = $2, Subtotal = $3 WHERE OrderID = $4', [check.check, check.notes || null, check.subtotal, order.OrderID]);
                for (const it of inv.items) {
                    await q(`
                        INSERT INTO OrderDetails (StoreID, OrderID, ItemID, ItemNameSnapshot, UnitPrice, Quantity, Size, TotalLineAmount, ExpectedUnitPrice, BaristaStatus, CustomerNote)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Served', $10)`,
                        [storeId, order.OrderID, it.expected.menuItemId, it.name, it.unitPrice, it.quantity, it.size, it.unitPrice * it.quantity, it.expected.expectedUnitPrice, it.note]);
                }
                order.PriceCheck = check.check; order.PriceCheckNote = check.notes || null; order.Subtotal = check.subtotal;
                return { order, duplicate: false };
            });
            if (out.codeConflict) return res.status(409).json({ success: false, codeConflict: true, error: 'Mã hóa đơn đã thuộc về một hóa đơn khác!' });
            return res.json({ success: true, duplicate: out.duplicate, message: out.duplicate ? 'Hóa đơn đã tồn tại' : 'Đã lưu hóa đơn', data: out.order });
        } catch (e) {
            if (e.priceMismatch) return res.status(422).json({ success: false, error: 'Giá hóa đơn không khớp thực đơn: ' + e.message });
            console.error('Lỗi lưu hóa đơn:', e.message);
            return res.status(500).json({ success: false, error: 'Không lưu được hóa đơn: ' + e.message });
        }
    }

    const dup = mockOrders.find(o => o.StoreID === storeId && o.OrderCode === inv.code);
    if (dup && Number(dup.TotalAmount) !== inv.total) return res.status(409).json({ success: false, codeConflict: true, error: 'Mã hóa đơn đã thuộc về một hóa đơn khác!' });
    if (dup) return res.json({ success: true, duplicate: true, message: 'Hóa đơn đã tồn tại', data: dup });
    const check = pricing.verifyInvoice(inv, await loadPriceCatalog(null, storeId));
    if (STRICT_PRICE_CHECK() && check.check === 'Mismatch') {
        return res.status(422).json({ success: false, error: 'Giá hóa đơn không khớp thực đơn: ' + check.notes });
    }
    const order = {
        OrderID: mockOrders.length + 1, StoreID: storeId, OrderCode: inv.code, OrderStatus: 'Completed', PaymentStatus: 'Paid',
        PriceCheck: check.check, PriceCheckNote: check.notes || null,
        PaymentMethod: inv.payMethod, OrderType: inv.isTakeAway ? 'TakeAway' : 'DineIn', Subtotal: check.subtotal, DiscountAmount: inv.discount,
        TaxAmount: inv.tax, TotalAmount: inv.total, CashierNote: note, CreatedAt: new Date().toISOString(),
        Items: inv.items.map((i, idx) => ({ ItemID: check.items[idx].menuItemId, ItemNameSnapshot: i.name, UnitPrice: i.unitPrice, Quantity: i.quantity, Size: i.size, CustomerNote: i.note, TotalLineAmount: i.unitPrice * i.quantity, ExpectedUnitPrice: check.items[idx].expectedUnitPrice }))
    };
    mockOrders.unshift(order);
    res.json({ success: true, duplicate: false, message: 'Đã lưu hóa đơn (Mock)', data: order });
});

// Hủy hóa đơn: chỉ quản lý (kiểm tra vai trò từ token, không dùng PIN cố định)
app.post('/api/orders/void', requireAuth(...MANAGER_ROLES), async (req, res) => {
    const { code, reason } = req.body || {};
    if (!code) return res.status(400).json({ error: 'Thiếu mã hóa đơn!' });
    const managerName = req.auth.name || req.auth.username;

    if (db.isConfigured()) {
        try {
            const updateRes = await db.query(`
                UPDATE Orders 
                SET OrderStatus = 'Cancelled', CancelReason = $1, CancelledBy = $2, UpdatedAt = CURRENT_TIMESTAMP
                WHERE OrderCode = $3 AND StoreID = $4
                RETURNING *
            `, [reason || 'Quản lý duyệt hủy', managerName, code, req.storeId]);
            if (!updateRes.rows[0]) return res.status(404).json({ error: 'Không tìm thấy hóa đơn!' });
            return res.json({ success: true, message: `Đã hủy hóa đơn ${code}`, data: updateRes.rows[0] });
        } catch (e) {
            return res.status(500).json({ error: e.message });
        }
    }
    const mo = mockOrders.find(o => o.StoreID === req.storeId && o.OrderCode === code);
    if (!mo) return res.status(404).json({ error: 'Không tìm thấy hóa đơn!' });
    Object.assign(mo, { OrderStatus: 'Cancelled', CancelReason: reason || 'Quản lý duyệt hủy', CancelledBy: managerName });
    res.json({ success: true, message: `✓ Đã hủy hóa đơn ${code} theo ủy quyền của ${managerName}`, data: mo });
});

// =============================================================================
// ĐƠN ĐANG MỞ THEO BÀN (waiter <-> POS). Mỗi bàn 1 bản ghi có Version; ghi kèm baseVersion để phát hiện xung đột (409).
// =============================================================================
const OPEN_ORDER_ROLES = ['Waiter', 'Cashier', ...MANAGER_ROLES];
const TABLE_KEY_RE = /^[A-Za-z0-9_-]{1,20}$/;

function validOpenOrderData(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
    if (!Array.isArray(d.cart) || d.cart.length > 200) return false;
    return JSON.stringify(d).length <= 200000;
}
const openOrderOut = (r) => ({ TableKey: r.TableKey, Data: r.Data, Version: r.Version, UpdatedAt: r.UpdatedAt, UpdatedBy: r.UpdatedBy });

app.get('/api/open-orders', requireAuth(...OPEN_ORDER_ROLES), async (req, res) => {
    if (db.isConfigured()) {
        try {
            const r = await db.query('SELECT TableKey, Data, Version, UpdatedAt, UpdatedBy FROM OpenOrders WHERE StoreID = $1', [req.storeId]);
            return res.json({ success: true, data: r.rows.map(openOrderOut), source: 'Neon DB' });
        } catch (e) { return res.status(500).json({ success: false, error: e.message }); }
    }
    res.json({ success: true, data: mockOpenOrders.filter(o => o.StoreID === req.storeId).map(openOrderOut), source: 'Mock Data' });
});

app.put('/api/open-orders/:key', requireAuth(...OPEN_ORDER_ROLES), async (req, res) => {
    const key = req.params.key;
    if (!TABLE_KEY_RE.test(key)) return res.status(400).json({ success: false, error: 'Mã bàn không hợp lệ!' });
    const { data } = req.body || {};
    const baseVersion = Number((req.body || {}).baseVersion);
    if (!validOpenOrderData(data)) return res.status(400).json({ success: false, error: 'Dữ liệu đơn không hợp lệ!' });
    if (!Number.isInteger(baseVersion) || baseVersion < 0) return res.status(400).json({ success: false, error: 'baseVersion không hợp lệ!' });
    const who = (req.auth.name || req.auth.username || '').slice(0, 100);
    const conflict = (cur) => res.status(409).json({ success: false, conflict: true, error: 'Đơn đã được thiết bị khác thay đổi', current: cur ? openOrderOut(cur) : null });

    if (db.isConfigured()) {
        try {
            let r;
            if (baseVersion === 0) {
                r = await db.query(`INSERT INTO OpenOrders (StoreID, TableKey, Data, UpdatedBy) VALUES ($1, $2, $3, $4)
                    ON CONFLICT (StoreID, TableKey) DO NOTHING RETURNING *`, [req.storeId, key, JSON.stringify(data), who]);
            } else {
                r = await db.query(`UPDATE OpenOrders SET Data = $1, Version = Version + 1, UpdatedAt = CURRENT_TIMESTAMP, UpdatedBy = $2
                    WHERE StoreID = $3 AND TableKey = $4 AND Version = $5 RETURNING *`, [JSON.stringify(data), who, req.storeId, key, baseVersion]);
            }
            if (r.rows[0]) return res.json({ success: true, data: openOrderOut(r.rows[0]) });
            const cur = await db.query('SELECT * FROM OpenOrders WHERE StoreID = $1 AND TableKey = $2', [req.storeId, key]);
            return conflict(cur.rows[0]);
        } catch (e) { return res.status(500).json({ success: false, error: e.message }); }
    }
    const cur = mockOpenOrders.find(o => o.StoreID === req.storeId && o.TableKey === key);
    if (baseVersion === 0 ? !!cur : (!cur || cur.Version !== baseVersion)) return conflict(cur);
    if (cur) Object.assign(cur, { Data: data, Version: cur.Version + 1, UpdatedAt: new Date().toISOString(), UpdatedBy: who });
    else mockOpenOrders.push({ StoreID: req.storeId, TableKey: key, Data: data, Version: 1, UpdatedAt: new Date().toISOString(), UpdatedBy: who });
    res.json({ success: true, data: openOrderOut(mockOpenOrders.find(o => o.StoreID === req.storeId && o.TableKey === key)) });
});

app.delete('/api/open-orders/:key', requireAuth(...OPEN_ORDER_ROLES), async (req, res) => {
    const key = req.params.key;
    if (!TABLE_KEY_RE.test(key)) return res.status(400).json({ success: false, error: 'Mã bàn không hợp lệ!' });
    const baseVersion = Number(req.query.baseVersion);
    if (!Number.isInteger(baseVersion) || baseVersion < 1) return res.status(400).json({ success: false, error: 'baseVersion không hợp lệ!' });
    const conflict = (cur) => res.status(409).json({ success: false, conflict: true, error: 'Đơn đã được thiết bị khác thay đổi', current: openOrderOut(cur) });

    if (db.isConfigured()) {
        try {
            const r = await db.query('DELETE FROM OpenOrders WHERE StoreID = $1 AND TableKey = $2 AND Version = $3 RETURNING TableKey', [req.storeId, key, baseVersion]);
            if (r.rows[0]) return res.json({ success: true });
            const cur = await db.query('SELECT * FROM OpenOrders WHERE StoreID = $1 AND TableKey = $2', [req.storeId, key]);
            return cur.rows[0] ? conflict(cur.rows[0]) : res.json({ success: true }); // đã bị xóa từ trước
        } catch (e) { return res.status(500).json({ success: false, error: e.message }); }
    }
    const cur = mockOpenOrders.find(o => o.StoreID === req.storeId && o.TableKey === key);
    if (!cur) return res.json({ success: true });
    if (cur.Version !== baseVersion) return conflict(cur);
    mockOpenOrders = mockOpenOrders.filter(o => o !== cur);
    res.json({ success: true });
});

// =============================================================================
// BARISTA KDS: phiếu pha chế (waiter bắn đơn -> barista nhận/pha/xong -> lưu trữ)
// =============================================================================
const TICKET_STATUSES = ['pending', 'brewing', 'ready', 'archived'];
const TICKET_TTL_MS = 24 * 3600 * 1000; // chỉ hiện phiếu trong 24 giờ gần nhất
let mockTickets = [];

function parseTicketPayload(body) {
    const b = body || {};
    const code = String(b.code || '').trim();
    if (!/^[A-Za-z0-9_-]{3,30}$/.test(code)) return { error: 'Mã phiếu không hợp lệ!' };
    if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 100) return { error: 'Phiếu phải có từ 1 đến 100 món!' };
    const items = [];
    for (const it of b.items) {
        const quantity = Number(it && it.quantity);
        const name = String((it && it.name) || '').trim().slice(0, 150);
        if (!name || !Number.isInteger(quantity) || quantity <= 0 || quantity > 100) return { error: 'Có món trong phiếu không hợp lệ (tên/số lượng)!' };
        items.push({ name, quantity, size: String(it.size || '').slice(0, 10), note: String(it.note || '').slice(0, 300) });
    }
    return { value: {
        code, items,
        tableRef: String(b.tableId === undefined || b.tableId === null ? '' : b.tableId).slice(0, 20),
        tableName: String(b.tableName || '').slice(0, 80),
        waiterName: String(b.waiterName || '').slice(0, 100)
    } };
}

app.get('/api/barista/tickets', requireAuth('Barista', 'Cashier', 'Waiter', ...MANAGER_ROLES), async (req, res) => {
    if (db.isConfigured()) {
        try {
            const r = await db.query(`
                SELECT * FROM KitchenTickets
                WHERE StoreID = $1 AND Status <> 'archived' AND CreatedAt > CURRENT_TIMESTAMP - INTERVAL '24 hours'
                ORDER BY CreatedAt ASC LIMIT 200`, [req.storeId]);
            return res.json({ success: true, data: r.rows, source: 'Neon DB' });
        } catch (e) {
            return res.status(500).json({ success: false, error: e.message });
        }
    }
    const now = Date.now();
    res.json({ success: true, source: 'Mock Data', data: mockTickets.filter(t => t.StoreID === req.storeId && t.Status !== 'archived' && now - new Date(t.CreatedAt).getTime() < TICKET_TTL_MS) });
});

// Bắn đơn sang Barista (idempotent theo mã phiếu)
app.post('/api/barista/tickets', requireAuth('Waiter', 'Cashier', ...MANAGER_ROLES), async (req, res) => {
    const parsed = parseTicketPayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });
    const t = parsed.value;

    if (db.isConfigured()) {
        try {
            const ins = await db.query(`
                INSERT INTO KitchenTickets (StoreID, TicketCode, TableRef, TableName, WaiterName, Items)
                VALUES ($1, $2, $3, $4, $5, $6)
                ON CONFLICT (StoreID, TicketCode) DO NOTHING
                RETURNING *`, [req.storeId, t.code, t.tableRef, t.tableName, t.waiterName, JSON.stringify(t.items)]);
            if (ins.rows[0]) return res.json({ success: true, duplicate: false, data: ins.rows[0] });
            const ex = await db.query('SELECT * FROM KitchenTickets WHERE StoreID = $1 AND TicketCode = $2', [req.storeId, t.code]);
            return res.json({ success: true, duplicate: true, data: ex.rows[0] });
        } catch (e) {
            return res.status(500).json({ success: false, error: e.message });
        }
    }
    const dup = mockTickets.find(x => x.StoreID === req.storeId && x.TicketCode === t.code);
    if (dup) return res.json({ success: true, duplicate: true, data: dup });
    const row = { TicketID: mockTickets.length + 1, StoreID: req.storeId, TicketCode: t.code, TableRef: t.tableRef, TableName: t.tableName,
        WaiterName: t.waiterName, Status: 'pending', Items: t.items, CreatedAt: new Date().toISOString(), UpdatedAt: new Date().toISOString() };
    mockTickets.push(row);
    res.json({ success: true, duplicate: false, data: row });
});

// Đổi trạng thái phiếu: pending -> brewing -> ready -> archived
app.patch('/api/barista/tickets/:code', requireAuth('Barista', ...MANAGER_ROLES), async (req, res) => {
    const status = String((req.body || {}).status || '');
    if (!TICKET_STATUSES.includes(status)) return res.status(400).json({ success: false, error: 'Trạng thái phiếu không hợp lệ!' });
    const code = req.params.code;

    if (db.isConfigured()) {
        try {
            const r = await db.query('UPDATE KitchenTickets SET Status = $1, UpdatedAt = CURRENT_TIMESTAMP WHERE StoreID = $2 AND TicketCode = $3 RETURNING *', [status, req.storeId, code]);
            if (!r.rows[0]) return res.status(404).json({ success: false, error: 'Không tìm thấy phiếu!' });
            return res.json({ success: true, data: r.rows[0] });
        } catch (e) {
            return res.status(500).json({ success: false, error: e.message });
        }
    }
    const row = mockTickets.find(x => x.StoreID === req.storeId && x.TicketCode === code);
    if (!row) return res.status(404).json({ success: false, error: 'Không tìm thấy phiếu!' });
    row.Status = status; row.UpdatedAt = new Date().toISOString();
    res.json({ success: true, data: row });
});

// Xử lý lỗi chung: trả JSON thay vì HTML stack trace
app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({ success: false, error: status === 400 ? 'Dữ liệu gửi lên không hợp lệ (JSON sai cú pháp)!' : 'Lỗi máy chủ nội bộ' });
});

if (require.main === module && process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
        console.log(`🚀 CafeManager POS Backend đang chạy tại: http://localhost:${PORT}`);
        console.log(`📡 Trạng thái Neon Database: ${db.isConfigured() ? 'ĐÃ KẾT NỐI' : 'CHƯA CẤU HÌNH (Dùng Mock)'}`);
    });
}

// Xuất handler cho Vercel Serverless
module.exports = app;
