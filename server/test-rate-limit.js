'use strict';
// 登录限流验证（独立脚本）：使用临时数据库 + 独立端口，避免污染主库与其他测试。
// 运行：AUTH_RATE_FAILED_LIMIT=3 PORT=8791 node server/test-rate-limit.js
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const PORT = 8791;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wushi-rate-'));
const env = Object.assign({}, process.env, {
  PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: tmp,
  AUTH_RATE_FAILED_LIMIT: '3', AUTH_RATE_TOTAL_LIMIT: '50', ALLOW_REGISTRATION: '1',
});

function waitHealth(retries = 40) {
  return new Promise((resolve, reject) => {
    const tick = async (n) => {
      try { const r = await fetch(BASE + '/api/health'); if (r.ok) return resolve(); } catch (_) {}
      if (n <= 0) return reject(new Error('服务启动超时'));
      setTimeout(() => tick(n - 1), 150);
    };
    tick(retries);
  });
}

(async () => {
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env, cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  let pass = 0, fail = 0;
  const ok = (n, c) => { if (c) { pass++; console.log('  PASS  ' + n); } else { fail++; console.log('  FAIL  ' + n); } };
  try {
    await waitHealth();
    const attempts = [];
    for (let i = 0; i < 6; i++) {
      const r = await fetch(BASE + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'no_such_user', password: 'wrong' }),
      });
      attempts.push(r.status);
    }
    ok('前几次失败返回401', attempts.slice(0, 3).every(s => s === 401));
    ok('超过失败阈值返回429', attempts.slice(3).every(s => s === 429));
    console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 (状态序列 ${attempts.join(',')}) ====`);
  } catch (e) {
    console.error('测试异常', e.message);
    fail = 1;
  } finally {
    child.kill();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
  process.exit(fail ? 1 : 0);
})();
