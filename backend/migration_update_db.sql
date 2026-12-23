-- =============================================================================
-- CAFEMANAGER POS - KỊCH BẢN NÂNG CẤP CƠ SỞ DỮ LIỆU (DATABASE MIGRATION)
-- Hướng dẫn: Mở Neon Console -> Vào SQL Editor -> Dán toàn bộ mã này và bấm RUN
-- =============================================================================

-- 1. CẬP NHẬT BẢNG NHÂN VIÊN (StaffUsers)
-- Thêm cột Mã PIN 4 số và Mật khẩu, cho phép không bắt buộc Email
ALTER TABLE StaffUsers ADD COLUMN IF NOT EXISTS Pin VARCHAR(10) DEFAULT '1234';
ALTER TABLE StaffUsers ADD COLUMN IF NOT EXISTS Password VARCHAR(255) DEFAULT '1234';
ALTER TABLE StaffUsers ALTER COLUMN Email DROP NOT NULL;
ALTER TABLE StaffUsers DROP CONSTRAINT IF EXISTS UQ_StaffUsers_Store_Email;
ALTER TABLE StaffUsers DROP CONSTRAINT IF EXISTS staffusers_role_check;
ALTER TABLE StaffUsers DROP CONSTRAINT IF EXISTS StaffUsers_Role_check;

-- Mở rộng quyền vai trò bao gồm Waiter, Manager
ALTER TABLE StaffUsers ADD CONSTRAINT staffusers_role_check 
    CHECK (Role IN ('SuperAdmin', 'StoreOwner', 'StoreManager', 'Manager', 'Cashier', 'Waiter', 'Barista'));

-- Đồng bộ tài khoản, mật khẩu chuẩn và mã PIN cho các tài khoản sẵn có
UPDATE StaffUsers SET Pin = '9999', Password = 'SuperAdmin@2026!' WHERE Username = 'superadmin';
UPDATE StaffUsers SET Pin = '8888', Password = 'Manager@2026!', Role = 'StoreOwner' WHERE Username = 'manager' OR Username = 'aroma_owner';
UPDATE StaffUsers SET Pin = '1234', Password = 'Cashier@1234!', Role = 'Cashier' WHERE Username = 'cashier' OR Username = 'aroma_cashier';
UPDATE StaffUsers SET Pin = '2345', Password = 'Waiter@2345!', Role = 'Waiter' WHERE Username = 'waiter';
UPDATE StaffUsers SET Pin = '3456', Password = 'Barista@3456!', Role = 'Barista' WHERE Username = 'barista';

-- Bổ sung tài khoản Phục vụ (Waiter) và Pha chế (Barista) nếu chưa có trong DB
INSERT INTO StaffUsers (StoreID, Username, FullName, Role, Phone, Pin, Password, IsActive)
SELECT 1, 'waiter', 'Hoàng Nhân (Order)', 'Waiter', '0905555666', '2345', 'Waiter@2345!', TRUE
WHERE NOT EXISTS (SELECT 1 FROM StaffUsers WHERE Username = 'waiter');

INSERT INTO StaffUsers (StoreID, Username, FullName, Role, Phone, Pin, Password, IsActive)
SELECT 1, 'barista', 'Nguyễn Văn Barista', 'Barista', '0912333444', '3456', 'Barista@3456!', TRUE
WHERE NOT EXISTS (SELECT 1 FROM StaffUsers WHERE Username = 'barista');


-- 2. CẬP NHẬT BẢNG THỰC ĐƠN (MenuItems)
-- Mở rộng trường ảnh để lưu được Base64 và thêm cấu hình Topping
ALTER TABLE MenuItems ALTER COLUMN ImageUrl TYPE TEXT;
ALTER TABLE MenuItems ADD COLUMN IF NOT EXISTS AllowsTopping BOOLEAN DEFAULT FALSE;
ALTER TABLE MenuItems ADD COLUMN IF NOT EXISTS AvailableToppings TEXT DEFAULT '[]';

-- Bật sẵn topping cho nhóm Trà / Trà Sữa (Cà phê mặc định tắt topping)
UPDATE MenuItems 
SET AllowsTopping = TRUE, AvailableToppings = '["Trân châu đen", "Trân châu trắng", "Thạch đào giòn", "Kem Cheese Macchiato"]'
WHERE CategoryName LIKE '%Trà%' OR ItemName LIKE '%Trà%';


-- 3. TẠO BẢNG TOPPING QUÁN (Toppings) NẾU CHƯA CÓ
CREATE TABLE IF NOT EXISTS Toppings (
    ToppingID SERIAL PRIMARY KEY,
    StoreID INT NOT NULL REFERENCES Stores(StoreID) ON DELETE CASCADE,
    ToppingName VARCHAR(100) NOT NULL,
    Price NUMERIC(12, 2) NOT NULL DEFAULT 5000,
    IsAvailable BOOLEAN DEFAULT TRUE,
    CreatedAt TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT UQ_Toppings_Store_Name UNIQUE (StoreID, ToppingName)
);

-- Nạp sẵn topping mẫu cho Quán Aroma (StoreID = 1)
INSERT INTO Toppings (StoreID, ToppingName, Price, IsAvailable)
VALUES 
(1, 'Trân châu đen', 5000, TRUE),
(1, 'Trân châu trắng', 7000, TRUE),
(1, 'Thạch đào giòn', 8000, TRUE),
(1, 'Kem Cheese Macchiato', 10000, TRUE),
(1, 'Thạch sương sáo', 5000, TRUE)
ON CONFLICT (StoreID, ToppingName) DO NOTHING;


-- 4. BẢO MẬT & PHÂN QUYỀN TRUY VẤN
-- Tắt RLS để API Serverless truy vấn mượt mà theo StoreID
ALTER TABLE Tables DISABLE ROW LEVEL SECURITY;
ALTER TABLE MenuItems DISABLE ROW LEVEL SECURITY;
ALTER TABLE Orders DISABLE ROW LEVEL SECURITY;
ALTER TABLE OrderDetails DISABLE ROW LEVEL SECURITY;
ALTER TABLE Customers DISABLE ROW LEVEL SECURITY;
ALTER TABLE StaffUsers DISABLE ROW LEVEL SECURITY;
ALTER TABLE Toppings DISABLE ROW LEVEL SECURITY;

SELECT '✓ NÂNG CẤP CƠ SỞ DỮ LIỆU THÀNH CÔNG!' AS KetQua;

-- Đồng bộ lại SEQUENCE sau khi seed dữ liệu với ID cố định (nếu không, INSERT mới sẽ trùng khóa chính)
SELECT setval(pg_get_serial_sequence('Plans', 'planid'), COALESCE((SELECT MAX(PlanID) FROM Plans), 1));
SELECT setval(pg_get_serial_sequence('Stores', 'storeid'), COALESCE((SELECT MAX(StoreID) FROM Stores), 1));
SELECT setval(pg_get_serial_sequence('StaffUsers', 'userid'), COALESCE((SELECT MAX(UserID) FROM StaffUsers), 1));
SELECT setval(pg_get_serial_sequence('Tables', 'tableid'), COALESCE((SELECT MAX(TableID) FROM Tables), 1));
SELECT setval(pg_get_serial_sequence('MenuItems', 'itemid'), COALESCE((SELECT MAX(ItemID) FROM MenuItems), 1));
SELECT setval(pg_get_serial_sequence('Toppings', 'toppingid'), COALESCE((SELECT MAX(ToppingID) FROM Toppings), 1));
SELECT setval(pg_get_serial_sequence('Customers', 'customerid'), COALESCE((SELECT MAX(CustomerID) FROM Customers), 1));

-- Cột phục vụ API hủy hóa đơn (/api/orders/void)
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS CancelReason TEXT;
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS CancelledBy VARCHAR(100);

-- Cho phép lưu hóa đơn POS có món không còn trong thực đơn DB (giữ tên món ở ItemNameSnapshot)
ALTER TABLE OrderDetails ALTER COLUMN ItemID DROP NOT NULL;
ALTER TABLE OrderDetails DROP CONSTRAINT IF EXISTS orderdetails_itemid_fkey;
ALTER TABLE OrderDetails ADD CONSTRAINT orderdetails_itemid_fkey FOREIGN KEY (ItemID) REFERENCES MenuItems(ItemID) ON DELETE SET NULL;

-- Phiếu pha chế cho màn hình Barista (KDS)
CREATE TABLE IF NOT EXISTS KitchenTickets (
    TicketID SERIAL PRIMARY KEY,
    StoreID INT NOT NULL REFERENCES Stores(StoreID) ON DELETE CASCADE,
    TicketCode VARCHAR(30) NOT NULL,
    TableRef VARCHAR(20),
    TableName VARCHAR(80),
    WaiterName VARCHAR(100),
    Status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (Status IN ('pending', 'brewing', 'ready', 'archived')),
    Items JSONB NOT NULL DEFAULT '[]'::jsonb,
    CreatedAt TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UpdatedAt TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT UQ_KitchenTickets_Store_Code UNIQUE (StoreID, TicketCode)
);
CREATE INDEX IF NOT EXISTS idx_KitchenTickets_Store_Status ON KitchenTickets(StoreID, Status, CreatedAt);

-- Đối chiếu giá hóa đơn POS với thực đơn máy chủ
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS PriceCheck VARCHAR(12) DEFAULT 'Unverified';
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS PriceCheckNote TEXT;
ALTER TABLE Orders DROP CONSTRAINT IF EXISTS orders_pricecheck_check;
ALTER TABLE Orders ADD CONSTRAINT orders_pricecheck_check CHECK (PriceCheck IN ('Verified', 'Unverified', 'Mismatch'));
ALTER TABLE OrderDetails ADD COLUMN IF NOT EXISTS ExpectedUnitPrice NUMERIC(12, 2);

-- Đơn đang mở theo bàn (đồng bộ waiter <-> POS)
CREATE TABLE IF NOT EXISTS OpenOrders (
    OpenOrderID SERIAL PRIMARY KEY,
    StoreID INT NOT NULL REFERENCES Stores(StoreID) ON DELETE CASCADE,
    TableKey VARCHAR(20) NOT NULL,                 -- ID bàn (hoặc 'takeaway')
    Data JSONB NOT NULL,                           -- Giỏ hàng + khách + trạng thái đang mở của bàn
    Version INT NOT NULL DEFAULT 1,                -- Tăng mỗi lần ghi, dùng để phát hiện xung đột giữa các thiết bị
    UpdatedAt TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UpdatedBy VARCHAR(100),
    CONSTRAINT UQ_OpenOrders_Store_Table UNIQUE (StoreID, TableKey)
);
