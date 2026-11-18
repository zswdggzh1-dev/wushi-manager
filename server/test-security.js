'use strict';
// 安全机制验证：服务端会话撤销、图片魔数校验、图片隔离、退出后凭证失效、幂等指纹。
// 运行：node server/test-security.js（需后台已启动）
const BASE = process.env.BASE || 'http://localhost:8787';
let pass = 0, fail = 0; const out = [];
function ok(n, c, d) { if (c) { pass++; out.push('  PASS  ' + n); } else { fail++; out.push('  FAIL  ' + n + (d ? ' -> ' + d : '')); } }
async function call(p, { method = 'GET', token, body, idem } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  if (idem) h['Idempotency-Key'] = idem;
  const r = await fetch(BASE + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch (_) { j = {}; }
  return { status: r.status, j };
}
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  console.log('==== 安全机制验证 ====');

  // 独立账号，避免污染其他测试。
  const u = 'sec_' + Date.now();
  let r = await call('/api/auth/register', { method: 'POST', body: { username: u, password: 'pass1234' } });
  ok('注册成功', r.status === 201);
  const token = r.j.data.token;

  // 1. 会话撤销：退出后 token 立即失效。
  r = await call('/api/auth/logout', { method: 'POST', token });
  ok('退出登录成功', r.status === 200);
  r = await call('/api/auth/me', { token });
  ok('退出后旧token立即失效', r.status === 401);

  // 重新登录
  r = await call('/api/auth/login', { method: 'POST', body: { username: u, password: 'pass1234' } });
  const token2 = r.j.data.token;
  ok('重新登录成功', r.status === 200 && !!token2);

  // 2. 图片魔数校验：伪装成图片的二进制被拒绝。
  r = await call('/api/upload', { method: 'POST', token: token2, body: { data: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64'), ext: 'png' } });
  ok('伪装图片被拒绝(魔数校验)', r.status === 400 && r.j.error.code === 'BAD_IMAGE');

  // 3. 上传合法图片 + 归属隔离 + 凭证。
  r = await call('/api/upload', { method: 'POST', token: token2, body: { data: png, ext: 'png' } });
  ok('合法PNG上传成功', r.status === 201);
  const imgUrl = r.j.data.url;
  const naked = await fetch(BASE + imgUrl);
  ok('裸图片URL需鉴权', naked.status === 401);

  // 另一账号不能为该图片签发凭证。
  const u2 = 'sec2_' + Date.now();
  r = await call('/api/auth/register', { method: 'POST', body: { username: u2, password: 'pass1234' } });
  const tokenB = r.j.data.token;
  r = await call('/api/image/ticket', { method: 'POST', token: tokenB, body: { url: imgUrl } });
  ok('跨账号签发凭证被拒绝', r.status === 404);
  const crossRead = await fetch(BASE + imgUrl, { headers: { Authorization: 'Bearer ' + tokenB } });
  ok('跨账号读图片被拒绝', crossRead.status === 403);

  // 本人签发凭证 → 可访问。
  r = await call('/api/image/ticket', { method: 'POST', token: token2, body: { url: imgUrl } });
  ok('本人签发凭证成功', r.status === 200 && !!r.j.data.url);
  const ticketUrl = r.j.data.url;
  const viaTicket = await fetch(BASE + ticketUrl);
  ok('凭证URL可访问图片', viaTicket.status === 200);

  // 退出后凭证立即失效。
  await call('/api/auth/logout', { method: 'POST', token: token2 });
  const afterLogout = await fetch(BASE + ticketUrl);
  ok('退出后图片凭证失效', afterLogout.status === 401);

  // 4. 幂等指纹：同一幂等键用于不同内容应拒绝。
  const u3 = 'sec3_' + Date.now();
  r = await call('/api/auth/register', { method: 'POST', body: { username: u3, password: 'pass1234' } });
  const tokenC = r.j.data.token;
  const idemKey = 'sec-idem-' + Date.now();
  r = await call('/api/items', { method: 'POST', token: tokenC, idem: idemKey, body: { name: '原始内容' } });
  ok('幂等首请求成功', r.status === 201);
  r = await call('/api/items', { method: 'POST', token: tokenC, idem: idemKey, body: { name: '不同内容' } });
  ok('同键不同内容被拒绝(409)', r.status === 409 && r.j.error.code === 'IDEMPOTENCY_CONFLICT');
  r = await call('/api/items', { method: 'POST', token: tokenC, idem: idemKey, body: { name: '原始内容' } });
  ok('同键同内容仍可回放', r.status === 201 && r.j.data.id);

  // 5. 安全响应头。
  const hdr = await fetch(BASE + '/');
  ok('CSP响应头存在', !!hdr.headers.get('content-security-policy'));
  ok('nosniff响应头存在', hdr.headers.get('x-content-type-options') === 'nosniff');

  console.log(out.join('\n'));
  console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 ====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
