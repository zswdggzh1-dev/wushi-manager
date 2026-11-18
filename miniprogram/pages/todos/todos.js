const api = require('../../utils/api');

Page({
  data: {
    loggedIn: false, loading: true,
    view: 'today', todos: [],
    formVisible: false, editingTodo: null,
    conflict: null,
  },

  onShow() { this.bootstrap(); },

  async bootstrap() {
    let meta = getApp().globalData.meta;
    if (!meta) { await getApp().loadMeta(); }
    if (!api.getToken()) { this.setData({ loggedIn: false, loading: false }); return; }
    const me = await api.me();
    if (!me.ok) { api.setToken(''); this.setData({ loggedIn: false, loading: false }); return; }
    this.setData({ loggedIn: true });
    await this.loadTodos();
  },

  async loadTodos() {
    this.setData({ loading: true });
    const r = await api.todos(this.data.view);
    this.setData({ loading: false });
    if (r.ok) this.setData({ todos: r.data });
    else if (r.status === 401) this.setData({ loggedIn: false });
    else wx.showToast({ title: (r.error && r.error.message) || '加载失败', icon: 'none' });
  },

  onView(e) { this.setData({ view: e.currentTarget.dataset.view }, () => this.loadTodos()); },

  async toggleDone(e) {
    const id = Number(e.currentTarget.dataset.id);
    const done = e.currentTarget.dataset.done === true || e.currentTarget.dataset.done === 'true';
    const r = done ? await api.todoRestore(id) : await api.todoComplete(id);
    if (r.ok) this.loadTodos();
    else wx.showToast({ title: (r.error && r.error.message) || '操作失败', icon: 'none' });
  },

  openCreate() { this.setData({ editingTodo: null, formVisible: true }); },
  openEdit(e) {
    const id = Number(e.currentTarget.dataset.id);
    const todo = this.data.todos.find((t) => t.id === id);
    if (todo) this.setData({ editingTodo: todo, formVisible: true });
  },
  onFormClose() { this.setData({ formVisible: false }); },
  onFormSaved() { this.setData({ formVisible: false }); wx.showToast({ title: '已保存' }); this.loadTodos(); },

  onConflict(e) {
    this.setData({ formVisible: false, conflict: { local: e.detail.local, server: e.detail.server, todo: this.data.editingTodo } });
  },
  closeConflict() { this.setData({ conflict: null }); },
  useServer() { this.setData({ conflict: null }); this.loadTodos(); wx.showToast({ title: '已保留服务器版本' }); },
  async forceOverwrite() {
    const c = this.data.conflict;
    if (!c) return;
    const payload = Object.assign({}, c.local);
    payload.version = c.todo.version;
    const r = await api.todoUpdate(c.todo.id, payload);
    this.setData({ conflict: null });
    if (r.ok) { wx.showToast({ title: '已覆盖' }); this.loadTodos(); }
    else wx.showToast({ title: (r.error && r.error.message) || '覆盖失败', icon: 'none' });
  },

  removeTodo(e) {
    const id = Number(e.currentTarget.dataset.id);
    wx.showModal({
      title: '删除任务', content: '确认删除该任务？',
      success: async (res) => {
        if (!res.confirm) return;
        const r = await api.todoDelete(id);
        if (r.ok) { wx.showToast({ title: '已删除' }); this.loadTodos(); }
      },
    });
  },

  goMe() { wx.switchTab({ url: '/pages/me/me' }); },
  onPullDownRefresh() { this.loadTodos().then(() => wx.stopPullDownRefresh()); },
});
