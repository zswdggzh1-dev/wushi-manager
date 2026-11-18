'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');

const SERVER_DIR = __dirname;
// DATA_DIR 可用环境变量覆盖（Docker / 测试隔离数据库）。
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(SERVER_DIR, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'app.db');
const JWT_SECRET_PATH = path.join(DATA_DIR, 'jwt.secret');
const IMAGE_SECRET_PATH = path.join(DATA_DIR, 'image.secret');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// 持久化密钥：首次运行生成，之后复用，保证重启后 token / 图片凭证依然可校验。
function loadSecret(file) {
  if (fs.existsSync(file)) {
    const s = fs.readFileSync(file, 'utf8').trim();
    if (s) return s;
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const APP_TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Shanghai';
// Fail early on a bad time-zone setting.
new Intl.DateTimeFormat('en-CA', {timeZone: APP_TIMEZONE}).format();
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

// 允许的前端来源（CORS）。本地开发放行 localhost / 127.0.0.1 / 局域网，
// 生产环境可通过 CORS_ORIGINS 覆盖为明确域名列表。
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean);

// 认证限流：失败计数与总计数双阈值，防止暴力破解又不误伤正常多端登录。
const AUTH_RATE_FAILED_LIMIT = Number(process.env.AUTH_RATE_FAILED_LIMIT || 10);
const AUTH_RATE_TOTAL_LIMIT = Number(process.env.AUTH_RATE_TOTAL_LIMIT || 120);
const AUTH_RATE_WINDOW_MS = 10 * 60 * 1000;

// 图片：短时凭证有效期、单张上限、账号总配额。
const IMAGE_TICKET_TTL_SEC = Number(process.env.IMAGE_TICKET_TTL || 300);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 2 * 1024 * 1024);
const IMAGE_QUOTA_BYTES = Number(process.env.IMAGE_QUOTA || 100 * 1024 * 1024);

// 注册开关：首次注册后建议设为 0 并重启。
const ALLOW_REGISTRATION = (process.env.ALLOW_REGISTRATION || '1') !== '0';

// 一级分类：简洁统一，尽量四个汉字，减少嵌套。
const ITEM_CATEGORIES = ['数码电器', '家居用品', '服饰鞋包', '文具图书', '食品保健', '运动户外', '证件票据', '其他物品'];
const ITEM_STATUSES = ['在用', '闲置', '待处理', '已借出'];
const TODO_CATEGORIES = ['工作事务', '家庭生活', '学习计划', '健康运动', '购物采购', '其他事务'];
const PRIORITIES = ['高', '中', '低'];

module.exports = {
  SERVER_DIR, DATA_DIR, UPLOAD_DIR, DB_PATH,
  JWT_SECRET: loadSecret(JWT_SECRET_PATH),
  IMAGE_SECRET: loadSecret(IMAGE_SECRET_PATH),
  APP_TIMEZONE, PORT, HOST, CORS_ORIGINS,
  AUTH_RATE_FAILED_LIMIT, AUTH_RATE_TOTAL_LIMIT, AUTH_RATE_WINDOW_MS,
  IMAGE_TICKET_TTL_SEC, MAX_UPLOAD_BYTES, IMAGE_QUOTA_BYTES,
  ALLOW_REGISTRATION,
  ITEM_CATEGORIES, ITEM_STATUSES, TODO_CATEGORIES, PRIORITIES,
};
