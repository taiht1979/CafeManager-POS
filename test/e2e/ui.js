// E2E giao diện (Playwright). Cần: Postgres đã nạp backend/schema.sql, rồi:
//   DATABASE_URL=postgresql://... node test/e2e/server.js &   (phục vụ frontend + API cùng origin, cổng 3999)
//   node test/e2e/ui.js [thư_mục_ảnh]
// Lưu ý: ui.js tạo dữ liệu (món UI-TEST, nhân viên nvui) nên cần DB sạch mỗi lần chạy.
const { chromium } = require('playwright');
const S = process.argv[2] || require('os').tmpdir(); // thư mục lưu ảnh chụp màn hình
const B = (process.env.E2E_BASE || 'http://localhost:3999');
const results = [];
const ok = (name, cond, extra='') => { results.push([cond, name, extra]); console.log((cond?'PASS ':'FAIL ')+name+(extra?'  -> '+extra:'')); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const api = [];
  const errors = [];
  page.on('response', r => { const u = r.url(); if (u.includes('/api/')) api.push(`${r.request().method()} ${u.replace(B,'')} ${r.status()}`); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { console.log('  [dialog]', d.message().slice(0,100)); d.accept(); });

  // 1. Sai mật khẩu
  await page.goto(B + '/login.html');
  await page.click('#tab-btn-account');
  await page.fill('#acc-username', 'manager');
  await page.fill('#acc-password', 'saimk');
  await page.click('#btn-submit-account');
  await page.waitForTimeout(1500);
  const err1 = await page.textContent('#acc-error-msg');
  ok('login sai mật khẩu hiện lỗi & ở lại trang login', /không chính xác|Mật khẩu/i.test(err1) && page.url().includes('login'), err1.trim().slice(0,80));
  await page.screenshot({ path: S + '/01-login-sai.png' });

  // 2. Đúng mật khẩu -> store admin
  await page.fill('#acc-password', 'Manager@2026!');
  await Promise.all([page.waitForURL(/store-admin-dashboard/, { timeout: 8000 }).catch(()=>{}), page.click('#btn-submit-account')]);
  await page.waitForTimeout(1500);
  ok('login manager chuyển tới store-admin-dashboard', page.url().includes('store-admin-dashboard'), page.url());
  const token = await page.evaluate(() => localStorage.getItem('cafemanager_auth_token'));
  ok('token lưu là JWT 3 phần (không phải mock)', !!token && token.split('.').length === 3, (token||'').slice(0,20));
  await page.screenshot({ path: S + '/02-store-admin.png' });

  // 3. Đồng bộ từ Neon: các lời gọi /api có Authorization & trả 200
  await page.waitForTimeout(1500);
  const syncBtn = await page.$('#btn-pull-neon');
  if (syncBtn) { await syncBtn.scrollIntoViewIfNeeded().catch(()=>{}); await page.evaluate(() => document.getElementById('btn-pull-neon').click()); await page.waitForTimeout(2500); }
  console.log('  API calls:', api.filter(a=>!a.includes('/auth/')).join(' | '));
  ok('GET /api/staff,/menu,/tables trả 200 qua UI', ['/api/staff','/api/menu','/api/tables'].every(p => api.some(a => a.startsWith('GET '+p) && a.endsWith(' 200'))));
  ok('không có 401/403 khi dùng quản lý', !api.some(a => /\s(401|403)$/.test(a) && !a.includes('/auth/login')), api.filter(a=>/\s(401|403)$/.test(a)).join(','));

  // 4. Thêm món qua UI
  await page.evaluate(() => openAddMenuModal());
  await page.fill('#menu-name-input', 'Món UI Test');
  await page.fill('#menu-sku-input', 'UI-TEST');
  await page.fill('#menu-price-input', '55000');
  await page.screenshot({ path: S + '/03-menu-modal.png' });
  await page.evaluate(() => saveMenuForm());
  await page.waitForTimeout(1500);
  ok('POST /api/menu 200 khi thêm món', api.some(a => a === 'POST /api/menu 200'), api.filter(a=>a.includes('POST /api/menu')).join(','));

  // 5. Thêm nhân viên qua UI
  await page.evaluate(() => openAddStaffModal());
  await page.fill('#staff-name-input', 'Nhan Vien UI');
  await page.selectOption('#staff-role-input', 'Cashier');
  await page.fill('#staff-username-input', 'nvui');
  await page.fill('#staff-pin-input', '4321');
  await page.screenshot({ path: S + '/04-staff-modal.png' });
  await page.evaluate(() => saveStaffForm());
  await page.waitForTimeout(2000);
  ok('POST /api/staff 200 khi thêm nhân viên', api.some(a => a === 'POST /api/staff 200'), api.filter(a=>a.includes('POST /api/staff')).join(','));
  await page.screenshot({ path: S + '/05-staff-created.png' });

  // 5b. PIN trùng -> UI xử lý thế nào?
  await page.evaluate(() => { const m=document.querySelector('[id*=credential]'); });
  await page.evaluate(() => { try{closeCredentialsModal()}catch(e){} });
  await page.evaluate(() => openAddStaffModal());
  await page.fill('#staff-name-input', 'Trung Pin');
  await page.fill('#staff-username-input', 'trungpin');
  await page.fill('#staff-pin-input', '4321');
  await page.evaluate(() => saveStaffForm());
  await page.waitForTimeout(1500);
  ok('PIN trùng bị server từ chối 409', api.some(a => a === 'POST /api/staff 409'));
  const toastTxt = await page.evaluate(() => document.getElementById('toast-msg').textContent);
  ok('UI báo toast PIN trùng', /PIN/.test(toastTxt) && /khác|sử dụng/.test(toastTxt), toastTxt);
  const dupLocal = await page.evaluate(() => JSON.parse(localStorage.getItem('admin_store_staff')||'[]').some(s => s.username==='trungpin'));
  ok('nhân viên bị từ chối được hoàn tác khỏi danh sách', !dupLocal);

  // 6. Reload: dữ liệu lấy lại từ DB với token
  await page.reload(); await page.waitForTimeout(2500);
  await page.evaluate(() => { const b=document.getElementById('btn-pull-neon'); if(b) b.click(); });
  await page.waitForTimeout(2500);
  const dbCheck = await page.evaluate(async () => {
    const t = localStorage.getItem('cafemanager_auth_token');
    const h = { Authorization: 'Bearer ' + t };
    const m = await (await fetch('/api/menu', { headers: h })).json();
    const s = await (await fetch('/api/staff', { headers: h })).json();
    return { menu: m.data.some(x => x.ItemName === 'Món UI Test'), staff: s.data.some(x => x.Username === 'nvui'), leakPw: s.data.some(x => 'Password' in x) };
  });
  ok('món mới có trong Neon DB', dbCheck.menu);
  ok('nhân viên mới có trong Neon DB', dbCheck.staff);
  ok('API staff không lộ Password', !dbCheck.leakPw);

  // 7. Đăng nhập nhân viên mới bằng PIN & bằng mật khẩu(=PIN)
  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage();
  await p2.goto(B + '/login.html');
  for (const d of '4321') await p2.click(`button.numpad-btn:text-is("${d}")`);
  await p2.waitForTimeout(2500);
  ok('nhân viên mới đăng nhập bằng PIN 4321 -> pos.html', p2.url().includes('pos.html'), p2.url());
  await p2.screenshot({ path: S + '/06-pos-cashier.png' });
  const t2 = await p2.evaluate(() => localStorage.getItem('cafemanager_auth_token'));
  const cashierStaff = await p2.evaluate(async t => (await fetch('/api/staff', { headers: { Authorization: 'Bearer ' + t } })).status, t2);
  ok('thu ngân gọi /api/staff bị 403', cashierStaff === 403, String(cashierStaff));

  // 8. Thu ngân mở thẳng trang quản lý -> bị chặn
  await p2.goto(B + '/store-admin-dashboard.html'); await p2.waitForTimeout(2000);
  ok('thu ngân vào store-admin thấy hộp thoại KHÔNG CÓ QUYỀN', await p2.evaluate(() => document.body.innerText.includes('KHÔNG CÓ QUYỀN TRUY CẬP')));
  await p2.screenshot({ path: S + '/07-cashier-blocked.png' });

  // 9. Các màn khác tải không lỗi JS
  for (const [role, creds, pagePath] of [['waiter','2345','waiter-order.html'],['barista','3456','barista.html']]) {
    const c = await browser.newContext(); const p = await c.newPage(); const errs=[]; p.on('pageerror', e => errs.push(e.message));
    await p.goto(B + '/login.html');
    for (const d of creds) await p.click(`button.numpad-btn:text-is("${d}")`);
    await p.waitForTimeout(2500);
    ok(`PIN ${role} -> ${pagePath}`, p.url().includes(pagePath), p.url());
    ok(`${pagePath} không có lỗi JS`, errs.length === 0, errs.join(';').slice(0,150));
    await p.screenshot({ path: `${S}/08-${role}.png` });
    await c.close();
  }

  ok('store-admin không có lỗi JS', errors.length === 0, errors.join(';').slice(0,200));
  const fails = results.filter(r => !r[0]).length;
  console.log(`\nTổng: ${results.length - fails}/${results.length} PASS`);
  await browser.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
