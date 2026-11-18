'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const db = new DatabaseSync(config.DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      username    TEXT NOT NULL UNIQUE,
      email       TEXT,
      password_hash TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      category    TEXT NOT NULL DEFAULT '其他物品',
      quantity    INTEGER NOT NULL DEFAULT 1,
      location    TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL DEFAULT '在用',
      note        TEXT NOT NULL DEFAULT '',
      images      TEXT NOT NULL DEFAULT '[]',
      version     INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS todos (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title       TEXT NOT NULL,
      due_date    TEXT,
      priority    TEXT NOT NULL DEFAULT '中',
      category    TEXT NOT NULL DEFAULT '其他事务',
      note        TEXT NOT NULL DEFAULT '',
      completed   INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      version     INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);

  // 幂等键：记录已成功处理的写请求，防止网络重试造成重复数据。
  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency (
      key         TEXT NOT NULL,
      user_id     INTEGER NOT NULL,
      scope       TEXT NOT NULL,
      fingerprint TEXT,
      response    TEXT NOT NULL,
      status      INTEGER NOT NULL DEFAULT 200,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      PRIMARY KEY (key, user_id, scope)
    );
  `);
  // 兼容旧库：补 fingerprint 列（幂等请求指纹，防止同键不同内容被误回放）。
  try {
    const cols = db.prepare('PRAGMA table_info(idempotency)').all().map(c => c.name);
    if (!cols.includes('fingerprint')) db.exec('ALTER TABLE idempotency ADD COLUMN fingerprint TEXT');
  } catch (_) {}

  // 服务端会话：支持主动撤销（退出登录使 token 立即失效）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash  TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires     INTEGER NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);

  // 认证限流：按 IP 记录尝试时间与是否成功。
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_attempts (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      ip      TEXT NOT NULL,
      at      INTEGER NOT NULL,
      success INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_attempts_ip_at ON auth_attempts(ip, at);');

  // 图片归属与配额：文件名 -> 上传者 / 类型 / 大小。
  db.exec(`
    CREATE TABLE IF NOT EXISTS uploads (
      name       TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mime       TEXT NOT NULL,
      size       INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploads(user_id);');

  db.exec('CREATE INDEX IF NOT EXISTS idx_items_user ON items(user_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_todos_user ON todos(user_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_idem_created ON idempotency(created_at);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);');

  backfillUploads();
}

// 升级兼容：早期版本图片直接落盘、无归属记录。按文件名前缀 userid_ 回填。
function backfillUploads() {
  try {
    const existing = new Set(db.prepare('SELECT name FROM uploads').all().map(r => r.name));
    const insert = db.prepare('INSERT OR IGNORE INTO uploads (name, user_id, mime, size) VALUES (?, ?, ?, ?)');
    for (const name of fs.readdirSync(config.UPLOAD_DIR)) {
      if (existing.has(name)) continue;
      const m = /^(\d+)_/.exec(name);
      if (!m) continue;
      const uid = Number(m[1]);
      if (!db.prepare('SELECT id FROM users WHERE id = ?').get(uid)) continue;
      const ext = path.extname(name).slice(1).toLowerCase();
      const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext] || 'application/octet-stream';
      let size = 0;
      try { size = fs.statSync(path.join(config.UPLOAD_DIR, name)).size; } catch (_) { continue; }
      insert.run(name, uid, mime, size);
    }
  } catch (_) {}
}

function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, salt, hash] = stored.split('$');
    if (algo !== 'scrypt') return false;
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch (_) {
    return false;
  }
}

// 示例数据：写入到专用演示账号，明确标注“示例数据，非真实物品”。
function seedDemo() {
  const demoUsername = 'demo';
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(demoUsername);
  if (exists) return;

  const info = db.prepare(
    'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)'
  ).run(demoUsername, 'demo@example.local', hashPassword('demo1234'));
  const uid = Number(info.lastInsertRowid);

  const insertItem = db.prepare(`
    INSERT INTO items (user_id, name, category, quantity, location, status, note, images)
    VALUES (?, ?, ?, ?, ?, ?, ?, '[]')
  `);
  const demoItems = [
    ['示例：笔记本电脑', '数码电器', 1, '书房 书桌', '在用', '示例数据，非真实物品；用于测试增删改查'],
    ['示例：无线鼠标', '数码电器', 1, '书房 抽屉', '闲置', '示例数据，非真实物品'],
    ['示例：四件套被褥', '家居用品', 2, '卧室 衣柜', '在用', '示例数据，非真实物品'],
    ['示例：跑步鞋', '运动户外', 1, '玄关 鞋柜', '在用', '示例数据，非真实物品'],
    ['示例：身份证', '证件票据', 1, '客厅 抽屉', '在用', '示例数据，非真实物品；请勿填写真实证件号'],
    ['示例：咖啡豆 500g', '食品保健', 1, '厨房 储物柜', '在用', '示例数据，非真实物品'],
  ];
  for (const row of demoItems) insertItem.run(uid, ...row);

  const today = new Date();
  const ymd = (offset) => {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    return new Intl.DateTimeFormat('en-CA', { timeZone: config.APP_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  };
  const insertTodo = db.prepare(`
    INSERT INTO todos (user_id, title, due_date, priority, category, note)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const demoTodos = [
    ['示例：整理书房桌面', ymd(0), '高', '家庭生活', '示例任务，用于测试今日视图'],
    ['示例：提交周报', ymd(0), '中', '工作事务', '示例任务，非真实待办'],
    ['示例：预约体检', ymd(2), '低', '健康运动', '示例任务，非真实待办'],
    ['示例：购买猫粮', ymd(-1), '中', '购物采购', '示例任务，非真实待办'],
  ];
  for (const row of demoTodos) insertTodo.run(uid, ...row);
}

initSchema();
seedDemo();

module.exports = { db, hashPassword, verifyPassword };
