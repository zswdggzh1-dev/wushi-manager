'use strict';
// 跨设备同步 / 重复提交 / 修改冲突 联合验证
// 模拟：电脑网页端 = Web，手机小程序端 = MP，共用同一后台与同一账号。
const BASE = process.env.BASE || 'http://localhost:8787';
let pass = 0, fail = 0; const out = [];
function ok(n, c, d) { if (c) { pass++; out.push('  PASS  ' + n); } else { fail++; out.push('  FAIL  ' + n + (d ? ' -> ' + d : '')); } }
async function call(p, { method = 'GET', token, body, idem } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  if (idem) h['Idempotency-Key'] = idem;
  const r = await fetch(BASE + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch (_) { j = {}; }
  return { status: r.status, replay: r.headers.get('x-idempotent-replay'), ...j };
}

(async () => {
  console.log('==== 跨设备同步 / 重复提交 / 冲突 联合测试 ====');

  // 同一账号在两个设备分别登录（同用户名密码）
  const user = 'sync_' + Date.now();
  let web = await call('/api/auth/register', { method: 'POST', body: { username: user, password: 'pass1234' } });
  let mp = await call('/api/auth/login', { method: 'POST', body: { username: user, password: 'pass1234' } });
  ok('两端登录同一账号', web.ok && mp.ok && web.data.user.id === mp.data.user.id);
  const webT = web.data.token, mpT = mp.data.token;

  // --- 场景1：网页新增 → 小程序读到（同步） ---
  web = await call('/api/items', { method: 'POST', token: webT, idem: 'sync-create-1', body: {
    name: '跨端同步物品', category: '数码电器', quantity: 1, location: '书房', status: '在用', note: '电脑创建'
  }});
  ok('电脑端新增物品', web.status === 201);
  const id = web.data.id, v1 = web.data.version;
  mp = await call('/api/items', { token: mpT });
  ok('手机端读到电脑端数据', mp.data.some(i => i.id === id && i.name === '跨端同步物品'));

  // --- 场景2：手机端重复提交（弱网重试）幂等 ---
  const idem = 'mp-retry-' + Date.now();
  const a = await call('/api/todos', { method: 'POST', token: mpT, idem, body: { title: '手机任务防重', priority: '中' } });
  const b = await call('/api/todos', { method: 'POST', token: mpT, idem, body: { title: '手机任务防重', priority: '中' } });
  ok('弱网重复提交只产生一条', a.data.id === b.data.id && b.replay === '1');
  const list = await call('/api/todos', { token: webT });
  ok('重复提交未污染数据', list.data.filter(t => t.title === '手机任务防重').length === 1);

  // --- 场景3：并发修改冲突 ---
  // 两端都基于 version=1 读取
  let wRead = await call('/api/items/' + id, { token: webT });
  let mRead = await call('/api/items/' + id, { token: mpT });
  ok('两端读到相同版本', wRead.data.version === mRead.data.version && wRead.data.version === v1);

  // 电脑端先改成功 → version 变 2
  web = await call('/api/items/' + id, { method: 'PUT', token: webT, body: {
    name: '电脑已改', category: '数码电器', quantity: 1, location: '书房', status: '闲置', note: 'win', version: v1
  }});
  ok('电脑端修改成功', web.ok && web.data.version === v1 + 1);

  // 手机端用旧版本改 → 409 冲突，并带回服务端最新
  mp = await call('/api/items/' + id, { method: 'PUT', token: mpT, body: {
    name: '手机旧版本改', version: v1
  }});
  ok('手机旧版本修改触发409冲突', mp.status === 409 && mp.error.code === 'VERSION_CONFLICT');
  ok('冲突响应带回电脑端最新版本', mp.server && mp.server.name === '电脑已改' && mp.server.version === v1 + 1);

  // 手机端刷新后基于新版本覆盖
  const latest = await call('/api/items/' + id, { token: mpT });
  mp = await call('/api/items/' + id, { method: 'PUT', token: mpT, body: {
    name: '手机最终覆盖', category: '家居用品', quantity: 3, location: '客厅', status: '在用', note: 'resolved', version: latest.data.version
  }});
  ok('刷新后基于新版本覆盖成功', mp.ok && mp.data.name === '手机最终覆盖');

  // 电脑端再读，看到最终结果（同步闭环）
  web = await call('/api/items/' + id, { token: webT });
  ok('电脑端看到手机覆盖结果', web.data.name === '手机最终覆盖' && web.data.version === v1 + 2);

  // --- 场景4：用户隔离 ---
  const other = 'other_' + Date.now();
  let o = await call('/api/auth/register', { method: 'POST', body: { username: other, password: 'pass1234' } });
  const otherT = o.data.token;
  let otherList = await call('/api/items', { token: otherT });
  ok('新用户看不到他人物品', !otherList.data.some(i => i.id === id));
  let forbidden = await call('/api/items/' + id, { method: 'PUT', token: otherT, body: { name: '越权', version: 1 } });
  ok('跨账号改他人物品被拒', forbidden.status === 404);

  console.log(out.join('\n'));
  console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 ====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
