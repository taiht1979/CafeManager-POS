// E2E 3: quản lý bàn đồng bộ với DB (thêm/sửa/xóa) và hiện ở trình duyệt khác. Cần DB sạch + test/e2e/server.js.
const { chromium } = require('playwright');
const B = (process.env.E2E_BASE || 'http://localhost:3999'); let pass = 0, fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  -> ' + String(x).slice(0, 140) : '')); };
async function loginManager(br) {
  const c = await br.newContext(); const p = await c.newPage(); p.on('dialog', d => d.accept());
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/login.html'); await p.click('#tab-btn-account');
  await p.fill('#acc-username', 'manager'); await p.fill('#acc-password', 'Manager@2026!');
  await Promise.all([p.waitForURL(/store-admin/, { timeout: 8000 }).catch(() => {}), p.click('#btn-submit-account')]);
  await p.waitForTimeout(1500); return { p, errs };
}
const dbTables = (p) => p.evaluate(async () => (await (await fetch('/api/tables', { headers: { Authorization: 'Bearer ' + localStorage.getItem('cafemanager_auth_token') } })).json()).data);
(async () => {
  const br = await chromium.launch();
  const { p: a, errs } = await loginManager(br);
  // Thêm bàn
  await a.evaluate(() => openAddTableModal());
  await a.fill('#table-name-input', 'Bàn E2E');
  await a.selectOption('#table-area-input', 'Sân Vườn Nhiệt Đới');
  await a.fill('#table-capacity-input', '6');
  await a.evaluate(() => saveTableForm()); await a.waitForTimeout(1500);
  let rows = await dbTables(a); let row = rows.find(t => t.TableName === 'Bàn E2E');
  ok('thêm bàn qua UI -> có trong DB', !!row && row.Capacity === 6 && row.AreaName === 'Sân Vườn Nhiệt Đới', JSON.stringify(row && [row.TableID, row.Status]));
  const localId = await a.evaluate(() => JSON.parse(localStorage.getItem('admin_store_tables')).find(t => t.name === 'Bàn E2E').id);
  ok('id cục bộ được thay bằng TableID của DB', row && localId === row.TableID, localId);
  // Sửa bàn -> bảo trì
  await a.evaluate(id => openEditTableModal(id), localId);
  await a.fill('#table-name-input', 'Bàn E2E sửa'); await a.selectOption('#table-status-input', 'maintenance');
  await a.evaluate(() => saveTableForm()); await a.waitForTimeout(1500);
  rows = await dbTables(a); row = rows.find(t => t.TableID === localId);
  ok('sửa bàn qua UI -> DB cập nhật tên & trạng thái Maintenance', row && row.TableName === 'Bàn E2E sửa' && row.Status === 'Maintenance', JSON.stringify(row && [row.TableName, row.Status]));
  ok('sửa đúng bàn: giữ khu vực/số chỗ đã chọn khi thêm (không dính bàn mẫu trùng ID)', row && row.AreaName === 'Sân Vườn Nhiệt Đới' && row.Capacity === 6, JSON.stringify(row && [row.AreaName, row.Capacity]));
  const seedVip = await a.evaluate(() => JSON.parse(localStorage.getItem('admin_store_tables')).find(t => t.name === 'Bàn VIP 01'));
  ok('bàn mẫu "Bàn VIP 01" không bị ghi đè', seedVip && seedVip.capacity === 8 && seedVip.area === 'Phòng Lạnh VIP', JSON.stringify(seedVip));
  ok('không sinh bản ghi trùng khi sửa', rows.filter(t => t.TableName.startsWith('Bàn E2E')).length === 1);
  // Trình duyệt khác (localStorage trống) kéo từ DB
  const { p: b } = await loginManager(br);
  await b.evaluate(() => { const x = document.getElementById('btn-pull-neon'); if (x) x.click(); }); await b.waitForTimeout(2500);
  const remote = await b.evaluate(() => JSON.parse(localStorage.getItem('admin_store_tables')).find(t => t.name === 'Bàn E2E sửa'));
  ok('máy khác đồng bộ về thấy bàn, trạng thái bảo trì', remote && remote.status === 'maintenance', JSON.stringify(remote));
  // Xóa
  await a.evaluate(id => deleteTable(id), localId); await a.waitForTimeout(1500);
  rows = await dbTables(a);
  ok('xóa bàn qua UI -> mất khỏi DB', !rows.some(t => t.TableID === localId));
  ok('không lỗi JS', errs.length === 0, errs.join(';'));
  console.log(`\nTổng: ${pass}/${pass + fail} PASS`); await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
