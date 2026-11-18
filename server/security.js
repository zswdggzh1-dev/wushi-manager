'use strict';

// 安全能力模块：服务端会话（可撤销）、认证限流、图片限时凭证、图片魔数校验。
// 从用户提供的 Python 方案移植，适配现有 Node.js 版本的数据结构与 API。
const crypto = require('node:crypto');
const config = require('./config');
const { db } = require('./db');

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

// ---------- 服务端会话 ----------
function issueSession(token, userId) {
  const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
  db.prepare('INSERT OR REPLACE INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)')
    .run(hashToken(token), userId, expires);
}
function sessionActive(token) {
  if (!token) return false;
  const row = db.prepare('SELECT expires FROM sessions WHERE token_hash = ?').get(hashToken(token));
  return !!row && row.expires > Date.now();
}
function revokeSession(token) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
function revokeUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}
function pruneSessions() {
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
}

// ---------- 认证限流 ----------
function rateAllowed(ip) {
  const cutoff = Date.now() - config.AUTH_RATE_WINDOW_MS;
  const row = db.prepare(
    'SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0) AS fails FROM auth_attempts WHERE ip = ? AND at > ?'
  ).get(ip, cutoff);
  return row.fails < config.AUTH_RATE_FAILED_LIMIT && row.total < config.AUTH_RATE_TOTAL_LIMIT;
}
function recordAttempt(ip, success) {
  db.prepare('INSERT INTO auth_attempts (ip, at, success) VALUES (?, ?, ?)').run(ip, Date.now(), success ? 1 : 0);
  // 低频清理，避免表无限增长。
  const cutoff = Date.now() - config.AUTH_RATE_WINDOW_MS;
  db.prepare('DELETE FROM auth_attempts WHERE at <= ?').run(cutoff);
}
function clientIp(req) {
  const direct = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'unknown';
  // 不信任 X-Forwarded-For：仅在显式设置 TRUST_PROXY=1 时采用（配合 Nginx 使用）。
  if (process.env.TRUST_PROXY === '1') {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return direct;
}

// ---------- 图片限时凭证 ----------
// 凭证绑定：图片名 + 过期时间 + 会话 token 哈希；会话被撤销后凭证立即失效。
// 凭证 URL 携带 sid（会话哈希），因此 <img src> 无需 Authorization 头也能访问。
function signTicket(name, expires, tokenHash) {
  return crypto.createHmac('sha256', config.IMAGE_SECRET).update(`${name}:${expires}:${tokenHash}`).digest('hex');
}
function sessionHashActive(tokenHash) {
  if (!tokenHash) return false;
  const row = db.prepare('SELECT expires FROM sessions WHERE token_hash = ?').get(tokenHash);
  return !!row && row.expires > Date.now();
}
function issueTicket(name, token) {
  const expires = Date.now() + config.IMAGE_TICKET_TTL_SEC * 1000;
  const sid = hashToken(token);
  const sig = signTicket(name, expires, sid);
  return {
    expires, sig, sid,
    url: `/uploads/${encodeURIComponent(name)}?expires=${expires}&sig=${sig}&sid=${sid}`,
  };
}
function verifyTicketQuery(name, expires, sig, sid) {
  const exp = Number(expires);
  if (!Number.isFinite(exp) || exp < Date.now() || exp > Date.now() + config.IMAGE_TICKET_TTL_SEC * 1000) return false;
  if (!/^[a-f0-9]{64}$/.test(String(sid || '')) || !sessionHashActive(sid)) return false;
  const expected = signTicket(name, exp, sid);
  const a = Buffer.from(String(sig || ''), 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- 图片魔数校验 ----------
function sniffImageExt(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 6 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) return 'gif';
  return null; // SVG / 任意二进制一律拒绝
}
function imageMime(ext) {
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext] || 'application/octet-stream';
}

module.exports = {
  hashToken, issueSession, sessionActive, revokeSession, revokeUserSessions, pruneSessions,
  rateAllowed, recordAttempt, clientIp,
  issueTicket, verifyTicketQuery, signTicket, sessionHashActive,
  sniffImageExt, imageMime,
};
