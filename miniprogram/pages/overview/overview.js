const api = require('../../utils/api');

Page({
  data: {
    loggedIn: false,
    username: '',
    summary: { items: 0, today: 0, pending: 0, todos: 0 },
    todayTodos: [],
  },

  onShow() {
    this.refresh();
  },

  async refresh() {
    if (!api.getToken()) { this.setData({ loggedIn: false }); return; }
    const me = await api.me();
    if (!me.ok) { api.setToken(''); this.setData({ loggedIn: false }); return; }
    this.setData({ loggedIn: true, username: me.data.username || '用户' });
    const [sum, todos] = await Promise.all([api.summary(), api.todos('today')]);
    if (sum.ok) this.setData({ summary: sum.data });
    if (todos.ok) this.setData({ todayTodos: todos.data });
  },

  goMe() { wx.switchTab({ url: '/pages/me/me' }); },
  goTodos() { wx.switchTab({ url: '/pages/todos/todos' }); },

  onPullDownRefresh() {
    this.refresh().then(() => wx.stopPullDownRefresh());
  },
});
