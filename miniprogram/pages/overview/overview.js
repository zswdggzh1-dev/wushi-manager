const api = require('../../utils/api');

Page({
  data: {
    loggedIn: false,
    username: '',
    summary: { items: 0, today: 0, pending: 0, todos: 0 },
    todayTodos: [],
  },

  onShow() {
    this.refresh(); clearInterval(this._syncTimer);
    this._syncTimer = setInterval(() => this.refresh(), 5000);
  },
  onHide() { clearInterval(this._syncTimer); },
  onUnload() { this.onHide(); },

  async refresh() {
    if (this._refreshing) return;
    this._refreshing = true;
    const token = api.getToken();
    try {
      if (!token) { this.setData({ loggedIn: false, todayTodos: [] }); return; }
      const me = await api.me();
      if (token !== api.getToken()) return;
      if (!me.ok) { if (me.status === 401) this.setData({loggedIn: false, todayTodos: []}); return; }
      this.setData({ loggedIn: true, username: me.data.username || '用户' });
      const [sum, todos] = await Promise.all([api.summary(), api.todos('today')]);
      if (token !== api.getToken()) return;
      if (sum.ok) this.setData({ summary: sum.data });
      if (todos.ok) this.setData({ todayTodos: todos.data });
    } finally { this._refreshing = false; }
  },

  goMe() { wx.switchTab({ url: '/pages/me/me' }); },
  goTodos() { wx.switchTab({ url: '/pages/todos/todos' }); },

  onPullDownRefresh() {
    this.refresh().then(() => wx.stopPullDownRefresh());
  },
});
