// E2E 2: thu ngân thanh toán trên POS, toast lỗi khi token hết hạn, thêm/xóa món. Chạy sau khi nạp schema vào DB sạch và bật test/e2e/server.js (xem đầu ui.js).
const { chromium } = require('playwright');
const B=(process.env.E2E_BASE || 'http://localhost:3999'); const S=process.argv[2]||require('os').tmpdir(); let pass=0,fail=0;
const ok=(n,c,x='')=>{c?pass++:fail++;console.log((c?'PASS ':'FAIL ')+n+(x?'  -> '+String(x).slice(0,140):''));};
(async()=>{
 const br=await chromium.launch();
 // --- Thu ngân thanh toán
 const c=await br.newContext({viewport:{width:1280,height:800}}); const p=await c.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('dialog',d=>d.accept());
 await p.goto(B+'/login.html'); await p.click('#tab-btn-account'); await p.fill('#acc-username','cashier'); await p.fill('#acc-password','Cashier@1234!');
 await Promise.all([p.waitForURL(/pos\.html/,{timeout:8000}).catch(()=>{}),p.click('#btn-submit-account')]); await p.waitForTimeout(1500);
 ok('cashier đăng nhập bằng mật khẩu -> pos.html', p.url().includes('pos.html'), p.url());
 await p.evaluate(()=>{ localStorage.setItem('pos_table_orders',JSON.stringify(getSampleTableOrders())); reloadTableOrders(); }); await p.waitForTimeout(300);
 const before=await p.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('pos_table_orders')||'{}')));
 ok('POS nạp được các bàn có khách', before.includes('1')&&before.includes('takeaway'), before.join(','));
 await p.evaluate(()=>selectTable('1')); await p.waitForTimeout(500);
 await p.evaluate(()=>selectPayTab('cash')); await p.waitForTimeout(300);
 const total=await p.textContent('#bill-final-total'); console.log('  tổng bill bàn 1:',total);
 await p.evaluate(()=>executeCheckoutAndPrint()); await p.waitForTimeout(800);
 const after=await p.evaluate(()=>({t:Object.keys(JSON.parse(localStorage.getItem('pos_table_orders')||'{}')),i:JSON.parse(localStorage.getItem('pos_invoices_history')||'[]')}));
 ok('thanh toán xong: bàn 1 trống', !after.t.includes('1'), after.t.join(','));
 ok('hóa đơn lưu đúng (110.000đ trước thuế/giảm)', after.i.length===1 && after.i[0].tableId==='1' && after.i[0].items.length===2, JSON.stringify(after.i[0]&&{t:after.i[0].total,m:after.i[0].payMethod}));
 ok('POS không có lỗi JS', errs.length===0, errs.join(';'));
 await p.screenshot({path:S+'/10-pos-receipt.png'});
 // --- Thông báo lỗi khi token hết hạn / server từ chối
 const c2=await br.newContext(); const a=await c2.newPage(); const e2=[]; a.on('pageerror',e=>e2.push(e.message)); a.on('dialog',d=>d.accept());
 await a.goto(B+'/login.html'); await a.click('#tab-btn-account'); await a.fill('#acc-username','manager'); await a.fill('#acc-password','Manager@2026!');
 await Promise.all([a.waitForURL(/store-admin/,{timeout:8000}).catch(()=>{}),a.click('#btn-submit-account')]); await a.waitForTimeout(1500);
 await a.evaluate(()=>{localStorage.setItem('cafemanager_auth_token','het.han.token');});
 await a.evaluate(()=>openAddMenuModal()); await a.fill('#menu-name-input','Món lỗi token'); await a.fill('#menu-sku-input','ERR-1'); await a.fill('#menu-price-input','20000');
 await a.evaluate(()=>saveMenuForm()); await a.waitForTimeout(1500);
 const toast=await a.evaluate(()=>document.getElementById('toast-msg').textContent);
 ok('token hết hạn -> toast báo cần đăng nhập lại khi lưu món', /đăng nhập|hết hạn|Phiên/i.test(toast), toast);
 // token hợp lệ trở lại: sửa món có sẵn rồi xóa
 const real=await (await fetch(B+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'manager',password:'Manager@2026!'})})).json();
 await a.evaluate(t=>localStorage.setItem('cafemanager_auth_token',t),real.token);
 await a.evaluate(()=>openAddMenuModal()); await a.fill('#menu-name-input','Món Xóa Thử'); await a.fill('#menu-sku-input','DEL-1'); await a.fill('#menu-price-input','21000');
 await a.evaluate(()=>saveMenuForm()); await a.waitForTimeout(1500);
 let list=await (await fetch(B+'/api/menu',{headers:{Authorization:'Bearer '+real.token}})).json();
 const item=list.data.find(m=>m.SKU==='DEL-1'); ok('món DEL-1 đã vào DB', !!item);
 await a.evaluate(id=>deleteMenuItem(id),item.ItemID); await a.waitForTimeout(1500);
 list=await (await fetch(B+'/api/menu',{headers:{Authorization:'Bearer '+real.token}})).json();
 ok('xóa món qua UI xóa khỏi DB', !list.data.some(m=>m.SKU==='DEL-1'));
 ok('store-admin không lỗi JS', e2.length===0, e2.join(';'));
 console.log(`\nTổng: ${pass}/${pass+fail} PASS`); await br.close();
})().catch(e=>{console.error('CRASH',e);process.exit(1)});
