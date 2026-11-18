'use strict';
// 核心 API 测试记录脚本：node server/test-api.js（需后台已启动）
const BASE = process.env.BASE || 'http://localhost:8787';
let pass = 0, fail = 0;
const results = [];
function ok(name, cond, detail) {
  if (cond) { pass++; results.push(`  PASS  ${name}`); }
  else { fail++; results.push(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); }
}
async function call(path, { method = 'GET', token, body, idem } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (idem) headers['Idempotency-Key'] = idem;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data; try { data = await r.json(); } catch (_) { data = {}; }
  return { status: r.status, data, replay: r.headers.get('x-idempotent-replay') };
}

(async () => {
  console.log('==== 物事管家 API 核心测试 ====\n');

  // 1. 元数据
  let r = await call('/api/meta');
  ok('元数据公开可读', r.status === 200 && r.data.data.item_categories.length >= 5);
  const meta = r.data.data;

  // 2. 注册两个用户
  const uA = 'test_a_' + Date.now();
  const uB = 'test_b_' + Date.now();
  r = await call('/api/auth/register', { method: 'POST', body: { username: uA, password: 'pass1234' } });
  ok('用户A注册', r.status === 201 && r.data.data.token, JSON.stringify(r.data));
  const tokenA = r.data.data.token;
  r = await call('/api/auth/register', { method: 'POST', body: { username: uB, password: 'pass1234' } });
  ok('用户B注册', r.status === 201 && r.data.data.token);
  const tokenB = r.data.data.token;

  // 3. 错误密码
  r = await call('/api/auth/login', { method: 'POST', body: { username: uA, password: 'wrong' } });
  ok('错误密码被拒', r.status === 401);

  // 4. 未登录访问被拒
  r = await call('/api/items');
  ok('未登录读物品被拒', r.status === 401);

  // 5. 示例账号与示例数据
  r = await call('/api/auth/demo', { method: 'POST' });
  ok('示例账号登录', r.status === 200 && r.data.data.user.demo === true);
  const demoToken = r.data.data.token;
  r = await call('/api/items', { token: demoToken });
  ok('示例物品数据可读且非空', r.status === 200 && r.data.data.length >= 5, `len=${r.data.data.length}`);
  ok('示例数据带说明文案', r.data.data.every(i => i.note.includes('示例')));

  // 6. 物品 CRUD
  r = await call('/api/items', { method: 'POST', token: tokenA, body: {
    name: '测试物品', category: '数码电器', quantity: 2, location: '书房', status: '在用', note: '测试'
  }, idem: 'item-create-test-1' });
  ok('新增物品', r.status === 201 && r.data.data.id, JSON.stringify(r.data));
  const itemId = r.data.data.id;
  const itemVersion = r.data.data.version;

  // 7. 幂等重放
  r = await call('/api/items', { method: 'POST', token: tokenA, body: {
    name: '测试物品', category: '数码电器', quantity: 2, location: '书房', status: '在用', note: '测试'
  }, idem: 'item-create-test-1' });
  ok('重复提交返回同一结果(幂等)', [200, 201].includes(r.status) && r.replay === '1' && r.data.data.id === itemId, `status=${r.status} replay=${r.replay}`);

  r = await call('/api/items', { token: tokenA });
  ok('幂等未产生重复数据', r.data.data.filter(i => i.name === '测试物品').length === 1);

  // 8. 更新物品
  r = await call(`/api/items/${itemId}`, { method: 'PUT', token: tokenA, body: {
    name: '测试物品-改', category: '家居用品', quantity: 3, location: '客厅', status: '闲置', note: '改', version: itemVersion
  }});
  ok('更新物品', r.status === 200 && r.data.data.name === '测试物品-改', JSON.stringify(r.data));

  // 9. 乐观锁冲突：用旧 version 再改
  r = await call(`/api/items/${itemId}`, { method: 'PUT', token: tokenA, body: {
    name: '冲突覆盖', version: itemVersion
  }});
  ok('旧版本更新被拒(409)', r.status === 409 && r.data.error.code === 'VERSION_CONFLICT', JSON.stringify(r.data));
  ok('冲突响应带回服务端最新数据', r.data.server && r.data.server.name === '测试物品-改');

  // 10. 用户隔离：B 不能读/改/删 A 的物品
  r = await call('/api/items', { token: tokenB });
  ok('B看不到A的物品', !r.data.data.some(i => i.id === itemId));
  r = await call(`/api/items/${itemId}`, { method: 'PUT', token: tokenB, body: { name: '越权', version: 999 } });
  ok('B改A物品被拒(404)', r.status === 404);
  r = await call(`/api/items/${itemId}`, { method: 'DELETE', token: tokenB });
  ok('B删A物品被拒(404)', r.status === 404);

  // 11. 搜索与筛选
  await call('/api/items', { method: 'POST', token: tokenA, body: { name: '筛选专用-电视', category: '数码电器' }, idem: 'i2' });
  r = await call('/api/items?q=筛选专用', { token: tokenA });
  ok('关键词搜索', r.data.data.length === 1 && r.data.data[0].name.includes('筛选专用'));
  r = await call('/api/items?category=数码电器', { token: tokenA });
  ok('分类筛选', r.data.data.length >= 1 && r.data.data.every(i => i.category === '数码电器'));

  // 12. 批量整理
  const ids = r.data.data.map(i => i.id);
  r = await call('/api/items/batch', { method: 'POST', token: tokenA, body: { action: 'set_status', entries: r.data.data.map(x => ({id:x.id,version:x.version})), value: '闲置' } });
  ok('批量改状态', r.status === 200 && r.data.data.affected === ids.length);
  r = await call('/api/items?category=数码电器', { token: tokenA });
  ok('批量结果生效', r.data.data.every(i => i.status === '闲置'));

  // 13. 任务 CRUD + 完成/恢复 + 视图
  r = await call('/api/todos', { method: 'POST', token: tokenA, body: {
    title: '测试任务', due_date: new Intl.DateTimeFormat('en-CA', {timeZone: process.env.APP_TIMEZONE || 'Asia/Shanghai', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()), priority: '高', category: '工作事务', note: 't'
  }, idem: 'todo-1' });
  ok('新增任务', r.status === 201 && r.data.data.id);
  const todoId = r.data.data.id;
  r = await call('/api/todos', { method: 'POST', token: tokenA, body: {
    title: '测试任务', due_date: new Intl.DateTimeFormat('en-CA', {timeZone: process.env.APP_TIMEZONE || 'Asia/Shanghai', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()), priority: '高', category: '工作事务', note: 't'
  }, idem: 'todo-1' });
  ok('任务重复提交幂等', r.replay === '1' && r.data.data.id === todoId);

  r = await call('/api/todos?view=today', { token: tokenA });
  ok('今日视图含今日未完成任务', r.data.data.some(t => t.id === todoId));
  r = await call(`/api/todos/${todoId}/complete`, { method: 'POST', token: tokenA, body:{version:1} });
  ok('完成任务', r.status === 200 && r.data.data.completed === 1);
  r = await call('/api/todos?view=today', { token: tokenA });
  ok('完成后移出今日视图', !r.data.data.some(t => t.id === todoId));
  r = await call('/api/todos?view=completed', { token: tokenA });
  ok('已完成视图含该任务', r.data.data.some(t => t.id === todoId));
  r = await call(`/api/todos/${todoId}/restore`, { method: 'POST', token: tokenA, body:{version:2} });
  ok('恢复任务', r.status === 200 && r.data.data.completed === 0);
  r = await call(`/api/todos/${todoId}`, { method: 'DELETE', token: tokenA, body:{version:3} });
  ok('删除任务', r.status === 200);

  // 14. 概览统计
  r = await call('/api/summary', { token: tokenA });
  ok('概览统计可读', r.status === 200 && typeof r.data.data.items === 'number');

  console.log(results.join('\n'));
  console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 ====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(2); });
