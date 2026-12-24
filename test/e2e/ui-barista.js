// E2E 5: đơn waiter -> màn hình barista qua DB (nhiều thiết bị, mất mạng, trạng thái, lưu trữ). Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = (process.env.E2E_BASE || 'http://localhost:3999'); let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + String(x).slice(0, 160) : '')); };
async function login(br, user, pwd, urlRe) {
  const c = await br.newContext(); const p = await c.newPage(); p.on('dialog', d => d.accept());
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/login.html'); await p.click('#tab-btn-account');
  await p.fill('#acc-username', user); await p.fill('#acc-password', pwd);
  await Promise.all([p.waitForURL(urlRe, { timeout: 8000 }).catch(() => {}), p.click('#btn-submit-account')]);
  await p.waitForTimeout(1200); return { p, errs };
}
const tickets = (p) => p.evaluate(async () => (await (await fetch('/api/barista/tickets', { headers: { Authorization: 'Bearer ' + localStorage.getItem('cafemanager_auth_token') } })).json()).data);
const sendOrder = (p, tableId, tableName, name) => p.evaluate(([tid, tn, nm]) => {
  cart = [{ cartKey: 1, name: nm, unitPrice: 35000, quantity: 2, size: 'M', note: 'Size M • Đá 50%' }];
  currentTableId = tid; currentTableName = tn; submitOrderToBarista();
  return JSON.parse(localStorage.getItem('barista_orders')).slice(-1)[0].id;
}, [tableId, tableName, name]);
const colCounts = (p) => p.evaluate(() => ['pending', 'brewing', 'ready'].map(k => document.getElementById('count-' + k).textContent.trim()).join('/'));
(async () => {
  const br = await chromium.launch();
  const { p: w, errs: wErrs } = await login(br, 'waiter', 'Waiter@2345!', /waiter-order/);
  const { p: k1, errs: k1Errs } = await login(br, 'barista', 'Barista@3456!', /barista\.html/);
  const { p: k2 } = await login(br, 'barista', 'Barista@3456!', /barista\.html/);
  ok('barista mới đăng nhập không bị nạp đơn mẫu', await colCounts(k1) === '0/0/0', await colCounts(k1));

  // 1. Waiter bắn đơn -> DB -> 2 máy barista nhận (khác thiết bị, không dùng BroadcastChannel)
  const t1 = await sendOrder(w, '3', 'Bàn 03', 'Cà Phê Muối');
  await w.waitForTimeout(1500);
  let list = await tickets(w); const row = list.find(t => t.TicketCode === t1);
  ok('đơn waiter có trong DB, đúng bàn/món/trạng thái', row && row.TableName === 'Bàn 03' && row.Status === 'pending' && row.Items[0].quantity === 2, row && JSON.stringify([row.TableName, row.Status]));
  await k1.waitForTimeout(6000);
  ok('barista máy 1 thấy đơn mới (qua polling)', await colCounts(k1) === '1/0/0', await colCounts(k1));
  ok('barista máy 2 thấy đơn mới', await colCounts(k2) === '1/0/0', await colCounts(k2));
  ok('thẻ phiếu hiển thị tên món', (await k1.textContent('#list-pending')).includes('Cà Phê Muối'));

  // 2. Barista máy 1 nhận pha -> DB -> máy 2 cập nhật
  await k1.evaluate(c => updateTicketStatus(c, 'brewing'), t1); await k1.waitForTimeout(1200);
  list = await tickets(k1);
  ok('đổi sang đang pha ghi vào DB', list.find(t => t.TicketCode === t1).Status === 'brewing');
  await k2.waitForTimeout(6000);
  ok('máy barista 2 tự cập nhật sang cột đang pha', await colCounts(k2) === '0/1/0', await colCounts(k2));

  // 3. Mất mạng khi đổi trạng thái -> không bị poll ghi đè, gửi lại khi có mạng
  await k1.route('**/api/barista/tickets/**', r => r.abort());
  await k1.evaluate(c => updateTicketStatus(c, 'ready'), t1); await k1.waitForTimeout(6500);
  ok('mất mạng: giao diện giữ trạng thái xong (không bị poll kéo lùi)', await colCounts(k1) === '0/0/1', await colCounts(k1));
  ok('mất mạng: DB chưa đổi', (await tickets(w)).find(t => t.TicketCode === t1).Status === 'brewing');
  await k1.unroute('**/api/barista/tickets/**'); await k1.waitForTimeout(6500);
  ok('có mạng lại: trạng thái xong được đẩy lên DB', (await tickets(w)).find(t => t.TicketCode === t1).Status === 'ready');

  // 4. Waiter mất mạng -> hàng đợi -> gửi lại
  await w.route('**/api/barista/tickets', r => r.request().method() === 'POST' ? r.abort() : r.continue());
  const t2 = await sendOrder(w, '5', 'Bàn 05', 'Trà Đào'); await w.waitForTimeout(1200);
  ok('waiter mất mạng: phiếu nằm trong hàng đợi, chưa lên DB', (await w.evaluate(() => JSON.parse(localStorage.getItem('barista_tickets_unsynced')))).includes(t2) && !(await tickets(k1)).some(t => t.TicketCode === t2));
  await w.unroute('**/api/barista/tickets');
  await w.evaluate(() => Promise.all([flushUnsyncedTickets(), flushUnsyncedTickets()])); await w.waitForTimeout(1200);
  list = await tickets(w);
  ok('có mạng lại: phiếu lên DB đúng 1 bản', list.filter(t => t.TicketCode === t2).length === 1);
  ok('hàng đợi waiter rỗng', await w.evaluate(() => JSON.parse(localStorage.getItem('barista_tickets_unsynced')).length === 0));
  await k2.waitForTimeout(6000);
  ok('barista máy 2 thấy đơn thứ hai', await colCounts(k2) === '1/0/1', await colCounts(k2));

  // 5. Lưu trữ ở máy 1 -> biến mất ở máy 2 và khỏi danh sách DB đang hoạt động
  await k1.evaluate(c => archiveTicket(c), t1); await k1.waitForTimeout(1500);
  ok('lưu trữ: không còn trong danh sách hoạt động của DB', !(await tickets(w)).some(t => t.TicketCode === t1));
  await k2.waitForTimeout(6000);
  ok('máy barista 2 cũng ẩn phiếu đã lưu trữ', await colCounts(k2) === '1/0/0', await colCounts(k2));

  // 6. Vai trò: waiter không đổi được trạng thái
  const wDenied = await w.evaluate(async c => (await fetch('/api/barista/tickets/' + c, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('cafemanager_auth_token') }, body: JSON.stringify({ status: 'ready' }) })).status, t2);
  ok('waiter bị 403 khi đổi trạng thái phiếu', wDenied === 403, wDenied);
  ok('không lỗi JS ở waiter/barista', wErrs.length === 0 && k1Errs.length === 0, wErrs.concat(k1Errs).join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
