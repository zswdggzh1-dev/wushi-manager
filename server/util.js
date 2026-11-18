'use strict';

const crypto = require('node:crypto');
const config = require('./config');

function todayYmd(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.APP_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function now() {
  return new Date().toISOString();
}

function randomId() {
  return crypto.randomBytes(16).toString('hex');
}

// ---- JWT (HMAC-SHA256) 自实现，避免外部依赖 ----
function base64Url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signJWT(payload, expiresInSec = 60 * 60 * 24 * 7) {
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = Object.assign({}, payload, { iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + expiresInSec });
  const encoded = `${header}.${base64Url(JSON.stringify(body))}`;
  const sig = crypto.createHmac('sha256', config.JWT_SECRET).update(encoded).digest('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${encoded}.${sig}`;
}

function verifyJWT(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const encoded = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', config.JWT_SECRET).update(encoded).digest('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

// ---- HTTP 响应助手 ----
function send(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  }, extraHeaders));
  res.end(body);
}

function ok(res, data, status = 200) { send(res, status, { ok: true, data }); }
function fail(res, status, code, message, extra) {
  send(res, status, Object.assign({ ok: false, error: { code, message } }, extra || {}));
}

function readBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('请求体过大'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch (_) { reject(Object.assign(new Error('请求体不是合法 JSON'), { code: 'BAD_JSON' })); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers['cookie'] || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getToken(req) {
  const auth = req.headers['authorization'] || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies.wb_token || null;
}

function requireUser(req) {
  const payload = verifyJWT(getToken(req));
  if (!payload || !payload.uid) return null;
  return { id: payload.uid, username: payload.username };
}

module.exports = {
  todayYmd, now, randomId, signJWT, verifyJWT, send, ok, fail,
  readBody, getToken, requireUser, parseCookies,
};
