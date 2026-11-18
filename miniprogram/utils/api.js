// 统一 API 封装：复用网页版同一套后台，wx.request + token + 幂等键。
const { API_BASE } = require('../config');

function getToken() {
  return wx.getStorageSync('wb_token') || '';
}
function setToken(t) {
  if (getToken() !== (t || '')) { clearImageTickets(); reliable.reset(); }
  wx.setStorageSync('wb_token', t || '');
}
function newIdem() {
  return 'mp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
}

const reliable = require('./reliability')({
  load: () => wx.getStorageSync('wb_pending_writes') || {},
  save: value => wx.setStorageSync('wb_pending_writes', value),
}, newIdem);

function request(path, options = {}) {
  const { method = 'GET', data, idem, auth = true } = options;
  if (!idem && method !== 'GET' && /^\/api\/(items|todos)(?:\/|$)/.test(path)) {
    return reliable.run(getToken() + '|' + method + path, data, key => request(path, { ...options, idem: key }));
  }
  const header = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = getToken();
    if (token) header['Authorization'] = 'Bearer ' + token;
  }
  if (idem) header['Idempotency-Key'] = idem;
  return new Promise((resolve) => {
    wx.request({
      url: API_BASE + path,
      method,
      header,
      data: data || undefined,
      timeout: 15000,
      success(res) {
        const body = res.data || {};
        if (res.statusCode === 401 && auth) {
          setToken('');
        }
        resolve({ status: res.statusCode, ok: !!body.ok, data: body.data, error: body.error, server: body.server });
      },
      fail(err) {
        resolve({ status: 0, ok: false, error: { code: 'NETWORK', message: '网络异常，请检查后台地址与网络' } });
      },
    });
  });
}

const api = {
  getToken, setToken, newIdem, request,
  meta: () => request('/api/meta', { auth: false }),
  login: (username, password) => request('/api/auth/login', { method: 'POST', data: { username, password }, auth: false }),
  register: (username, password, email) => request('/api/auth/register', { method: 'POST', data: { username, password, email }, auth: false }),
  demo: () => request('/api/auth/demo', { method: 'POST', auth: false }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  me: () => request('/api/auth/me'),
  summary: () => request('/api/summary'),
  items: (params) => request('/api/items' + buildQuery(params)),
  itemCreate: (data) => request('/api/items', { method: 'POST', data }),
  itemUpdate: (id, data) => request('/api/items/' + id, { method: 'PUT', data }),
  itemDelete: (id, version) => request('/api/items/' + id, { method: 'DELETE', data: { version } }),
  itemBatch: (data) => request('/api/items/batch', { method: 'POST', data }),
  todos: (view) => request('/api/todos' + (view ? '?view=' + view : '')),
  todoCreate: (data) => request('/api/todos', { method: 'POST', data }),
  todoUpdate: (id, data) => request('/api/todos/' + id, { method: 'PUT', data }),
  todoDelete: (id, version) => request('/api/todos/' + id, { method: 'DELETE', data: { version } }),
  todoComplete: (id, version) => request('/api/todos/' + id + '/complete', { method: 'POST', data: { version } }),
  todoRestore: (id, version) => request('/api/todos/' + id + '/restore', { method: 'POST', data: { version } }),
  upload: (dataUrl, ext) => request('/api/upload', { method: 'POST', data: { data: dataUrl, ext } }),
  imageTicket: (url) => request('/api/image/ticket', { method: 'POST', data: { url } }),
};

// 图片地址统一换成限时凭证：小程序 <image> 组件无法携带 Authorization 头。
const ticketCache = {};
function imageSrc(raw) {
  if (!raw || typeof raw !== 'string' || raw.indexOf('/uploads/') !== 0) return Promise.resolve(raw || '');
  const hit = ticketCache[raw];
  if (hit && hit.expires > Date.now() + 30000) return Promise.resolve(hit.url);
  return api.imageTicket(raw).then((r) => {
    if (r.ok && r.data && r.data.url) {
      ticketCache[raw] = { url: API_BASE + r.data.url, expires: r.data.expires };
      return ticketCache[raw].url;
    }
    return '';
  });
}
function clearImageTickets() {
  Object.keys(ticketCache).forEach((k) => delete ticketCache[k]);
}

api.imageSrc = imageSrc;
api.clearImageTickets = clearImageTickets;

function buildQuery(params) {
  if (!params) return '';
  const parts = [];
  Object.keys(params).forEach((k) => {
    if (params[k] !== '' && params[k] != null) {
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    }
  });
  return parts.length ? '?' + parts.join('&') : '';
}

module.exports = api;
