// E2E 7: đơn mở theo bàn đồng bộ waiter <-> POS (2 thiết bị) qua DB. Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = (process.env.E2E_BASE || 'http://localhost:3999'); let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + String(x).slice(0, 170) : '')); };
async function login(br, user, pwd, urlRe) {
  const c = await br.newContext(); const p = await c.newPage(); p.on('dialog', d => d.accept());
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/login.html'); await p.click('#tab-btn-account');
  await p.fill('#acc-username', user); await p.fill('#acc-password', pwd);
  await Promise.all([p.waitForURL(urlRe, { timeout: 8000 }).catch(() => {}), p.click('#btn-submit-account')]);
  await p.waitForTimeout(1500); return { p, c, errs };
}
const api = (p, path, opt = {}) => p.evaluate(async ([path, opt]) => {
  const r = await fetch(path, { ...opt, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('cafemanager_auth_token') } });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [path, opt]);
const localOrders = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('pos_table_orders') || '{}'));
const qty = (o, k) => o[k] ? o[k].cart.reduce((s, i) => s + i.quantity, 0) : 0;
(async () => {
  const br = await chromium.launch();
  const { p: wt, errs: wErrs } = await login(br, 'waiter', 'Waiter@2345!', /waiter-order/);
  const { p: pos, c: posCtx, errs: pErrs } = await login(br, 'cashier', 'Cashier@1234!', /pos\.html/);
  ok('POS đăng nhập thật không nạp đơn mẫu', Object.keys(await localOrders(pos)).length === 0, Object.keys(await localOrders(pos)).join(','));

  // 1. Waiter mở bàn 2 -> POS thấy
  await wt.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders') || '{}'); o['2'] = { cart: [{ id: 1, name: 'Cà Phê Muối Đặc Biệt', unitPrice: 35000, quantity: 2, size: 'M', note: 'Size M', itemTotal: 35000 }], orderMode: 'dine-in', savedAt: 'x' }; localStorage.setItem('pos_table_orders', JSON.stringify(o)); });
  await wt.waitForTimeout(1500);
  let db = (await api(wt, '/api/open-orders')).json.data;
  ok('waiter lưu đơn bàn 2 -> có trong DB (version 1)', db.length === 1 && db[0].TableKey === '2' && db[0].Version === 1, JSON.stringify(db.map(d => [d.TableKey, d.Version])));
  await pos.waitForTimeout(5500);
  ok('POS (thiết bị khác) tự nhận đơn bàn 2', qty(await localOrders(pos), '2') === 2, JSON.stringify(Object.keys(await localOrders(pos))));
  ok('POS nạp lại biến trong bộ nhớ (không chỉ localStorage): bàn 2 có đúng 1 dòng món', await pos.evaluate(() => !!tableOrders['2'] && tableOrders['2'].cart.length === 1));

  // 2. POS thêm món vào bàn 2 -> waiter thấy
  await pos.evaluate(() => { tableOrders['2'].cart.push({ id: 3, name: 'Cà Phê Sữa Đá Sài Gòn', unitPrice: 29000, quantity: 1, note: 'Size M', itemTotal: 29000 }); localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); });
  await pos.waitForTimeout(1500);
  db = (await api(pos, '/api/open-orders')).json.data;
  ok('POS thêm món -> DB version 2, 3 ly', db[0].Version === 2 && qty({ x: db[0].Data }, 'x') === 3, db[0].Version);
  await wt.waitForTimeout(5500);
  ok('waiter tự nhận món mới của thu ngân', qty(await localOrders(wt), '2') === 3, qty(await localOrders(wt), '2'));

  // 3. Xung đột: cả hai sửa cùng một món ở bàn 2 trước khi kịp đồng bộ -> trộn
  for (const pg of [pos, wt]) await pg.evaluate(() => { window.__toasts = []; const t = showToast; window.showToast = (m, y) => { window.__toasts.push(m); return t(m, y); }; });
  await Promise.all([
    wt.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders')); o['2'].cart[0].quantity = 5; localStorage.setItem('pos_table_orders', JSON.stringify(o)); }),
    pos.evaluate(() => { tableOrders['2'].cart[0].quantity = 7; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); })
  ]);
  await wt.waitForTimeout(3000); await pos.waitForTimeout(3000);
  const dbq = (await api(pos, '/api/open-orders')).json.data.find(d => d.TableKey === '2').Data.cart[0].quantity;
  const wq = (await localOrders(wt))['2'].cart[0].quantity, pq = (await localOrders(pos))['2'].cart[0].quantity;
  ok('xung đột: hai thay đổi được TRỘN (2 + 3 + 5 = 10), hai máy và DB giống nhau', wq === 10 && pq === 10 && dbq === 10, [wq, pq, dbq].join('/'));
  const tp = await pos.evaluate(() => window.__toasts.filter(m => /đã gộp/.test(m)).length), tw = await wt.evaluate(() => window.__toasts.filter(m => /đã gộp/.test(m)).length);
  ok('đúng một máy (bên đến sau) nhận thông báo "đã gộp thay đổi"', tp + tw === 1, 'pos=' + tp + ' waiter=' + tw);

  // 4. Thanh toán ở POS -> bàn biến mất ở waiter
  await pos.evaluate(() => { selectTable('2'); selectPayTab('cash'); executeCheckoutAndPrint(); });
  await pos.waitForTimeout(2000);
  ok('thanh toán xong: DB không còn đơn mở bàn 2', !(await api(pos, '/api/open-orders')).json.data.some(d => d.TableKey === '2'));
  await wt.waitForTimeout(5500);
  ok('waiter tự thấy bàn 2 đã trống', !(await localOrders(wt))['2'], Object.keys(await localOrders(wt)).join(','));

  // 5. Mất mạng: waiter mở bàn 4 khi offline -> có mạng lại thì lên DB
  await wt.context().setOffline(true);
  await wt.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders') || '{}'); o['4'] = { cart: [{ id: 2, name: 'Trà Sen Vàng Hạt Dẻ', unitPrice: 45000, quantity: 1, note: 'Size M', itemTotal: 45000 }], orderMode: 'dine-in' }; localStorage.setItem('pos_table_orders', JSON.stringify(o)); });
  await wt.waitForTimeout(2500);
  ok('offline: đơn bàn 4 mới chỉ ở máy, chưa lên DB', !(await api(pos, '/api/open-orders')).json.data.some(d => d.TableKey === '4'));
  await wt.context().setOffline(false); await wt.waitForTimeout(6000);
  ok('có mạng lại: đơn bàn 4 tự lên DB, POS nhận được', (await api(pos, '/api/open-orders')).json.data.some(d => d.TableKey === '4'));
  await pos.waitForTimeout(5000);
  ok('POS thấy bàn 4', !!(await localOrders(pos))['4']);

  // 6. Thanh toán ở POS khi waiter vừa thêm món (DELETE xung đột) -> giữ lại đơn mới
  await wt.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders')); o['4'].cart.push({ id: 3, name: 'Cà Phê Sữa Đá Sài Gòn', unitPrice: 29000, quantity: 1, note: 'x', itemTotal: 29000 }); localStorage.setItem('pos_table_orders', JSON.stringify(o)); });
  await wt.waitForTimeout(1200);   // waiter đã đẩy (version 2) nhưng POS chưa kéo
  await pos.evaluate(() => { tableOrders = JSON.parse(localStorage.getItem('pos_table_orders')); delete tableOrders['4']; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); });
  await pos.waitForTimeout(3000);
  const d4 = (await api(pos, '/api/open-orders')).json.data.find(d => d.TableKey === '4');
  ok('POS thanh toán bàn 4 nhưng waiter vừa thêm món -> DB chỉ giữ món MỚI (không hồi sinh món đã thanh toán)', d4 && d4.Data.cart.length === 1 && d4.Data.cart[0].id === 3, d4 && JSON.stringify(d4.Data.cart.map(l => l.id)));
  const l4 = (await localOrders(pos))['4'];
  ok('POS cũng chỉ còn món mới', l4 && l4.cart.length === 1 && l4.cart[0].id === 3, l4 && JSON.stringify(l4.cart.map(l => l.id)));
  // 6b. Bàn bị thanh toán ở máy khác trong lúc waiter thêm món -> waiter giữ lại phần món mới thành đơn mới
  await pos.evaluate(() => { tableOrders = JSON.parse(localStorage.getItem('pos_table_orders')); delete tableOrders['4']; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); });
  await pos.waitForTimeout(2500);
  await wt.waitForTimeout(500);
  ok('(chuẩn bị) bàn 4 đã trống trên DB', !(await api(pos, '/api/open-orders')).json.data.some(d => d.TableKey === '4'));
  await wt.context().setOffline(true);
  await wt.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders') || '{}'); o['4'] = o['4'] || { cart: [], orderMode: 'dine-in' }; o['4'].cart.push({ id: 2, name: 'Trà Sen Vàng Hạt Dẻ', unitPrice: 45000, quantity: 1, note: 'Size M', itemTotal: 45000 }); localStorage.setItem('pos_table_orders', JSON.stringify(o)); });
  await wt.waitForTimeout(500); await wt.context().setOffline(false); await wt.waitForTimeout(6000);
  const d4b = (await api(pos, '/api/open-orders')).json.data.find(d => d.TableKey === '4');
  ok('waiter thêm món vào bàn đã bị xóa ở máy khác -> tạo đơn mới chỉ gồm món mới', d4b && d4b.Data.cart.length >= 1 && d4b.Data.cart.some(l => l.id === 2), d4b && JSON.stringify(d4b.Data.cart.map(l => l.id)));

  // 7. Đăng nhập lại (trình duyệt mới) -> nhận đủ đơn đang mở từ DB
  const { p: pos2, errs: p2Errs } = await login(br, 'cashier', 'Cashier@1234!', /pos\.html/);
  await pos2.waitForTimeout(2500);
  ok('thiết bị mới đăng nhập: nhận đơn đang mở từ DB', !!(await localOrders(pos2))['4'] && !(await localOrders(pos2))['2']);
  ok('không lỗi JS', wErrs.length + pErrs.length + p2Errs.length === 0, wErrs.concat(pErrs, p2Errs).join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
