// E2E 6: danh mục topping đồng bộ DB <-> trang quản lý <-> máy order, và đối chiếu giá hóa đơn dùng topping DB. Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = (process.env.E2E_BASE || 'http://localhost:3999'); let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + String(x).slice(0, 170) : '')); };
async function login(br, user, pwd, urlRe) {
  const c = await br.newContext(); const p = await c.newPage(); p.on('dialog', d => d.accept());
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/login.html'); await p.click('#tab-btn-account');
  await p.fill('#acc-username', user); await p.fill('#acc-password', pwd);
  await Promise.all([p.waitForURL(urlRe, { timeout: 8000 }).catch(() => {}), p.click('#btn-submit-account')]);
  await p.waitForTimeout(1500); return { p, errs };
}
const api = (p, path, opt = {}) => p.evaluate(async ([path, opt]) => {
  const r = await fetch(path, { ...opt, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('cafemanager_auth_token') }, body: opt.body });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [path, opt]);
const localToppings = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('admin_store_toppings') || '[]'));
(async () => {
  const br = await chromium.launch();
  const { p: adm, errs: aErrs } = await login(br, 'manager', 'Manager@2026!', /store-admin/);

  // 1. Lần đồng bộ đầu: DB đã có topping mẫu -> máy quản lý lấy về
  await adm.evaluate(() => fetchLatestFromNeon()); await adm.waitForTimeout(3000);
  let tops = await localToppings(adm);
  ok('đồng bộ lần đầu: lấy topping từ DB (id số, có "Trân châu đen")', tops.some(t => t.name === 'Trân châu đen' && t.price === 5000 && Number.isInteger(t.id)), tops.map(t => t.name).join(','));

  // 2. Thêm topping qua giao diện
  await adm.fill('#new-topping-name', 'Topping E2E'); await adm.fill('#new-topping-price', '9000');
  await adm.evaluate(() => addNewStoreTopping()); await adm.waitForTimeout(1500);
  let db = (await api(adm, '/api/toppings')).json.data; const row = db.find(t => t.ToppingName === 'Topping E2E');
  ok('thêm topping qua UI -> có trong DB đúng giá', row && Number(row.Price) === 9000, row && row.Price);
  tops = await localToppings(adm); const localRow = tops.find(t => t.name === 'Topping E2E');
  ok('id cục bộ được thay bằng ToppingID của DB', localRow && localRow.id === row.ToppingID, localRow && localRow.id);
  const dup = await adm.evaluate(() => { document.getElementById('new-topping-name').value = 'Topping E2E'; document.getElementById('new-topping-price').value = '1'; addNewStoreTopping(); return JSON.parse(localStorage.getItem('admin_store_toppings')).filter(t => t.name === 'Topping E2E').length; });
  ok('thêm trùng tên bị chặn ở giao diện', dup === 1, dup);

  // 3. Máy order (thiết bị khác) tự lấy topping + thực đơn từ DB
  const { p: wt, errs: wErrs } = await login(br, 'waiter', 'Waiter@2345!', /waiter-order/);
  await wt.waitForTimeout(2000);
  const wTops = await localToppings(wt);
  ok('máy order tự nhận topping mới từ DB', wTops.some(t => t.name === 'Topping E2E' && t.price === 9000), wTops.map(t => t.name).join(','));
  const wMenu = await wt.evaluate(() => JSON.parse(localStorage.getItem('admin_store_menu') || '[]'));
  ok('máy order nhận thực đơn từ DB', wMenu.length >= 5 && wMenu.some(m => m.name === 'Cà Phê Muối Đặc Biệt' && m.price === 35000), wMenu.length);
  ok('getStoreToppings() trên máy order trả đúng danh sách DB', await wt.evaluate(() => getStoreToppings().some(t => t.name === 'Topping E2E')));

  // 4. Hóa đơn dùng topping DB: đúng giá -> Verified; topping bị sửa giá -> Unverified (không kết luận gian lận)
  const { p: pos, errs: pErrs } = await login(br, 'cashier', 'Cashier@1234!', /pos\.html/);
  const pay = (tableId, top, unit, qty) => pos.evaluate(([tid, top, unit, qty]) => {
    const o = JSON.parse(localStorage.getItem('pos_table_orders') || '{}');
    o[tid] = { cart: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: unit, quantity: qty, size: 'M', toppings: [top], note: 'Size M • +' + top.name, itemTotal: unit }], customer: null, orderMode: 'dine-in', status: 'occupied', openedAt: Date.now(), directDiscount: 0 };
    localStorage.setItem('pos_table_orders', JSON.stringify(o)); tableOrders = o; selectTable(tid); selectPayTab('cash'); executeCheckoutAndPrint();
    return JSON.parse(localStorage.getItem('pos_invoices_history'))[0].code;
  }, [tableId, top, unit, qty]);
  const c1 = await pay('1', { name: 'Topping E2E', price: 9000 }, 44000, 2); await pos.waitForTimeout(1800);
  const c2 = await pay('3', { name: 'Topping E2E', price: 2000 }, 37000, 1); await pos.waitForTimeout(1800);
  const orders = (await api(pos, '/api/orders?limit=50')).json.data;
  const o1 = orders.find(o => o.OrderCode === c1), o2 = orders.find(o => o.OrderCode === c2);
  ok('đơn có topping đúng giá DB -> Verified', o1 && o1.PriceCheck === 'Verified', o1 && o1.PriceCheck + ' ' + (o1.PriceCheckNote || ''));
  ok('đơn có topping khác giá DB -> Unverified kèm ghi chú', o2 && o2.PriceCheck === 'Unverified' && /topping/.test(o2.PriceCheckNote || ''), o2 && o2.PriceCheck + ' ' + (o2.PriceCheckNote || ''));

  // 5. Xóa topping ở quản lý -> DB -> máy order
  await adm.evaluate(id => deleteStoreTopping(String(id)), row.ToppingID); await adm.waitForTimeout(1500);
  db = (await api(adm, '/api/toppings')).json.data;
  ok('xóa topping qua UI -> mất khỏi DB', !db.some(t => t.ToppingName === 'Topping E2E'));
  await wt.evaluate(() => CafeCatalog.refresh(() => { try { renderMenu(); } catch (e) {} })); await wt.waitForTimeout(1000);
  ok('máy order cập nhật: topping đã xóa biến mất', !(await localToppings(wt)).some(t => t.name === 'Topping E2E'));

  // 6. Máy chủ chưa có topping nào -> đồng bộ lần đầu đẩy topping cục bộ lên
  for (const t of db) await api(adm, '/api/toppings/' + t.ToppingID, { method: 'DELETE' });
  ok('(chuẩn bị) DB không còn topping', (await api(adm, '/api/toppings')).json.data.length === 0);
  await adm.evaluate(() => fetchLatestFromNeon()); await adm.waitForTimeout(4000);
  db = (await api(adm, '/api/toppings')).json.data;
  const localNow = await localToppings(adm);
  ok('DB rỗng: topping cục bộ được đẩy lên đủ tên và giá, không trùng', db.length === localNow.length && localNow.every(l => db.some(t => t.ToppingName === l.name && Number(t.Price) === l.price && t.ToppingID === l.id)), db.map(t => t.ToppingName + ':' + t.Price).join(','));
  ok('không lỗi JS', aErrs.length + wErrs.length + pErrs.length === 0, aErrs.concat(wErrs, pErrs).join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
