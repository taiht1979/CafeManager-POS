// E2E 8: bàn dùng chung giữa các máy, đơn mang đi, gọi thêm món, chuyển bàn, hóa đơn không bị mất. Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = (process.env.E2E_BASE || 'http://localhost:3999'); let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== '' ? '  -> ' + String(x).slice(0, 170) : '')); };
async function login(br, user, pwd, urlRe) {
  const c = await br.newContext(); const p = await c.newPage(); const dialogs = [];
  p.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/login.html'); await p.click('#tab-btn-account');
  await p.fill('#acc-username', user); await p.fill('#acc-password', pwd);
  await Promise.all([p.waitForURL(urlRe, { timeout: 8000 }).catch(() => {}), p.click('#btn-submit-account')]);
  await p.waitForTimeout(2000); return { p, c, errs, dialogs };
}
const api = (p, path, method = 'GET', body) => p.evaluate(async ([path, method, body]) => {
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [path, method, body]);
const orders = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('pos_table_orders') || '{}'));
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name + ' (lỗi khi chạy)', false, e.message.split('\n')[0]); } };
const addWaiter = (p, id, name, price, q) => p.evaluate(([id, name, price, q]) => {
  cart.push({ cartKey: Date.now() + Math.random(), id, name, unitPrice: price, quantity: q, size: 'M', toppings: [], note: 'Size M', itemTotal: price });
  saveCurrentCart();
}, [id, name, price, q]);
const pickTable = async (p, text) => { await p.evaluate(() => openTableSelectSheet()); await p.evaluate(t => { [...document.querySelectorAll('#sheet-tables-grid button')].find(b => b.textContent.includes(t)).click(); }, text); };
(async () => {
  const br = await chromium.launch();
  const { p: adm, errs: e1 } = await login(br, 'manager', 'Manager@2026!', /store-admin/);
  const made = await api(adm, '/api/tables', 'POST', { name: "Bàn O'Hara", area: 'Sân thượng', capacity: 2 });
  const newId = String(made.json.data.TableID);
  const { p: wt, errs: e2 } = await login(br, 'waiter', 'Waiter@2345!', /waiter-order/);
  const { p: pos, errs: e3, dialogs } = await login(br, 'cashier', 'Cashier@1234!', /pos\.html/);

  await step('bàn dùng chung', async () => {
    ok('POS hiện đúng danh sách bàn của DB', await pos.evaluate(() => document.getElementById('tables-grid').textContent.includes("Bàn O'Hara") && storeTables.length === 4), await pos.evaluate(() => storeTables.map(t => t.name).join(',')));
    await pickTable(wt, "Bàn O'Hara");
    ok('waiter chọn được bàn mới (tên có dấu nháy)', await wt.evaluate(() => String(currentTableId)) === newId, await wt.evaluate(() => currentTableName));
  });

  await step('gọi thêm món', async () => {
    await addWaiter(wt, 1, 'Cà Phê Muối Đặc Biệt', 35000, 2);
    await wt.evaluate(() => submitOrderToBarista());
    await wt.waitForTimeout(1500);
    // POS gắn khách quen, giảm giá trong lúc bàn đang mở
    await pos.waitForTimeout(5000);
    await pos.evaluate(id => { selectTable(id); tableOrders[id].customer = { name: 'Khách quen', discountPercent: 10 }; tableOrders[id].directDiscount = 1000; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); }, newId);
    await wt.waitForTimeout(6000);
    await addWaiter(wt, 2, 'Cà Phê Sữa Đá Sài Gòn', 29000, 1);
    await wt.evaluate(() => submitOrderToBarista());
    await wt.waitForTimeout(1500);
    const tk = (await api(wt, '/api/barista/tickets')).json.data.filter(t => t.TableName === "Bàn O'Hara").map(t => t.Items.map(i => i.name + ' x' + i.quantity).join('+'));
    ok('gọi thêm món: phiếu thứ hai chỉ có món mới', tk.length === 2 && tk.includes('Cà Phê Sữa Đá Sài Gòn x1'), tk.join(' | '));
    await wt.evaluate(() => submitOrderToBarista()); await wt.waitForTimeout(1000);
    ok('bấm gửi lại khi không có món mới: không tạo phiếu', (await api(wt, '/api/barista/tickets')).json.data.filter(t => t.TableName === "Bàn O'Hara").length === 2);
    const row = (await api(pos, '/api/open-orders')).json.data.find(d => d.TableKey === newId).Data;
    ok('waiter thêm món không làm mất khách quen, giảm giá, giờ mở bàn', row.customer && row.customer.name === 'Khách quen' && row.directDiscount === 1000 && row.openedAt > 0, JSON.stringify([row.customer, row.directDiscount]));
  });

  await step('mang đi', async () => {
    await pickTable(wt, 'Mang đi'); await addWaiter(wt, 1, 'Cà Phê Muối Đặc Biệt', 35000, 3);
    await pos.waitForTimeout(6000);
    ok('đơn mang đi của waiter hiện ở POS', (await pos.textContent('#takeaway-badge-count')).trim() === '3', await pos.textContent('#takeaway-badge-count'));
  });

  await step('chuyển bàn', async () => {
    await pickTable(wt, 'Bàn 02'); await addWaiter(wt, 1, 'Cà Phê Muối Đặc Biệt', 35000, 1);
    await pos.waitForTimeout(6000);
    await pos.evaluate(id => { selectTable('2'); openTransferMergeModal(); setTransferAction('move'); document.getElementById('transfer-target-select').value = id; executeTransferMerge(); }, newId);
    const o = await orders(pos);
    ok('chuyển sang bàn đang có khách bị chặn, không mất đơn', o['2'] && o[newId] && o[newId].cart.length === 2 && dialogs.some(d => /đang có khách/.test(d)), Object.keys(o).join(','));
    await pos.evaluate(() => closeTransferMergeModal());
  });

  await step('xóa bàn đang mở', async () => {
    const r = await api(adm, '/api/tables/' + newId, 'DELETE');
    ok('quản lý không xóa được bàn đang có đơn', r.status === 409, r.status);
    await pos.evaluate(() => { tableOrders['777'] = { cart: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 35000, quantity: 1, note: 'Size M' }], status: 'occupied', openedAt: Date.now() }; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); reloadTableOrders(); });
    ok('đơn của bàn không còn trong danh sách vẫn hiện ở POS để thanh toán', (await pos.textContent('#tables-grid')).includes('#777'));
  });

  await step('hóa đơn', async () => {
    // Làm chậm /api/orders để hóa đơn thứ hai được tạo đúng lúc hóa đơn thứ nhất đang gửi
    await pos.route('**/api/orders', async r => { await new Promise(s => setTimeout(s, 1200)); await r.continue(); });
    await pos.evaluate(() => { selectTable('777'); selectPayTab('cash'); executeCheckoutAndPrint(); });
    await pos.waitForTimeout(400);
    await pos.evaluate(id => { selectTable(id); selectPayTab('cash'); executeCheckoutAndPrint(); }, newId);
    await pos.waitForTimeout(5000); await pos.unroute('**/api/orders');
    const hist = await pos.evaluate(() => invoicesHistory.map(i => [i.code, i.tableName, i.cashier]));
    const inDb = async () => (await api(pos, '/api/orders?limit=50')).json.data.map(o => o.OrderCode);
    const codes = await inDb();
    ok('hai hóa đơn thanh toán sát nhau đều có trong DB', hist.length === 2 && hist.every(h => codes.includes(h[0])), JSON.stringify(hist));
    ok('hóa đơn ghi đúng tên bàn và tên thu ngân đang đăng nhập', hist[0][1] === "Bàn O'Hara" && hist[0][2] === await pos.evaluate(() => CafeAuth.getCurrentUser().fullName), JSON.stringify(hist[0]));
    // Trùng mã (mã 6 số của bản cũ): hóa đơn mới không được biến mất
    await pos.evaluate(() => { const old = invoicesHistory[0]; const inv = { ...old, items: [old.items[0]], code: old.code, totalAmount: 35000, subtotal: '35.000 đ', discount: '0 đ', vat: '0 đ', synced: false, marker: 1 }; invoicesHistory.unshift(inv); queueInvoiceForServer(inv); });
    await pos.waitForTimeout(2500);
    const c = await pos.evaluate(() => invoicesHistory.find(i => i.marker).code);
    ok('trùng mã với hóa đơn khác: tự cấp mã mới và vẫn lên DB', c !== hist[0][0] && (await inDb()).includes(c), c);
    ok('hàng đợi hóa đơn rỗng', await pos.evaluate(() => localStorage.getItem('pos_invoices_unsynced')) === '[]');
  });

  await step('sửa trong lúc đang đồng bộ', async () => {
    // Bàn 2 xung đột trong lúc mạng chậm, người dùng mở thêm bàn 3: bàn 3 không được mất
    await wt.route('**/api/open-orders/2', async r => { await new Promise(s => setTimeout(s, 1500)); await r.continue(); });
    await pickTable(wt, 'Bàn 02');
    await pos.evaluate(() => { tableOrders['2'].cart[0].quantity = 4; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); });
    await addWaiter(wt, 2, 'Cà Phê Sữa Đá Sài Gòn', 29000, 1);
    await wt.waitForTimeout(700);
    await pickTable(wt, 'Bàn VIP 01'); await addWaiter(wt, 1, 'Cà Phê Muối Đặc Biệt', 35000, 6);
    await wt.waitForTimeout(9000); await wt.unroute('**/api/open-orders/2');
    const db = (await api(pos, '/api/open-orders')).json.data; const o3 = db.find(d => d.TableKey === '3'), o2 = db.find(d => d.TableKey === '2');
    ok('bàn mở thêm trong lúc đang trộn bàn khác không bị mất', o3 && o3.Data.cart[0].quantity === 6, o3 && o3.Data.cart[0].quantity);
    ok('bàn xung đột vẫn trộn đúng (4 + món mới)', o2 && o2.Data.cart.length === 2 && o2.Data.cart[0].quantity === 4, o2 && JSON.stringify(o2.Data.cart.map(i => i.quantity)));
  });

  ok('không lỗi JS', e1.length + e2.length + e3.length === 0, e1.concat(e2, e3).join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
