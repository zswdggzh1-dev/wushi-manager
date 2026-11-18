'use strict';
// 小程序本地确定性校验：JSON 严格性、页面四件套、组件引用、app.json 一致性。
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
let pass = 0, fail = 0;
const out = [];
function ok(n, c, d) { if (c) { pass++; out.push('  PASS  ' + n); } else { fail++; out.push('  FAIL  ' + n + (d ? ' -> ' + d : '')); } }
function readJSON(f) {
  try { return { data: JSON.parse(fs.readFileSync(f, 'utf8')), err: null }; }
  catch (e) { return { data: null, err: e.message }; }
}

// 1. 所有 JSON 严格合法
function walk(dir, acc = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (e.name === 'node_modules' || e.name === 'miniprogram_npm' || e.name === '.workbuddy') return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (e.name.endsWith('.json')) acc.push(full);
  });
  return acc;
}
const jsons = walk(ROOT);
jsons.forEach((f) => {
  const r = readJSON(f);
  ok('JSON合法 ' + path.relative(ROOT, f), !r.err, r.err);
});

// 2. app.json 关键配置
const app = readJSON(path.join(ROOT, 'app.json')).data || {};
ok('pages 非空', Array.isArray(app.pages) && app.pages.length > 0);
ok('lazyCodeLoading=requiredComponents', app.lazyCodeLoading === 'requiredComponents');
ok('tabBar 存在且 2-5 项', app.tabBar && app.tabBar.list && app.tabBar.list.length >= 2 && app.tabBar.list.length <= 5);

// 3. 每个页面四件套(.js/.wxml)齐全 + json 声明页在 pages 中
(app.pages || []).forEach((p) => {
  ok('页面JS存在 ' + p, fs.existsSync(path.join(ROOT, p + '.js')));
  ok('页面WXML存在 ' + p, fs.existsSync(path.join(ROOT, p + '.wxml')));
  ok('页面JSON存在 ' + p, fs.existsSync(path.join(ROOT, p + '.json')));
});
(app.tabBar && app.tabBar.list || []).forEach((t) => {
  ok('tabBar页已在pages ' + t.pagePath, (app.pages || []).includes(t.pagePath));
});

// 4. usingComponents 引用文件存在
function scanComponents(dir, acc = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (['node_modules','miniprogram_npm','.workbuddy'].includes(e.name)) return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) scanComponents(full, acc);
    else if (e.name.endsWith('.json')) {
      const r = readJSON(full);
      if (r.data && r.data.usingComponents) {
        Object.entries(r.data.usingComponents).forEach(([name, rel]) => {
          const target = path.resolve(path.dirname(full), rel);
          acc.push({ from: path.relative(ROOT, full), name, target, exists: fs.existsSync(target + '.js') && fs.existsSync(target + '.wxml') });
        });
      }
    }
  });
  return acc;
}
scanComponents(ROOT).forEach((c) => ok(`组件引用 ${c.name} @ ${c.from}`, c.exists, c.target));

// 5. WXML 中禁止浏览器残留
function walkExt(dir, ext, acc = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (['node_modules','miniprogram_npm','.workbuddy'].includes(e.name)) return;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkExt(full, ext, acc);
    else if (e.name.endsWith(ext)) acc.push(full);
  });
  return acc;
}
const wxmls = walkExt(ROOT, '.wxml');
wxmls.forEach((f) => {
  const txt = fs.readFileSync(f, 'utf8');
  const bad = /<(div|span|html|body)\b|window\.|document\.|localStorage/.test(txt);
  ok('WXML无浏览器残留 ' + path.relative(ROOT, f), !bad);
});

console.log('==== 小程序本地校验 ====');
console.log(out.join('\n'));
console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 ====`);
process.exit(fail ? 1 : 0);
