const api = require('../../utils/api');

Page({
  data: {
    loggedIn: false, loading: true,
    view: 'today', todos: [],
    formVisible: false, editingTodo: null,
    conflict: null,
  },

  onShow() {
    this._visible = true; this.bootstrap(); clearInterval(this._syncTimer);
    this._syncTimer = setInterval(() => {
      if (this._visible && api.getToken() && !this.data.formVisible && !this.data.conflict && !this._mutating && !this.data.loading) this.loadTodos();
    }, 5000);
  },
  onHide() { this._visible = false; clearInterval(this._syncTimer); },
  onUnload() { this.onHide(); },

  async bootstrap() {
    let meta = getApp().globalData.meta;
    if (!meta) { await getApp().loadMeta(); }
    if (!api.getToken()) { this.setData({ loggedIn: false, loading: false }); return; }
    const me = await api.me();
    if (!me.ok) { if (me.status === 401) this.setData({loggedIn: false, loading: false}); return; }
    this.setData({ loggedIn: true });
    await this.loadTodos();
  },

  async loadTodos() {
    const requestId = this._loadId = (this._loadId || 0) + 1;
    const token = api.getToken();
    this.setData({ loading: true });
    const r = await api.todos(this.data.view);
    if (requestId !== this._loadId || token !== api.getToken() || !this._visible) return;
    this.setData({ loading: false });
    if (r.ok) this.setData({ todos: r.data });
    else if (r.status === 401) this.setData({ loggedIn: false });
    else wx.showToast({ title: (r.error && r.error.message) || '加载失败', icon: 'none' });
  },

  onView(e) { this.setData({ view: e.currentTarget.dataset.view }, () => this.loadTodos()); },

  async toggleDone(e) {
    const id = Number(e.currentTarget.dataset.id);
    const done = [true, 'true', 1, '1'].includes(e.currentTarget.dataset.done);
    if (this._mutating) return;
    const todo = this.data.todos.find(x => x.id === id);
    if (!todo) return; this._mutating = true;
    const r = done ? await api.todoRestore(id, todo.version) : await api.todoComplete(id, todo.version);
    this._mutating = false;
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
  closeConflict() {
    const c = this.data.conflict; if (!c || this._mutating) return;
    this.setData({editingTodo: {...this.data.editingTodo, ...c.local}, conflict: null, formVisible: true});
  },
  useServer() { if (this._mutating) return; this.setData({ conflict: null }); this.loadTodos(); wx.showToast({ title: '已保留服务器版本' }); },
  async forceOverwrite() {
    const c = this.data.conflict;
    if (!c || !c.server || this._mutating) return;
    this._mutating = true;
    const payload = Object.assign({}, c.local);
    payload.version = c.server.version;
    const r = await api.todoUpdate(c.todo.id, payload);
    this._mutating = false;
    if (r.ok) { this.setData({conflict: null}); wx.showToast({title: '已保存'}); this.loadTodos(); }
    else { if (r.server) this.setData({'conflict.server': r.server}); wx.showToast({title: (r.error && r.error.message) || '保存失败，草稿已保留', icon: 'none'}); }
  },

  removeTodo(e) {
    const id = Number(e.currentTarget.dataset.id);
    const todo = this.data.todos.find(x => x.id === id);
    if (!todo) return;
    wx.showModal({
      title: '删除任务', content: '确认删除该任务？',
      success: async (res) => {
        if (!res.confirm) return;
        const r = await api.todoDelete(id, todo.version);
        if (r.ok) { wx.showToast({ title: '已删除' }); this.loadTodos(); }
        else wx.showToast({title: r.error && r.error.message || '删除失败', icon: 'none'});
      },
    });
  },

  goMe() { wx.switchTab({ url: '/pages/me/me' }); },
  onPullDownRefresh() { this.loadTodos().then(() => wx.stopPullDownRefresh()); },
});
