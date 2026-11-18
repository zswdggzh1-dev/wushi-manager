'use strict';
// 网页版端到端流程验证：模拟前端登录后的完整请求链路
const BASE = process.env.BASE || 'http://localhost:8787';
let pass = 0, fail = 0;
const out = [];
function ok(n, c, d) { if (c) { pass++; out.push('  PASS  ' + n); } else { fail++; out.push('  FAIL  ' + n + (d ? ' -> ' + d : '')); } }
async function req(p, o = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (o.token) h.Authorization = 'Bearer ' + o.token;
  if (o.idem) h['Idempotency-Key'] = o.idem;
  const r = await fetch(BASE + p, { method: o.method || 'GET', headers: h, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, j: await r.json() };
}
(async () => {
  console.log('==== 网页版端到端流程 ====');
  // 页面可访问
  const page = await fetch(BASE + '/');
  const html = await page.text();
  ok('首页 HTML 可访问', page.status === 200 && html.includes('物事管家'));
  const js = await fetch(BASE + '/app.js');
  ok('前端脚本可访问', js.status === 200);
  const css = await fetch(BASE + '/style.css');
  ok('样式可访问', css.status === 200);

  // 登录（示例账号）
  let r = await req('/api/auth/demo', { method: 'POST' });
  ok('示例账号登录', r.j.ok);
  const token = r.j.data.token;

  // 概览加载
  r = await req('/api/summary', { token });
  ok('概览四项统计齐全', r.j.ok && ['items','today','pending','todos'].every(k => k in r.j.data));

  // 物品：列表 / 搜索 / 筛选
  r = await req('/api/items', { token });
  const before = r.j.data.length;
  ok('物品列表加载', before >= 5);
  r = await req('/api/items?q=示例：笔记本', { token });
  ok('物品搜索命中', r.j.data.length === 1 && r.j.data[0].name.includes('笔记本'));
  r = await req('/api/items?category=数码电器', { token });
  ok('物品分类筛选', r.j.data.length >= 1 && r.j.data.every(i => i.category === '数码电器'));

  // 图片上传
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r = await req('/api/upload', { method: 'POST', token, body: { data: tinyPng, ext: 'png' } });
  ok('图片上传成功', r.status === 201 && r.j.data.url.startsWith('/uploads/'));
  if (r.j.ok) {
    // 新安全机制：裸 URL 无权访问，需登录态或限时凭证。
    const naked = await fetch(BASE + r.j.data.url);
    ok('图片裸URL被拒绝(需鉴权)', naked.status === 401);
    const withAuth = await fetch(BASE + r.j.data.url, { headers: { Authorization: 'Bearer ' + token } });
    ok('登录态可访问本人图片', withAuth.status === 200);
    const t = await req('/api/image/ticket', { method: 'POST', token, body: { url: r.j.data.url } });
    ok('可签发图片限时凭证', t.j.ok && t.j.data.url.includes('sig='));
    const byTicket = await fetch(BASE + t.j.data.url);
    ok('凭证URL可访问图片', byTicket.status === 200);
  }

  // 新增物品（带图片）
  r = await req('/api/items', { method: 'POST', token, idem: 'webflow-item-' + Date.now(), body: {
    name: '网页流程测试物', category: '家居用品', quantity: 1, location: '测试位置', status: '在用', note: '网页端到端', images: []
  }});
  ok('网页新增物品', r.status === 201);
  const iid = r.j.data.id;

  // 编辑物品
  r = await req(`/api/items/${iid}`, { method: 'PUT', token, body: { name: '网页流程测试物-改', category: '家居用品', quantity: 2, location: '新位置', status: '闲置', note: '改', version: 1 }});
  ok('网页编辑物品', r.j.ok && r.j.data.name.includes('改'));

  // 批量整理
  r = await req('/api/items/batch', { method: 'POST', token, body: { action: 'set_category', entries: [{id:iid,version:2}], value: '文具图书' }});
  ok('网页批量整理', r.j.ok && r.j.data.affected === 1);

  // 删除物品
  r = await req(`/api/items/${iid}`, { method: 'DELETE', token, body:{version:3} });
  ok('网页删除物品', r.j.ok);

  // 任务视图与操作
  const today = new Intl.DateTimeFormat('en-CA', {timeZone: process.env.APP_TIMEZONE || 'Asia/Shanghai', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  r = await req('/api/todos', { method: 'POST', token, idem: 'webflow-todo-' + Date.now(), body: { title: '网页流程任务', due_date: today, priority: '高', category: '工作事务', note: '' }});
  ok('网页新增任务', r.status === 201);
  const tid = r.j.data.id;
  r = await req('/api/todos?view=today', { token });
  ok('今日视图', r.j.data.some(t => t.id === tid));
  r = await req(`/api/todos/${tid}/complete`, { method: 'POST', token, body:{version:1} });
  ok('完成任务', r.j.data.completed === 1);
  r = await req(`/api/todos/${tid}/restore`, { method: 'POST', token, body:{version:2} });
  ok('恢复任务', r.j.data.completed === 0);
  r = await req(`/api/todos/${tid}`, { method: 'DELETE', token, body:{version:3} });
  ok('删除任务', r.j.ok);

  console.log(out.join('\n'));
  console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 ====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
