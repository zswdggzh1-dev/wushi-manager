'use strict';
// 小程序数据层契约测试：给 wx 打桩，直接驱动 utils/api.js 调用真实后台。
// 验证小程序前端与共用后台的 API 契约一致（不依赖微信运行时）。
const BASE = process.env.BASE || 'http://localhost:8787';
const store = {};
global.wx = {
  getStorageSync: (k) => store[k],
  setStorageSync: (k, v) => { store[k] = v; },
  request({ url, method, header, data, success, fail }) {
    fetch(url, { method, headers: header, body: data ? JSON.stringify(data) : undefined })
      .then(async (r) => {
        let body; try { body = await r.json(); } catch (_) { body = {}; }
        success({ statusCode: r.status, data: body });
      })
      .catch((e) => fail(e));
  },
};
require('./config').API_BASE = BASE;
const api = require('./utils/api');

let pass = 0, fail = 0; const out = [];
function ok(n, c, d) { if (c) { pass++; out.push('  PASS  ' + n); } else { fail++; out.push('  FAIL  ' + n + (d ? ' -> ' + d : '')); } }

(async () => {
  console.log('==== 小程序数据层契约测试（真实后台） ====');
  let r = await api.meta();
  ok('拉取分类配置', r.ok && r.data.item_categories.length >= 5);
  r = await api.demo();
  // 与真实 UI 流程一致：登录成功后由调用方显式写入 token
  if (r.ok) api.setToken(r.data.token);
  ok('示例账号登录写入token', r.ok && !!api.getToken());

  r = await api.summary();
  ok('概览统计', r.ok && typeof r.data.items === 'number');

  r = await api.items({ q: '', category: '', status: '' });
  ok('物品列表', r.ok && r.data.length >= 5);
  r = await api.items({ q: '示例：笔记本' });
  ok('物品搜索', r.ok && r.data.length === 1);

  r = await api.itemCreate({ name: '小程序测试物', category: '数码电器', quantity: 1, location: 'x', status: '在用', note: '契约测试', images: [] });
  ok('小程序新增物品', r.ok && r.data.id);
  const iid = r.data && r.data.id;
  r = await api.itemUpdate(iid, { name: '小程序测试物-改', category: '数码电器', quantity: 2, location: 'y', status: '闲置', note: '改', version: 1 });
  ok('小程序编辑物品', r.ok && r.data.name.includes('改'));
  r = await api.itemUpdate(iid, { name: '旧版本覆盖', version: 1 });
  ok('小程序冲突检测(409)', r.status === 409 && r.error.code === 'VERSION_CONFLICT');
  r = await api.itemBatch({ action: 'set_status', entries: [{id:iid,version:2}], value: '待处理' });
  ok('小程序批量整理', r.ok && r.data.affected === 1);
  r = await api.itemDelete(iid, 3);
  ok('小程序删除物品', r.ok);

  const today = new Intl.DateTimeFormat('en-CA', {timeZone: process.env.APP_TIMEZONE || 'Asia/Shanghai', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  r = await api.todoCreate({ title: '小程序任务', due_date: today, priority: '高', category: '工作事务', note: '' });
  ok('小程序新增任务', r.ok && r.data.id);
  const tid = r.data && r.data.id;
  r = await api.todos('today');
  ok('小程序今日视图', r.ok && r.data.some(t => t.id === tid));
  r = await api.todoComplete(tid, 1);
  ok('小程序完成任务', r.ok && r.data.completed === 1);
  r = await api.todoRestore(tid, 2);
  ok('小程序恢复任务', r.ok && r.data.completed === 0);
  r = await api.todoDelete(tid, 3);
  ok('小程序删除任务', r.ok);

  api.setToken('');
  r = await api.items({});
  ok('未登录访问被拒', r.status === 401);

  console.log(out.join('\n'));
  console.log(`\n==== 结果: ${pass} 通过 / ${fail} 失败 ====`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
