'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./config');
const { db, hashPassword, verifyPassword } = require('./db');
const { todayYmd, now, randomId, signJWT, readBody, requireUser, getToken } = require('./util');
const sec = require('./security');

const IS_PROD = config.CORS_ORIGINS[0] !== '*';

// 统一安全响应头：CSP / 防嗅探 / 禁止缓存敏感接口 / Referrer 策略。
// 网页版为外部脚本与样式（无内联脚本），故 script-src 仅需 'self'。
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function corsHeaders(req) {
  const origin = req.headers['origin'] || '';
  let allow = '*';
  if (IS_PROD) {
    allow = config.CORS_ORIGINS.includes(origin) ? origin : (config.CORS_ORIGINS[0] || 'null');
  }
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Vary': 'Origin',
  };
}

function send(req, res, status, data, extraHeaders = {}, onDone) {
  const payload = JSON.stringify(data);
  finishWrite(res, status, data);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  }, corsHeaders(req), SECURITY_HEADERS, extraHeaders));
  res.end(payload, () => { if (onDone) onDone(data, status); });
}
function ok(req, res, data, status = 200, onDone) { send(req, res, status, { ok: true, data }, {}, onDone); }
function fail(req, res, status, code, message, extraOrDone) {
  const isDone = typeof extraOrDone === 'function';
  const extra = isDone ? {} : (extraOrDone || {});
  const payload = Object.assign({ ok: false, error: { code, message } }, extra);
  const body = JSON.stringify(payload);
  finishWrite(res, status, payload);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  }, corsHeaders(req), SECURITY_HEADERS));
  res.end(body, () => { if (isDone) extraOrDone(payload, status); });
}

// 请求指纹：同一幂等键用于不同内容时拒绝，避免误回放。
function fingerprint(method, scope, b) {
  return crypto.createHash('sha256').update(method + '|' + scope + '|' + JSON.stringify(b)).digest('hex');
}

// Business changes and their replay response commit together, before bytes leave the server.
function finishWrite(res, status, payload) {
  if (res.finishWrite) { const finish = res.finishWrite; res.finishWrite = null; finish(status, payload); }
}
function withIdempotency(req, res, user, scope, b, handler) {
  return handler({ ok: (d, s) => ok(req, res, d, s), fail: (s, c, m) => fail(req, res, s, c, m) });
}
function transactionalWrite(req, res, url, b, user) {
  const key = req.headers['idempotency-key'];
  if (key && !/^[A-Za-z0-9_-]{1,100}$/.test(key)) return fail(req, res, 400, 'BAD_KEY', '请求标识无效');
  const scope = req.method + ':' + url.pathname;
  const fp = fingerprint(req.method, scope, b);
  db.exec('BEGIN IMMEDIATE');
  res.finishWrite = (status, payload) => {
    try {
      if (status >= 200 && status < 300) {
        if (key) db.prepare('INSERT INTO idempotency (key,user_id,scope,fingerprint,response,status) VALUES (?,?,?,?,?,?)')
          .run(key, user.id, scope, fp, JSON.stringify(payload), status);
        db.exec('COMMIT');
      } else db.exec('ROLLBACK');
    } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
  };
  if (key) {
    const row = db.prepare('SELECT * FROM idempotency WHERE key=? AND user_id=? AND scope=?').get(key, user.id, scope);
    if (row) {
      db.exec('ROLLBACK'); res.finishWrite = null;
      if (row.fingerprint !== fp) return fail(req, res, 409, 'IDEMPOTENCY_CONFLICT', '相同请求标识不能用于不同操作');
      return send(req, res, row.status, JSON.parse(row.response), { 'X-Idempotent-Replay': '1' });
    }
  }
  return handleApi(req, res, url, b, user);
}
function checkedVersion(req, res, body, row, item = false) {
  if (!Number.isInteger(body.version) || body.version < 1) {
    fail(req, res, 400, 'VERSION_REQUIRED', '请刷新记录后再操作'); return false;
  }
  if (body.version !== row.version) {
    fail(req, res, 409, 'VERSION_CONFLICT', '记录已被其他设备修改，请重新确认', { server: item ? itemRow(row) : row }); return false;
  }
  return true;
}
function ownedImages(uid, images) {
  return images.every(raw => {
    if (typeof raw !== 'string' || !/^\/uploads\/[A-Za-z0-9_.-]+$/.test(raw)) return false;
    return !!db.prepare('SELECT name FROM uploads WHERE name=? AND user_id=?').get(raw.slice('/uploads/'.length), uid);
  });
}

// ---------- 校验 ----------
function str(v, max = 500) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
function oneOf(v, list, fallback) { return list.includes(v) ? v : fallback; }

function parseItemInput(b) {
  return {
    name: str(b.name, 120),
    category: oneOf(str(b.category), config.ITEM_CATEGORIES, '其他物品'),
    quantity: Math.max(0, Math.min(999999, parseInt(b.quantity, 10) || 0)),
    location: str(b.location, 200),
    status: oneOf(str(b.status), config.ITEM_STATUSES, '在用'),
    note: str(b.note, 1000),
    images: Array.isArray(b.images) ? b.images.slice(0, 9).map(x => str(x, 300)) : [],
  };
}
function parseTodoInput(b) {
  let due = str(b.due_date, 20) || null;
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0,10) !== due)) {
    const e = new Error('日期无效'); e.code = 'BAD_DATE'; throw e;
  }
  return {
    title: str(b.title, 160),
    due_date: due,
    priority: oneOf(str(b.priority), config.PRIORITIES, '中'),
    category: oneOf(str(b.category), config.TODO_CATEGORIES, '其他事务'),
    note: str(b.note, 1000),
  };
}
function itemRow(r) {
  if (!r) return null;
  return Object.assign({}, r, { images: (() => { try { return JSON.parse(r.images); } catch (_) { return []; } })() });
}

// 匹配 /api/items/123 形式的路由
function matchId(p, prefix) {
  if (!p.startsWith(prefix + '/')) return null;
  const rest = p.slice(prefix.length + 1);
  if (!/^\d+$/.test(rest)) return null;
  return Number(rest);
}

// 认证尝试：统一处理限流判定与结果记录。
function authGuard(req, res) {
  const ip = sec.clientIp(req);
  if (!sec.rateAllowed(ip)) {
    fail(req, res, 429, 'RATE_LIMITED', '操作过于频繁，请 10 分钟后重试');
    return null;
  }
  return {
    success() { sec.recordAttempt(ip, true); },
    failure() { sec.recordAttempt(ip, false); },
  };
}

// 签发 token 并登记服务端会话（退出可撤销）。
function issueAuth(req, res, user, extra = {}) {
  const token = signJWT({ jti: randomId(), uid: user.id, username: user.username });
  sec.issueSession(token, user.id);
  return ok(req, res, Object.assign({ token, user }, extra));
}

// 校验登录态：JWT 有效 + 服务端会话未被撤销。
function authUser(req) {
  const u = requireUser(req);
  if (!u) return null;
  if (!sec.sessionActive(getToken(req))) return null;
  return u;
}

function handleApi(req, res, url, b, user) {
  const p = url.pathname;
  const m = req.method;

  // ===== 认证 =====
  if (p === '/api/auth/register' && m === 'POST') {
    const guard = authGuard(req, res); if (!guard) return;
    if (!config.ALLOW_REGISTRATION) { guard.failure(); return fail(req, res, 403, 'REGISTRATION_CLOSED', '注册已关闭'); }
    const username = str(b.username, 40);
    const password = typeof b.password === 'string' ? b.password : '';
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) { guard.failure(); return fail(req, res, 400, 'BAD_USERNAME', '账号需为 3-30 位字母、数字或下划线'); }
    if (password.length < 6) { guard.failure(); return fail(req, res, 400, 'WEAK_PASSWORD', '密码至少 6 位'); }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) { guard.failure(); return fail(req, res, 409, 'USER_EXISTS', '账号已存在'); }
    const email = str(b.email, 120) || null;
    const info = db.prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)')
      .run(username, email, hashPassword(password));
    const uid = Number(info.lastInsertRowid);
    guard.success();
    return ok(req, res, { token: (() => { const t = signJWT({ jti: randomId(), uid, username }); sec.issueSession(t, uid); return t; })(), user: { id: uid, username, email } }, 201);
  }

  if (p === '/api/auth/login' && m === 'POST') {
    const guard = authGuard(req, res); if (!guard) return;
    const username = str(b.username, 40);
    const password = typeof b.password === 'string' ? b.password : '';
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!row || !verifyPassword(password, row.password_hash)) {
      guard.failure();
      return fail(req, res, 401, 'BAD_CREDENTIALS', '账号或密码错误');
    }
    guard.success();
    const token = signJWT({ jti: randomId(), uid: row.id, username: row.username });
    sec.issueSession(token, row.id);
    return ok(req, res, { token, user: { id: row.id, username: row.username, email: row.email } });
  }

  if (p === '/api/auth/demo' && m === 'POST') {
    const guard = authGuard(req, res); if (!guard) return;
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get('demo');
    if (!row) { guard.failure(); return fail(req, res, 404, 'NO_DEMO', '示例账号不存在'); }
    guard.success();
    const token = signJWT({ jti: randomId(), uid: row.id, username: row.username });
    sec.issueSession(token, row.id);
    return ok(req, res, { token, user: { id: row.id, username: row.username, demo: true } });
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    if (!user) return fail(req, res, 401, 'UNAUTHORIZED', '请先登录');
    sec.revokeSession(getToken(req));
    return ok(req, res, { ok: true });
  }

  if (p === '/api/auth/me' && m === 'GET') {
    if (!user) return fail(req, res, 401, 'UNAUTHORIZED', '请先登录');
    const row = db.prepare('SELECT id, username, email, created_at FROM users WHERE id = ?').get(user.id);
    if (!row) return fail(req, res, 401, 'UNAUTHORIZED', '登录已失效');
    return ok(req, res, row);
  }

  // ===== 元数据 =====
  if (p === '/api/meta' && m === 'GET') {
    return ok(req, res, {
      item_categories: config.ITEM_CATEGORIES,
      item_statuses: config.ITEM_STATUSES,
      todo_categories: config.TODO_CATEGORIES,
      priorities: config.PRIORITIES,
      demo_notice: '示例数据仅用于功能测试，不代表真实物品与任务。',
    });
  }

  // ===== 图片：签发限时凭证（需登录 + 归属校验） =====
  if (p === '/api/image/ticket' && m === 'POST') {
    if (!user) return fail(req, res, 401, 'UNAUTHORIZED', '请先登录');
    const name = path.basename(str(b.name || b.path || b.url, 300)).split('?')[0];
    if (!name) return fail(req, res, 400, 'BAD_IMAGE', '图片标识无效');
    const row = db.prepare('SELECT name FROM uploads WHERE name = ? AND user_id = ?').get(name, user.id);
    if (!row) return fail(req, res, 404, 'IMAGE_NOT_FOUND', '图片不存在');
    return ok(req, res, sec.issueTicket(name, getToken(req)));
  }

  // ===== 图片上传（需登录）：魔数校验 + 单张上限 + 账号配额 + 归属记录 =====
  if (p === '/api/upload' && m === 'POST') {
    if (!user) return fail(req, res, 401, 'UNAUTHORIZED', '请先登录');
    const data = typeof b.data === 'string' ? b.data : '';
    const m2 = data.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.*)$/s);
    const base64 = m2 ? m2[1] : data.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!base64) return fail(req, res, 400, 'EMPTY_IMAGE', '图片内容为空');
    const buf = Buffer.from(base64, 'base64');
    if (!buf.length) return fail(req, res, 400, 'EMPTY_IMAGE', '图片内容为空');
    if (buf.length > config.MAX_UPLOAD_BYTES) return fail(req, res, 413, 'IMAGE_TOO_LARGE', `单张图片不能超过 ${Math.round(config.MAX_UPLOAD_BYTES / 1024 / 1024)}MB`);
    const ext = sec.sniffImageExt(buf);
    if (!ext) return fail(req, res, 400, 'BAD_IMAGE', '仅支持 PNG、JPEG、WebP、GIF 图片（按文件内容校验）');
    const used = db.prepare('SELECT COALESCE(SUM(size), 0) AS s FROM uploads WHERE user_id = ?').get(user.id).s;
    if (used + buf.length > config.IMAGE_QUOTA_BYTES) return fail(req, res, 413, 'QUOTA_EXCEEDED', '账号图片容量已满');
    const name = `${user.id}_${randomId()}.${ext}`;
    fs.writeFileSync(path.join(config.UPLOAD_DIR, name), buf);
    db.prepare('INSERT INTO uploads (name, user_id, mime, size) VALUES (?, ?, ?, ?)')
      .run(name, user.id, sec.imageMime(ext), buf.length);
    return ok(req, res, { url: `/uploads/${name}`, name }, 201);
  }

  if (!user) return fail(req, res, 401, 'UNAUTHORIZED', '请先登录');
  const uid = user.id;

  // ===== 物品 =====
  if (p === '/api/items' && m === 'GET') {
    let rows = db.prepare('SELECT * FROM items WHERE user_id = ? ORDER BY updated_at DESC, id DESC').all(uid);
    const category = url.searchParams.get('category') || '';
    const status = url.searchParams.get('status') || '';
    const q = (url.searchParams.get('q') || '').toLowerCase();
    if (category) rows = rows.filter(r => r.category === category);
    if (status) rows = rows.filter(r => r.status === status);
    if (q) rows = rows.filter(r => [r.name, r.location, r.note, r.category].some(v => String(v).toLowerCase().includes(q)));
    return ok(req, res, rows.map(itemRow));
  }

  if (p === '/api/items' && m === 'POST') {
    return withIdempotency(req, res, user, 'item:create', b, (R) => {
      const input = parseItemInput(b);
      if (!input.name) return R.fail(400, 'BAD_NAME', '请填写物品名称');
      if (!ownedImages(uid, input.images)) return R.fail(403, 'BAD_IMAGE_OWNER', '图片不存在或不属于当前账号');
      const ts = now();
      const info = db.prepare(`INSERT INTO items (user_id, name, category, quantity, location, status, note, images, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(uid, input.name, input.category, input.quantity, input.location, input.status, input.note, JSON.stringify(input.images), ts, ts);
      return R.ok(itemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(Number(info.lastInsertRowid))), 201);
    });
  }

  let id = matchId(p, '/api/items');
  if (id !== null) {
    if (m === 'GET') {
      const row = db.prepare('SELECT * FROM items WHERE id = ? AND user_id = ?').get(id, uid);
      return row ? ok(req, res, itemRow(row)) : fail(req, res, 404, 'NOT_FOUND', '物品不存在');
    }
    if (m === 'PUT') {
      const existing = db.prepare('SELECT * FROM items WHERE id = ? AND user_id = ?').get(id, uid);
      if (!existing) return fail(req, res, 404, 'NOT_FOUND', '物品不存在');
      if (!checkedVersion(req, res, b, existing, true)) return;
      const input = parseItemInput(b);
      if (!input.name) return fail(req, res, 400, 'BAD_NAME', '请填写物品名称');
      if (!ownedImages(uid, input.images)) return fail(req, res, 403, 'BAD_IMAGE_OWNER', '图片不存在或不属于当前账号');
      const ts = now();
      db.prepare(`UPDATE items SET name=?, category=?, quantity=?, location=?, status=?, note=?, images=?, version=version+1, updated_at=? WHERE id=? AND user_id=?`)
        .run(input.name, input.category, input.quantity, input.location, input.status, input.note, JSON.stringify(input.images), ts, id, uid);
      return ok(req, res, itemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(id)));
    }
    if (m === 'DELETE') {
      const existing = db.prepare('SELECT * FROM items WHERE id=? AND user_id=?').get(id, uid);
      if (!existing) return fail(req, res, 404, 'NOT_FOUND', '物品不存在');
      if (!checkedVersion(req, res, b, existing, true)) return;
      const res0 = db.prepare('DELETE FROM items WHERE id = ? AND user_id = ?').run(id, uid);
      return res0.changes > 0 ? ok(req, res, { id }) : fail(req, res, 404, 'NOT_FOUND', '物品不存在');
    }
  }

  // 批量整理：批量修改分类 / 状态 / 批量删除
  if (p === '/api/items/batch' && m === 'POST') {
    const action = str(b.action, 30);
    const entries = b.entries;
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 200 ||
        entries.some(e => !e || !Number.isInteger(e.id) || e.id < 1) ||
        new Set(entries.map(e => e.id)).size !== entries.length) return fail(req, res, 400, 'BAD_ENTRIES', '每批需包含1至200条不重复的记录及版本');
    const ids = entries.map(e => e.id);
    for (const entry of entries) {
      const row = db.prepare('SELECT * FROM items WHERE id=? AND user_id=?').get(entry.id, uid);
      if (!row) return fail(req, res, 404, 'NOT_FOUND', '所选物品不存在');
      if (!checkedVersion(req, res, entry, row, true)) return;
    }
    const marks = ids.map(() => '?').join(',');
    if (action === 'set_category') {
      const category = oneOf(str(b.value), config.ITEM_CATEGORIES, '');
      if (!category) return fail(req, res, 400, 'BAD_VALUE', '分类无效');
      db.prepare(`UPDATE items SET category=?, version=version+1, updated_at=? WHERE user_id=? AND id IN (${marks})`)
        .run(category, now(), uid, ...ids);
    } else if (action === 'set_status') {
      const status = oneOf(str(b.value), config.ITEM_STATUSES, '');
      if (!status) return fail(req, res, 400, 'BAD_VALUE', '状态无效');
      db.prepare(`UPDATE items SET status=?, version=version+1, updated_at=? WHERE user_id=? AND id IN (${marks})`)
        .run(status, now(), uid, ...ids);
    } else if (action === 'set_location') {
      if (typeof b.value !== 'string' || b.value.length > 200) return fail(req, res, 400, 'BAD_VALUE', '位置最多200字');
      db.prepare(`UPDATE items SET location=?,version=version+1,updated_at=? WHERE user_id=? AND id IN (${marks})`).run(b.value.trim(), now(), uid, ...ids);
    } else if (action === 'delete') {
      db.prepare(`DELETE FROM items WHERE user_id=? AND id IN (${marks})`).run(uid, ...ids);
    } else {
      return fail(req, res, 400, 'BAD_ACTION', '不支持的批量操作');
    }
    return ok(req, res, { affected: ids.length });
  }

  // ===== 任务 =====
  if (p === '/api/todos' && m === 'GET') {
    const view = url.searchParams.get('view') || 'all';
    let rows = db.prepare('SELECT * FROM todos WHERE user_id = ?').all(uid);
    const today = todayYmd();
    if (view === 'today') rows = rows.filter(r => !r.completed && r.due_date === today);
    else if (view === 'pending') rows = rows.filter(r => !r.completed);
    else if (view === 'completed') rows = rows.filter(r => !!r.completed);
    rows.sort((a, z) => (a.completed - z.completed) || ((a.due_date || '9999').localeCompare(z.due_date || '9999')) || (z.id - a.id));
    return ok(req, res, rows);
  }

  if (p === '/api/todos' && m === 'POST') {
    return withIdempotency(req, res, user, 'todo:create', b, (R) => {
      const input = parseTodoInput(b);
      if (!input.title) return R.fail(400, 'BAD_TITLE', '请填写任务标题');
      const ts = now();
      const info = db.prepare(`INSERT INTO todos (user_id, title, due_date, priority, category, note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(uid, input.title, input.due_date, input.priority, input.category, input.note, ts, ts);
      return R.ok(db.prepare('SELECT * FROM todos WHERE id = ?').get(Number(info.lastInsertRowid)), 201);
    });
  }

  // 完成 / 恢复子路由（路径形如 /api/todos/123/complete）
  const sub = p.match(/^\/api\/todos\/(\d+)\/(complete|restore)$/);
  if (sub && m === 'POST') {
    const tid = Number(sub[1]);
    const row = db.prepare('SELECT * FROM todos WHERE id = ? AND user_id = ?').get(tid, uid);
    if (!row) return fail(req, res, 404, 'NOT_FOUND', '任务不存在');
    if (!checkedVersion(req, res, b, row)) return;
    const ts = now();
    if (sub[2] === 'complete') {
      db.prepare('UPDATE todos SET completed=1, completed_at=?, version=version+1, updated_at=? WHERE id=? AND user_id=?')
        .run(ts, ts, tid, uid);
    } else {
      db.prepare('UPDATE todos SET completed=0, completed_at=NULL, version=version+1, updated_at=? WHERE id=? AND user_id=?')
        .run(ts, tid, uid);
    }
    return ok(req, res, db.prepare('SELECT * FROM todos WHERE id = ?').get(tid));
  }

  id = matchId(p, '/api/todos');
  if (id !== null) {
    const existing = db.prepare('SELECT * FROM todos WHERE id = ? AND user_id = ?').get(id, uid);
    if (!existing) return fail(req, res, 404, 'NOT_FOUND', '任务不存在');
    if (m === 'PUT') {
      if (!checkedVersion(req, res, b, existing)) return;
      const input = parseTodoInput(b);
      if (!input.title) return fail(req, res, 400, 'BAD_TITLE', '请填写任务标题');
      db.prepare('UPDATE todos SET title=?, due_date=?, priority=?, category=?, note=?, version=version+1, updated_at=? WHERE id=? AND user_id=?')
        .run(input.title, input.due_date, input.priority, input.category, input.note, now(), id, uid);
      return ok(req, res, db.prepare('SELECT * FROM todos WHERE id = ?').get(id));
    }
    if (m === 'DELETE') {
      if (!checkedVersion(req, res, b, existing)) return;
      db.prepare('DELETE FROM todos WHERE id = ? AND user_id = ?').run(id, uid);
      return ok(req, res, { id });
    }
  }

  // ===== 概览 =====
  if (p === '/api/summary' && m === 'GET') {
    const today = todayYmd();
    const itemCount = db.prepare('SELECT COUNT(*) c FROM items WHERE user_id = ?').get(uid).c;
    const todoTotal = db.prepare('SELECT COUNT(*) c FROM todos WHERE user_id = ?').get(uid).c;
    const todoPending = db.prepare('SELECT COUNT(*) c FROM todos WHERE user_id = ? AND completed = 0').get(uid).c;
    const todoToday = db.prepare('SELECT COUNT(*) c FROM todos WHERE user_id = ? AND completed = 0 AND due_date = ?').get(uid, today).c;
    return ok(req, res, { items: itemCount, todos: todoTotal, pending: todoPending, today: todoToday, date: today });
  }

  return fail(req, res, 404, 'NOT_FOUND', '接口不存在');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    // Decode here, inside the error boundary, before any static-file dispatch.
    decodeURIComponent(url.pathname);
    if (req.method === 'OPTIONS') { res.writeHead(204, Object.assign({}, corsHeaders(req), SECURITY_HEADERS)); return res.end(); }
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    if (url.pathname === '/api/health' && req.method === 'GET') return send(req, res, 200, { ok: true });
    let b = {};
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) b = await readBody(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(req, res, 400, 'BAD_BODY', '请求需为JSON对象');
    const user = authUser(req);
    if (user && ['POST','PUT','PATCH','DELETE'].includes(req.method) && /^\/api\/(items|todos)(?:\/|$)/.test(url.pathname)) {
      return transactionalWrite(req, res, url, b, user);
    }
    return handleApi(req, res, url, b, user);
  } catch (err) {
    if (res.finishWrite) { res.finishWrite = null; try { db.exec('ROLLBACK'); } catch (_) {} }
    const code = (err && err.code) || 'INTERNAL';
    if (!res.headersSent) {
      if (err instanceof URIError || code === 'ERR_INVALID_URL') return fail(req, res, 400, 'BAD_URL', '网址格式错误');
      if (code === 'BAD_DATE') return fail(req, res, 400, 'BAD_DATE', '日期无效');
      if (code === 'BAD_JSON') return fail(req, res, 400, 'BAD_JSON', '请求体不是合法 JSON');
      if (code === 'BODY_TOO_LARGE') return fail(req, res, 413, 'BODY_TOO_LARGE', '请求体过大');
      console.error('[server error]', code, err && err.message);
      return fail(req, res, 500, 'INTERNAL', '服务器内部错误');
    }
  }
});

// ---------- 静态文件 ----------
const WEB_DIR = path.join(config.SERVER_DIR, '..', 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  if (p.startsWith('/uploads/')) {
    const name = path.basename(p.slice('/uploads/'.length));
    // 允许两类访问：① 有效限时凭证（img 标签用）；② 登录且图片归属本人（API 用）。
    const q = url.searchParams;
    if (q.get('expires') && q.get('sig') && q.get('sid')) {
      if (!sec.verifyTicketQuery(name, q.get('expires'), q.get('sig'), q.get('sid'))) {
        return fail(req, res, 401, 'TICKET_INVALID', '图片凭证无效或已过期，请刷新页面重试');
      }
    } else {
      const user = authUser(req);
      if (!user) return fail(req, res, 401, 'UNAUTHORIZED', '请先登录');
      const own = db.prepare('SELECT name FROM uploads WHERE name = ? AND user_id = ?').get(name, user.id);
      if (!own) return fail(req, res, 403, 'FORBIDDEN', '无权访问该图片');
    }
    const file = path.join(config.UPLOAD_DIR, name);
    if (!file.startsWith(config.UPLOAD_DIR)) return fail(req, res, 403, 'FORBIDDEN', '禁止访问');
    return streamFile(req, res, file, { 'Cache-Control': 'private, max-age=300' });
  }
  const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(WEB_DIR, safe);
  if (!file.startsWith(WEB_DIR + path.sep)) return fail(req, res, 403, 'FORBIDDEN', '禁止访问');
  streamFile(req, res, file);
}
function streamFile(req, res, file, extra = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      const body = 'Not Found';
      res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }, corsHeaders(req), SECURITY_HEADERS));
      return res.end(body);
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, Object.assign({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size, 'Cache-Control': 'no-cache',
    }, corsHeaders(req), SECURITY_HEADERS, extra));
    fs.createReadStream(file).pipe(res);
  });
}

// 启动时清理过期会话。
try { sec.pruneSessions(); } catch (_) {}

server.listen(config.PORT, config.HOST, () => {
  console.log(`物事管家后台已启动: http://localhost:${config.PORT}`);
  console.log(`数据库: ${config.DB_PATH}`);
  console.log(`示例账号: demo / demo1234（示例数据，非真实物品）`);
});

module.exports = { server };
