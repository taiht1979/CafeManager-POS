// Harness: phục vụ frontend + API cùng origin (giống Vercel)
process.env.NODE_ENV='development'; process.env.JWT_SECRET='ui-test';
const express=require('express');
const api=require("../../api/index.js");
const app=express(); app.use(api);
app.use(express.static(require('path').join(__dirname, '../../frontend')));
app.listen(process.env.E2E_PORT || 3999,()=>console.log('ready'));
