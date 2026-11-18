'use strict';

// ===== 状态 =====
const S = {
  token: localStorage.getItem('wb_token') || '',
  user: null,
  meta: { item_categories: [], item_statuses: [], todo_categories: [], priorities: [] },
  items: [],
  todos: [],
  selected: new Set(),
  currentItemId: null,
  currentTodoId: null,
  currentItemVersion: null, currentTodoVersion: null,
  itemSaving: false, todoSaving: false, uploading: false,
  itemImages: [],
  todoView: 'today',
  pendingConflict: null,
  imageTickets: {}, // 图片限时凭证缓存：原始URL -> {url, expires}
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

// 图片凭证缓存：凭证 5 分钟有效，提前 30 秒过期以避免边界失效。
async function ticketUrl(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('/uploads/')) return raw || '';
  const cached = S.imageTickets[raw];
  if (cached && cached.expires > Date.now() + 30000) return cached.url;
  const r = await api('/api/image/ticket', { method: 'POST', body: { url: raw } });
  if (r.ok && r.data && r.data.url) {
    S.imageTickets[raw] = { url: r.data.url, expires: r.data.expires };
    return r.data.url;
  }
  return '';
}
// 将已渲染元素中的 data-imgsrc 替换为带凭证的图片地址。
async function applyImageTickets(root = document) {
  const nodes = $$('img[data-imgsrc]', root);
  await Promise.all(nodes.map(async (img) => {
    const u = await ticketUrl(img.dataset.imgsrc);
    if (u) img.src = u;
    else img.remove();
    delete img.dataset.imgsrc;
  }));
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2200);
}

// ===== API 封装 =====
function newIdem() { return 'web-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10); }
const reliable = createReliableWrites({
  load: () => JSON.parse(localStorage.getItem('wb_pending_writes') || '{}'),
  save: value => localStorage.setItem('wb_pending_writes', JSON.stringify(value)),
}, newIdem);
async function api(path, { method = 'GET', body, idem } = {}) {
  if (!idem && method !== 'GET' && /^\/api\/(items|todos)(?:\/|$)/.test(path)) {
    return reliable.run(S.token + '|' + method + path, body, key => api(path, {method, body, idem: key}));
  }
  const headers = { 'Content-Type': 'application/json' };
  const token = S.token;
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (idem) headers['Idempotency-Key'] = idem;
  try {
    const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    let j; try { j = await r.json(); } catch (_) { return {status: 0, ok: false, error: {message: '响应中断，请保持内容不变并重试'}}; }
    if (r.status === 401 && S.token && token === S.token) onLoggedOut('登录已失效，请重新登录');
    return { status: r.status, ...j };
  } catch (_) { return {status: 0, ok: false, error: {message: '网络中断，草稿已保留，请重试'}}; }
}

// ===== 登录 =====
async function loadMeta() {
  const r = await api('/api/meta');
  if (r.ok) {
    S.meta = r.data;
    fillSelect($('#itemFormCat'), S.meta.item_categories);
    fillSelect($('#batchValue'), S.meta.item_categories);
    fillSelect($('#itemFormStatus'), S.meta.item_statuses);
    $('#batchValue').dataset.mode = 'set_category';
    fillSelect($('#todoFormCat'), S.meta.todo_categories);
    fillSelect($('#todoFormPriority'), S.meta.priorities);
    fillFilter($('#itemCatFilter'), S.meta.item_categories, '全部分类');
    fillFilter($('#itemStatusFilter'), S.meta.item_statuses, '全部状态');
  }
}
function fillSelect(el, arr) { if (el) el.innerHTML = arr.map(v => `<option value="${v}">${v}</option>`).join(''); }
function fillFilter(el, arr, label) { if (el) el.innerHTML = `<option value="">${label}</option>` + arr.map(v => `<option value="${v}">${v}</option>`).join(''); }

function showApp(user) {
  S.user = user;
  localStorage.setItem('wb_token', S.token);
  $('#userName').textContent = user.username || '我';
  $('#authView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  switchNav('overview');
  refreshAll();
}
function onLoggedOut(msg) {
  reliable.reset();
  $$('.modal').forEach(el => el.classList.add('hidden'));
  ['itemModal','todoModal','conflictModal'].forEach(id => $('#'+id).classList.add('hidden'));
  S.pendingConflict = null; S.selected.clear();
  S.token = ''; S.user = null; S.items = []; S.todos = []; S.imageTickets = {};
  localStorage.removeItem('wb_token');
  $('#appView').classList.add('hidden');
  $('#authView').classList.remove('hidden');
  if (msg) toast(msg);
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const err = $('#loginErr'); err.textContent = '';
  const r = await api('/api/auth/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
  if (r.ok) { S.token = r.data.token; showApp(r.data.user); }
  else err.textContent = r.error?.message || '登录失败';
});
$('#registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const err = $('#registerErr'); err.textContent = '';
  const r = await api('/api/auth/register', { method: 'POST', body: { username: f.get('username'), password: f.get('password'), email: f.get('email') } });
  if (r.ok) { S.token = r.data.token; showApp(r.data.user); }
  else err.textContent = r.error?.message || '注册失败';
});
$('#demoBtn').addEventListener('click', async () => {
  const r = await api('/api/auth/demo', { method: 'POST' });
  if (r.ok) { S.token = r.data.token; showApp(r.data.user); toast('已进入示例账号：数据为演示用，请勿当真实物品'); }
  else toast(r.error?.message || '进入失败');
});
$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  onLoggedOut();
});

$$('.tab').forEach(tab => tab.addEventListener('click', () => {
  $$('.tab').forEach(t => t.classList.remove('active'));
  tab.classList.add('active');
  const reg = tab.dataset.tab === 'register';
  $('#loginForm').classList.toggle('hidden', reg);
  $('#registerForm').classList.toggle('hidden', !reg);
}));

// ===== 导航 =====
function switchNav(name) {
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === name));
  $$('.page').forEach(p => p.classList.toggle('hidden', p.id !== name));
  if (name === 'overview') loadOverview();
  if (name === 'items') loadItems();
  if (name === 'todos') loadTodos();
}
$$('.nav-btn').forEach(b => b.addEventListener('click', () => switchNav(b.dataset.nav)));
$$('[data-nav]').forEach(b => { if (!b.classList.contains('nav-btn')) b.addEventListener('click', () => switchNav(b.dataset.nav)); });

async function refreshAll() { await loadOverview(); await loadItems(); await loadTodos(); }

// ===== 概览 =====
async function loadOverview() {
  const token = S.token;
  const requestId = loadOverview.requestId = (loadOverview.requestId || 0) + 1;
  const [sum, todos] = await Promise.all([api('/api/summary'), api('/api/todos?view=today')]);
  if (token !== S.token || requestId !== loadOverview.requestId) return;
  if (sum.ok) {
    $('#statItems').textContent = sum.data.items;
    $('#statToday').textContent = sum.data.today;
    $('#statPending').textContent = sum.data.pending;
    $('#statTodos').textContent = sum.data.todos;
  }
  if (todos.ok) {
    const box = $('#overviewToday');
    box.innerHTML = todos.data.length ? todos.data.slice(0, 6).map(t => `
      <div class="todo-item">
        <div class="todo-body"><div class="todo-title">${esc(t.title)}</div>
          <div class="todo-meta"><span class="prio ${t.priority}">${t.priority}优先</span>${t.category ? `<span class="chip">${esc(t.category)}</span>` : ''}</div>
        </div>
      </div>`).join('') : '<div class="muted" style="padding:16px">今天没有待办，安排一下吧。</div>';
  }
}

// ===== 物品 =====
async function loadItems() {
  const token = S.token;
  const requestId = loadItems.requestId = (loadItems.requestId || 0) + 1;
  const q = encodeURIComponent($('#itemSearch').value.trim());
  const cat = $('#itemCatFilter').value;
  const st = $('#itemStatusFilter').value;
  const r = await api(`/api/items?q=${q}&category=${encodeURIComponent(cat)}&status=${encodeURIComponent(st)}`);
  if (token !== S.token || requestId !== loadItems.requestId) return;
  if (!r.ok) return;
  S.items = r.data;
  S.selected.clear();
  renderItems();
}
function renderItems() {
  const box = $('#itemList');
  $('#itemEmpty').classList.toggle('hidden', S.items.length > 0);
  box.innerHTML = S.items.map(it => {
    const img = it.images && it.images[0];
    return `<div class="item-card" data-id="${it.id}">
      <input type="checkbox" class="check" data-sel="${it.id}" ${S.selected.has(it.id) ? 'checked' : ''}>
      <div class="item-thumb">${img ? `<img data-imgsrc="${esc(img)}" alt="">` : '<span class="ph">📦</span>'}</div>
      <div class="item-title" style="padding-left:26px">${esc(it.name)}</div>
      <div class="item-meta">
        <span class="chip">${esc(it.category)}</span>
        <span class="chip status ${esc(it.status)}">${esc(it.status)}</span>
        <span class="chip">×${it.quantity}</span>
        ${it.location ? `<span class="chip">📍${esc(it.location)}</span>` : ''}
      </div>
      ${it.note ? `<div class="item-note">${esc(it.note)}</div>` : ''}
      <div class="item-actions">
        <button class="btn" data-edit="${it.id}">编辑</button>
        <button class="btn" data-del="${it.id}">删除</button>
      </div>
    </div>`;
  }).join('');

  $$('[data-sel]', box).forEach(c => c.addEventListener('change', () => {
    c.checked ? S.selected.add(Number(c.dataset.sel)) : S.selected.delete(Number(c.dataset.sel));
    updateBatchBar();
  }));
  $$('[data-edit]', box).forEach(b => b.addEventListener('click', () => openItemModal(S.items.find(i => i.id === Number(b.dataset.edit)))));
  $$('[data-del]', box).forEach(b => b.addEventListener('click', () => deleteItem(Number(b.dataset.del))));
  updateBatchBar();
  applyImageTickets(box);
}
function updateBatchBar() {
  $('#batchBar').classList.toggle('hidden', S.selected.size === 0);
  $('#selectAllBtn').textContent = S.selected.size === S.items.length && S.items.length ? '取消全选' : '全选';
}
$('#itemSearch').addEventListener('input', debounce(loadItems, 300));
$('#itemCatFilter').addEventListener('change', loadItems);
$('#itemStatusFilter').addEventListener('change', loadItems);
$('#selectAllBtn').addEventListener('click', () => {
  if (S.selected.size === S.items.length && S.items.length) S.selected.clear();
  else S.items.forEach(i => S.selected.add(i.id));
  renderItems();
});
$('#batchAction').addEventListener('change', (e) => {
  const a = e.target.value;
  if (a === 'set_category') fillSelect($('#batchValue'), S.meta.item_categories);
  else if (a === 'set_status') fillSelect($('#batchValue'), S.meta.item_statuses);
  else if (a === 'set_location') { $('#batchValue').innerHTML = '<option value="">点击应用后输入位置</option>'; }
  else { $('#batchValue').innerHTML = '<option value="delete">确认删除选中项</option>'; }
  $('#batchValue').dataset.mode = a;
});
$('#batchApply').addEventListener('click', async () => {
  if (!S.selected.size) return;
  const action = $('#batchAction').value;
  let value = $('#batchValue').dataset.mode === 'delete' ? 'delete' : $('#batchValue').value;
  if (action === 'delete' && !confirm(`确认删除选中的 ${S.selected.size} 件物品？此操作不可撤销。`)) return;
  if (action === 'set_location') { value = prompt('输入所选物品的新位置（留空可清空位置）'); if (value === null) return; }
  const entries = S.items.filter(x => S.selected.has(x.id)).map(x => ({id: x.id, version: x.version}));
  const r = await api('/api/items/batch', { method: 'POST', body: { action, entries, value } });
  if (r.ok) { toast(`已整理 ${r.data.affected} 件物品`); S.selected.clear(); loadItems(); }
  else toast(r.error?.message || '操作失败');
});

// 物品表单
function openItemModal(item) {
  if (S.itemSaving || S.uploading) return;
  const editing = !!item;
  S.currentItemId = editing ? item.id : null;
  S.currentItemVersion = editing ? item.version : null;
  S.itemImages = editing && item.images ? [...item.images] : [];
  $('#itemModalTitle').textContent = editing ? '编辑物品' : '新增物品';
  const f = $('#itemForm');
  f.reset();
  if (editing) {
    f.name.value = item.name; f.category.value = item.category; f.quantity.value = item.quantity;
    f.location.value = item.location; f.status.value = item.status; f.note.value = item.note;
  } else {
    f.quantity.value = 1;
  }
  renderImgPreview();
  $('#itemErr').textContent = '';
  $('#itemModal').classList.remove('hidden');
}
$('#addItemBtn').addEventListener('click', () => openItemModal(null));
$$('#itemModal .close-modal').forEach(b => b.addEventListener('click', () => { if (!S.itemSaving && !S.uploading) $('#itemModal').classList.add('hidden'); }));

$('#itemImages').addEventListener('change', async (e) => {
  if (S.uploading || S.itemSaving) return;
  S.uploading = true;
  const files = Array.from(e.target.files || []);
  for (const file of files) {
    if (S.itemImages.length >= 9) { toast('最多9张图片'); break; }
    if (file.size > 2 * 1024 * 1024) { toast('单张图片不能超过2MB'); continue; }
    let dataUrl;
    try { dataUrl = await fileToDataUrl(file); } catch (_) { toast('图片读取失败'); continue; }
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const r = await api('/api/upload', { method: 'POST', body: { data: dataUrl, ext } });
    if (r.ok) S.itemImages.push(r.data.url);
    else toast('图片上传失败：' + (r.error?.message || ''));
  }
  S.uploading = false;
  e.target.value = '';
  renderImgPreview();
});
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function renderImgPreview() {
  $('#imgPreview').innerHTML = S.itemImages.map((u, idx) => `
    <div class="thumb"><img data-imgsrc="${esc(u)}" style="width:100%;height:100%;border-radius:6px;object-fit:cover">
      <span class="rm" data-rmimg="${idx}">×</span></div>`).join('');
  $$('[data-rmimg]').forEach(el => el.addEventListener('click', () => {
    S.itemImages.splice(Number(el.dataset.rmimg), 1);
    renderImgPreview();
  }));
  applyImageTickets($('#imgPreview'));
}

$('#itemForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (S.itemSaving || S.uploading) return;
  const f = e.target;
  const body = {
    name: f.name.value.trim(), category: f.category.value, quantity: Number(f.quantity.value),
    location: f.location.value.trim(), status: f.status.value, note: f.note.value.trim(), images: S.itemImages,
  };
  if (!body.name) { $('#itemErr').textContent = '请填写名称'; return; }
  S.itemSaving = true;
  const saveButton = e.target.querySelector('[type=submit]'); if (saveButton) saveButton.disabled = true;
  let r;
  if (S.currentItemId) {
    body.version = S.currentItemVersion;
    r = await api(`/api/items/${S.currentItemId}`, { method: 'PUT', body });
  } else {
    r = await api('/api/items', { method: 'POST', body });
  }
  S.itemSaving = false; if (saveButton) saveButton.disabled = false;
  if (r.ok) {
    $('#itemModal').classList.add('hidden');
    toast(S.currentItemId ? '已保存修改' : '已新增物品');
    loadItems(); loadOverview();
  } else if (r.status === 409) {
    $('#itemModal').classList.add('hidden');
    showConflict('物品', body, r.error.message, r.server, async (forceBody) => {
      forceBody.version = S.pendingConflict.server.version;
      const rr = await api(`/api/items/${S.currentItemId}`, { method: 'PUT', body: forceBody });
      return rr;
    });
  } else {
    $('#itemErr').textContent = r.error?.message || '保存失败';
  }
});

async function deleteItem(id) {
  if (!confirm('确认删除这件物品？此操作不可撤销。')) return;
  const version = S.items.find(x => x.id === id)?.version;
  const r = await api(`/api/items/${id}`, { method: 'DELETE', body: {version} });
  if (r.ok) { toast('已删除'); loadItems(); loadOverview(); }
  else toast(r.error?.message || '删除失败');
}

// ===== 任务 =====
async function loadTodos() {
  const token = S.token;
  const requestId = loadTodos.requestId = (loadTodos.requestId || 0) + 1;
  const r = await api(`/api/todos?view=${S.todoView}`);
  if (token !== S.token || requestId !== loadTodos.requestId) return;
  if (!r.ok) return;
  S.todos = r.data;
  renderTodos();
}
function renderTodos() {
  const box = $('#todoList');
  $('#todoEmpty').classList.toggle('hidden', S.todos.length > 0);
  box.innerHTML = S.todos.map(t => `
    <div class="todo-item ${t.completed ? 'done' : ''}">
      <input type="checkbox" class="todo-check" data-todo="${t.id}" ${t.completed ? 'checked' : ''}>
      <div class="todo-body">
        <div class="todo-title">${esc(t.title)}</div>
        <div class="todo-meta">
          <span class="prio ${t.priority}">${t.priority}优先</span>
          ${t.due_date ? `<span class="chip">📅 ${t.due_date}</span>` : ''}
          ${t.category ? `<span class="chip">${esc(t.category)}</span>` : ''}
          ${t.note ? `<span class="muted">${esc(t.note)}</span>` : ''}
        </div>
      </div>
      <div class="todo-actions">
        ${t.completed
          ? `<button class="btn" data-restore="${t.id}">恢复</button>`
          : `<button class="btn" data-tedit="${t.id}">编辑</button>`}
        <button class="btn" data-tdel="${t.id}">删除</button>
      </div>
    </div>`).join('');

  $$('[data-todo]', box).forEach(c => c.addEventListener('change', async () => {
    const t = S.todos.find(x => x.id === Number(c.dataset.todo));
    const r = await api(`/api/todos/${t.id}/${c.checked ? 'complete' : 'restore'}`, { method: 'POST', body: {version: t.version} });
    if (r.ok) { loadTodos(); loadOverview(); }
    else toast(r.error?.message || '操作失败');
  }));
  $$('[data-restore]', box).forEach(b => b.addEventListener('click', async () => {
    const t = S.todos.find(x => x.id === Number(b.dataset.restore));
    if (!t) return;
    const r = await api(`/api/todos/${b.dataset.restore}/restore`, { method: 'POST', body: {version: t.version} });
    if (r.ok) { loadTodos(); loadOverview(); }
    else { toast(r.error?.message || '操作失败'); loadTodos(); }
  }));
  $$('[data-tedit]', box).forEach(b => b.addEventListener('click', () => openTodoModal(S.todos.find(t => t.id === Number(b.dataset.tedit)))));
  $$('[data-tdel]', box).forEach(b => b.addEventListener('click', async () => {
    if (!confirm('确认删除该任务？')) return;
    const t = S.todos.find(x => x.id === Number(b.dataset.tdel));
    const r = await api(`/api/todos/${t.id}`, { method: 'DELETE', body: {version: t.version} });
    if (r.ok) { loadTodos(); loadOverview(); }
    else { toast(r.error?.message || '操作失败'); loadTodos(); }
  }));
}
$$('.seg').forEach(b => b.addEventListener('click', () => {
  $$('.seg').forEach(x => x.classList.remove('active'));
  b.classList.add('active');
  S.todoView = b.dataset.view;
  loadTodos();
}));

function openTodoModal(todo) {
  if (S.todoSaving) return;
  const editing = !!todo;
  S.currentTodoId = editing ? todo.id : null;
  S.currentTodoVersion = editing ? todo.version : null;
  $('#todoModalTitle').textContent = editing ? '编辑任务' : '新增任务';
  const f = $('#todoForm'); f.reset();
  if (editing) {
    f.title.value = todo.title; f.due_date.value = todo.due_date || '';
    f.priority.value = todo.priority; f.category.value = todo.category; f.note.value = todo.note;
  }
  $('#todoErr').textContent = '';
  $('#todoModal').classList.remove('hidden');
}
$('#addTodoBtn').addEventListener('click', () => openTodoModal(null));
$$('#todoModal .close-modal').forEach(b => b.addEventListener('click', () => { if (!S.todoSaving) $('#todoModal').classList.add('hidden'); }));
$('#todoForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (S.todoSaving) return;
  const f = e.target;
  const body = { title: f.title.value.trim(), due_date: f.due_date.value, priority: f.priority.value, category: f.category.value, note: f.note.value.trim() };
  if (!body.title) { $('#todoErr').textContent = '请填写标题'; return; }
  S.todoSaving = true;
  const saveButton = e.target.querySelector('[type=submit]'); if (saveButton) saveButton.disabled = true;
  let r;
  if (S.currentTodoId) {
    body.version = S.currentTodoVersion;
    r = await api(`/api/todos/${S.currentTodoId}`, { method: 'PUT', body });
  } else {
    r = await api('/api/todos', { method: 'POST', body });
  }
  S.todoSaving = false; if (saveButton) saveButton.disabled = false;
  if (r.ok) {
    $('#todoModal').classList.add('hidden');
    toast(S.currentTodoId ? '已保存修改' : '已新增任务');
    loadTodos(); loadOverview();
  } else if (r.status === 409) {
    $('#todoModal').classList.add('hidden');
    showConflict('任务', body, r.error.message, r.server, async (forceBody) => {
      forceBody.version = S.pendingConflict.server.version;
      return await api(`/api/todos/${S.currentTodoId}`, { method: 'PUT', body: forceBody });
    });
  } else {
    $('#todoErr').textContent = r.error?.message || '保存失败';
  }
});

// ===== 冲突处理 =====
function showConflict(kind, localBody, message, server, saveFn) {
  S.pendingConflict = { kind, localBody, server, saveFn };
  $('#conflictMsg').textContent = `这条${kind}在另一台设备上被修改了。你可以查看差异后选择如何处理。`;
  const fields = kind === '物品'
    ? [['名称','name'],['分类','category'],['数量','quantity'],['位置','location'],['状态','status'],['备注','note']]
    : [['标题','title'],['日期','due_date'],['优先级','priority'],['分类','category'],['备注','note']];
  $('#conflictDiff').innerHTML = fields.map(([label, key]) =>
    `<div><strong>${label}</strong> · 本机：<b>${esc(String(localBody[key] ?? ''))}</b> ｜ 服务器：<b>${esc(String(server?.[key] ?? ''))}</b></div>`
  ).join('');
  $('#conflictModal').classList.remove('hidden');
}
function closeConflict() { $('#conflictModal').classList.add('hidden'); S.pendingConflict = null; }
$('#conflictCancel').addEventListener('click', () => {
  const kind = S.pendingConflict?.kind; closeConflict();
  if (kind) $(kind === '物品' ? '#itemModal' : '#todoModal').classList.remove('hidden');
});
$('#conflictUseServer').addEventListener('click', () => { closeConflict(); toast('已保留服务器版本'); refreshCurrent(); });
$('#conflictForce').addEventListener('click', async () => {
  const pc = S.pendingConflict; if (!pc) return;
  const button = $('#conflictForce'); if (button.disabled) return; button.disabled = true;
  const r = await pc.saveFn(pc.localBody); button.disabled = false;
  if (r.ok) { closeConflict(); toast('已保存确认的版本'); refreshCurrent(); }
  else { if (r.server) showConflict(pc.kind, pc.localBody, r.error?.message, r.server, pc.saveFn); toast(r.error?.message || '保存失败，草稿已保留'); }
});
function refreshCurrent() {
  if (!$('#items').classList.contains('hidden')) loadItems();
  else if (!$('#todos').classList.contains('hidden')) loadTodos();
  loadOverview();
}

// ===== 工具 =====
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ===== 启动 =====
(async () => {
  await loadMeta();
  if (S.token) {
    const r = await api('/api/auth/me');
    if (r.ok) showApp(r.data); else onLoggedOut();
  }
})();

// Poll only the visible list. Never refresh a draft, selection or conflict dialog.
let syncing = false;
async function autoSync() {
  if (syncing || !S.token || document.hidden || S.selected.size || S.pendingConflict || S.itemSaving || S.todoSaving || S.uploading) return;
  if (!$('#itemModal').classList.contains('hidden') || !$('#todoModal').classList.contains('hidden')) return;
  syncing = true;
  try {
    if (!$('#items').classList.contains('hidden')) await loadItems();
    else if (!$('#todos').classList.contains('hidden')) await loadTodos();
    else await loadOverview();
  } finally { syncing = false; }
}
setInterval(autoSync, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) autoSync(); });
