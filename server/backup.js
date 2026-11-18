'use strict';
// 在线一致性备份：SQLite VACUUM INTO 生成一致快照（含 WAL 已提交数据），并复制图片目录。
// 用法：node server/backup.js [输出目录]
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');
const { db } = require('./db');

const outDir = process.argv[2] || path.join(config.DATA_DIR, '..', 'backups');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(outDir, `backup-${stamp}`);

function copyDir(src, dst) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name);
    const to = path.join(dst, name);
    if (fs.statSync(from).isDirectory()) n += copyDir(from, to);
    else { fs.copyFileSync(from, to); n++; }
  }
  return n;
}

try {
  fs.mkdirSync(target, { recursive: true });
  const dbOut = path.join(target, 'app.db');
  if (fs.existsSync(dbOut)) throw new Error('备份目标已存在，拒绝覆盖: ' + dbOut);
  db.exec(`VACUUM INTO '${dbOut.replace(/'/g, "''")}'`);
  const images = copyDir(config.UPLOAD_DIR, path.join(target, 'uploads'));
  const manifest = {
    created_at: new Date().toISOString(),
    source_db: config.DB_PATH,
    images,
    note: '恢复：停服后将 app.db 与 uploads/ 放回 DATA_DIR；先保留原目录完整备份。',
  };
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('备份完成:', target);
} catch (err) {
  console.error('备份失败:', err.message);
  process.exit(1);
}
