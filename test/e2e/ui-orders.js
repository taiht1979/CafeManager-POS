// E2E 4: hóa đơn POS ghi vào DB (kể cả khi mất mạng rồi gửi lại), máy quản lý kéo về, hủy hóa đơn đồng bộ. Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = (process.env.E2E_BASE || 'http://localhost:3999'); let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + String(x).slice(0, 160) : '')); };
async function login(br, user, pwd, urlRe) {
  const c = await br.newContext(); const p = await c.newPage(); p.on('dialog', d => d.accept());
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/login.html'); await p.click('#tab-btn-account');
  await p.fill('#acc-username', user); await p.fill('#acc-password', pwd);
  await Promise.all([p.waitForURL(urlRe, { timeout: 8000 }).catch(() => {}), p.click('#btn-submit-account')]);
  await p.waitForTimeout(1500); return { p, errs, c };
}
const dbOrders = (p) => p.evaluate(async () => (await (await fetch('/api/orders?details=1&limit=200', { headers: { Authorization: 'Bearer ' + localStorage.getItem('cafemanager_auth_token') } })).json()).data);
(async () => {
  const br = await chromium.launch();
  const { p: pos, errs: posErrs, c: posCtx } = await login(br, 'cashier', 'Cashier@1234!', /pos\.html/);
  // POS không tự nạp đơn mẫu khi đăng nhập thật: bơm đơn mẫu cho 4 bàn để test thanh toán
  await pos.evaluate(() => { localStorage.setItem('pos_table_orders', JSON.stringify(getSampleTableOrders())); reloadTableOrders(); });
  await pos.waitForTimeout(300);
  // 1. Thanh toán online
  await pos.evaluate(() => { selectTable('1'); selectPayTab('cash'); executeCheckoutAndPrint(); });
  await pos.waitForTimeout(2000);
  const code1 = await pos.evaluate(() => JSON.parse(localStorage.getItem('pos_invoices_history'))[0].code);
  let orders = await dbOrders(pos); let o1 = orders.find(o => o.OrderCode === code1);
  ok('thanh toán bàn 1 -> hóa đơn có trong DB', !!o1, code1);
  ok('đúng tổng tiền, hình thức, trạng thái', o1 && Number(o1.TotalAmount) === 118800 && o1.PaymentMethod === 'Cash' && o1.OrderStatus === 'Completed' && o1.PaymentStatus === 'Paid', o1 && JSON.stringify([o1.TotalAmount, o1.PaymentMethod, o1.OrderStatus]));
  ok('đủ 2 món chi tiết kèm tên', o1 && o1.Items.length === 2 && o1.Items[0].ItemNameSnapshot.includes('Cà Phê'), o1 && o1.Items.map(i => i.ItemNameSnapshot).join(','));
  ok('hàng đợi đồng bộ rỗng, hóa đơn đánh dấu synced', await pos.evaluate(c => JSON.parse(localStorage.getItem('pos_invoices_unsynced') || '[]').length === 0 && JSON.parse(localStorage.getItem('pos_invoices_history')).find(i => i.code === c).synced === true, code1));

  // 2. Mất mạng -> xếp hàng -> gửi lại
  await pos.route('**/api/orders', r => r.request().method() === 'POST' ? r.abort() : r.continue());
  await pos.evaluate(() => { selectTable('3'); selectPayTab('cash'); executeCheckoutAndPrint(); });
  await pos.waitForTimeout(1500);
  const code2 = await pos.evaluate(() => JSON.parse(localStorage.getItem('pos_invoices_history'))[0].code);
  ok('mất mạng: hóa đơn nằm trong hàng đợi, chưa có trên DB', (await pos.evaluate(() => JSON.parse(localStorage.getItem('pos_invoices_unsynced')))).includes(code2) && !(await dbOrders(pos)).some(o => o.OrderCode === code2));
  await pos.unroute('**/api/orders');
  await pos.evaluate(() => Promise.all([flushUnsyncedInvoices(), flushUnsyncedInvoices()])); await pos.waitForTimeout(1500);
  orders = await dbOrders(pos);
  ok('có mạng lại: hóa đơn được gửi, không trùng', orders.filter(o => o.OrderCode === code2).length === 1);
  ok('hàng đợi đã rỗng', await pos.evaluate(() => JSON.parse(localStorage.getItem('pos_invoices_unsynced')).length === 0));
  const o2 = orders.find(o => o.OrderCode === code2);
  ok('bàn 3 giảm giá hội viên: tổng khớp hóa đơn cục bộ', o2 && Number(o2.TotalAmount) === await pos.evaluate(c => JSON.parse(localStorage.getItem('pos_invoices_history')).find(i => i.code === c).totalAmount, code2), o2 && o2.TotalAmount);
  ok('đối chiếu giá: bàn 1 khớp thực đơn -> Verified', o1.PriceCheck === 'Verified', o1.PriceCheck + ' ' + (o1.PriceCheckNote || ''));
  ok('đối chiếu giá: bàn 3 có món ngoài thực đơn DB -> Unverified (không báo lỗi)', o2.PriceCheck === 'Unverified', o2.PriceCheck);
  // Sửa giá món ngay trên máy POS (giả lập gian lận) rồi thanh toán bàn 6
  await pos.evaluate(() => { const o = JSON.parse(localStorage.getItem('pos_table_orders')); o['6'].cart[0].unitPrice = 20000; localStorage.setItem('pos_table_orders', JSON.stringify(o)); tableOrders = o; selectTable('6'); selectPayTab('cash'); executeCheckoutAndPrint(); });
  await pos.waitForTimeout(2000);
  const code3 = await pos.evaluate(() => JSON.parse(localStorage.getItem('pos_invoices_history'))[0].code);
  const o3 = (await dbOrders(pos)).find(o => o.OrderCode === code3);
  ok('giá bị sửa trên POS -> server gắn Mismatch kèm ghi chú, vẫn lưu số tiền thực thu', o3 && o3.PriceCheck === 'Mismatch' && /35\.000/.test(o3.PriceCheckNote) && Number(o3.Items[0].UnitPrice) === 20000 && Number(o3.Items[0].ExpectedUnitPrice) === 35000, o3 && o3.PriceCheckNote);
  ok('POS nhận cờ lệch giá & hiện cảnh báo', await pos.evaluate(c => JSON.parse(localStorage.getItem('pos_invoices_history')).find(i => i.code === c).priceCheck === 'Mismatch', code3) && /lệch/.test(await pos.evaluate(() => document.getElementById('toast-msg') ? document.getElementById('toast-msg').textContent : '')));
  ok('POS không lỗi JS', posErrs.length === 0, posErrs.join(';'));

  // 3. Máy quản lý (trình duyệt trắng) kéo từ DB
  const { p: adm, errs: admErrs } = await login(br, 'manager', 'Manager@2026!', /store-admin/);
  await adm.evaluate(() => fetchLatestFromNeon()); await adm.waitForTimeout(3000);
  const hist = await adm.evaluate(() => JSON.parse(localStorage.getItem('pos_invoices_history') || '[]'));
  const h1 = hist.find(i => i.code === code1);
  ok('máy quản lý thấy các hóa đơn từ máy POS', !!h1 && hist.some(i => i.code === code2) && hist.some(i => i.code === code3), hist.map(i => i.code).join(','));
  ok('hóa đơn kéo về đủ món, tổng, hình thức', h1 && h1.items.length === 2 && h1.totalAmount === 118800 && h1.payMethod === 'Tiền mặt', h1 && JSON.stringify([h1.total, h1.tableName]));

  const badge = await adm.evaluate(c => { refreshInvoicesList(); const row = [...document.querySelectorAll('#store-invoices-body tr')].find(r => r.textContent.includes(c)); return row ? row.textContent.includes('LỆCH GIÁ') : null; }, code3);
  ok('trang quản lý hiện nhãn "LỆCH GIÁ" ở hóa đơn bị sửa giá', badge === true, badge);
  const okBadge = await adm.evaluate(c => { const row = [...document.querySelectorAll('#store-invoices-body tr')].find(r => r.textContent.includes(c)); return row ? row.textContent.includes('LỆCH GIÁ') : null; }, code1);
  ok('hóa đơn đúng giá không có nhãn', okBadge === false, okBadge);

  // 4. Hủy hóa đơn trên máy quản lý -> DB
  await adm.evaluate(c => { activeInvoiceCode = c; document.getElementById('modal-inv-reason').value = 'Khách đổi ý'; confirmVoidInvoiceAdmin(); }, code1);
  await adm.waitForTimeout(1500);
  orders = await dbOrders(adm); const v = orders.find(o => o.OrderCode === code1);
  ok('hủy hóa đơn trong trang quản lý -> DB Cancelled kèm lý do & người hủy', v && v.OrderStatus === 'Cancelled' && v.CancelReason === 'Khách đổi ý' && /Lê Hữu/.test(v.CancelledBy || ''), v && JSON.stringify([v.OrderStatus, v.CancelReason, v.CancelledBy]));
  // máy POS kéo lại cũng thấy hủy: dùng trình duyệt quản lý thứ hai
  const { p: adm2 } = await login(br, 'manager', 'Manager@2026!', /store-admin/);
  await adm2.evaluate(() => fetchLatestFromNeon()); await adm2.waitForTimeout(3000);
  const h1b = await adm2.evaluate(c => JSON.parse(localStorage.getItem('pos_invoices_history')).find(i => i.code === c), code1);
  ok('máy quản lý khác thấy hóa đơn đã hủy', h1b && h1b.status === 'voided' && h1b.voidReason === 'Khách đổi ý', JSON.stringify(h1b && [h1b.status, h1b.voidReason]));
  ok('trang quản lý không lỗi JS', admErrs.length === 0, admErrs.join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
