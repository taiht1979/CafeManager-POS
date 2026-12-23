// E2E 7: đơn mở theo bàn đồng bộ waiter <-> POS (2 thiết bị) qua DB. Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = 'http://localhost:3999'; let pass = 0, fail = 0;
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

  // 3. Xung đột: cả hai sửa bàn 2 trước khi kịp đồng bộ -> máy chủ thắng, bên chậm nhận thông báo
  for (const pg of [pos, wt]) await pg.evaluate(() => { window.__toasts = []; const t = showToast; window.showToast = (m, y) => { window.__toasts.push(m); return t(m, y); }; });
  await Promise.all([
    wt.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders')); o['2'].cart[0].quantity = 5; localStorage.setItem('pos_table_orders', JSON.stringify(o)); }),
    pos.evaluate(() => { tableOrders['2'].cart[0].quantity = 7; localStorage.setItem('pos_table_orders', JSON.stringify(tableOrders)); })
  ]);
  await wt.waitForTimeout(3000); await pos.waitForTimeout(3000);
  const dbq = (await api(pos, '/api/open-orders')).json.data.find(d => d.TableKey === '2').Data.cart[0].quantity;
  const wq = (await localOrders(wt))['2'].cart[0].quantity, pq = (await localOrders(pos))['2'].cart[0].quantity;
  ok('xung đột: hai máy hội tụ về cùng một bản với DB, không mất đồng bộ', wq === dbq && pq === dbq && (dbq === 5 || dbq === 7), [wq, pq, dbq].join('/'));
  const tp = await pos.evaluate(() => window.__toasts.filter(m => /thiết bị khác/.test(m)).length), tw = await wt.evaluate(() => window.__toasts.filter(m => /thiết bị khác/.test(m)).length);
  ok('đúng một máy (bên thua) nhận thông báo "thiết bị khác cập nhật"', tp + tw === 1, 'pos=' + tp + ' waiter=' + tw);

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
  ok('POS xóa bàn 4 nhưng waiter vừa thêm món -> DB vẫn giữ bàn 4 (2 món)', (await api(pos, '/api/open-orders')).json.data.find(d => d.TableKey === '4')?.Data.cart.length === 2);
  ok('POS lấy lại bàn 4 kèm món mới', ((await localOrders(pos))['4'] || { cart: [] }).cart.length === 2);

  // 7. Đăng nhập lại (trình duyệt mới) -> nhận đủ đơn đang mở từ DB
  const { p: pos2, errs: p2Errs } = await login(br, 'cashier', 'Cashier@1234!', /pos\.html/);
  await pos2.waitForTimeout(2500);
  ok('thiết bị mới đăng nhập: nhận đơn đang mở từ DB', !!(await localOrders(pos2))['4'] && !(await localOrders(pos2))['2']);
  ok('không lỗi JS', wErrs.length + pErrs.length + p2Errs.length === 0, wErrs.concat(pErrs, p2Errs).join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
