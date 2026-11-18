const api = require('../../utils/api');

Page({
  data: {
    loggedIn: false, loading: true,
    items: [],
    keyword: '', categories: [], statuses: [], catIndex: 0, statusIndex: 0,
    formVisible: false, editingItem: null,
    conflict: null,
  },

  onShow() { this.bootstrap(); },

  async bootstrap() {
    let meta = getApp().globalData.meta;
    if (!meta) { await getApp().loadMeta(); meta = getApp().globalData.meta; }
    const categories = ['全部分类'].concat((meta && meta.item_categories) || []);
    const statuses = ['全部状态'].concat((meta && meta.item_statuses) || []);
    this.setData({ categories, statuses });

    if (!api.getToken()) { this.setData({ loggedIn: false, loading: false }); return; }
    const me = await api.me();
    if (!me.ok) { api.setToken(''); this.setData({ loggedIn: false, loading: false }); return; }
    this.setData({ loggedIn: true });
    await this.loadItems();
  },

  async loadItems() {
    this.setData({ loading: true });
    const params = { q: this.data.keyword.trim() };
    if (this.data.catIndex > 0) params.category = this.data.categories[this.data.catIndex];
    if (this.data.statusIndex > 0) params.status = this.data.statuses[this.data.statusIndex];
    const r = await api.items(params);
    this.setData({ loading: false });
    if (r.ok) {
      const items = r.data;
      await Promise.all(items.map(async (it) => {
        if (it.images && it.images.length) {
          it.displayImage = await api.imageSrc(it.images[0]);
        } else {
          it.displayImage = '';
        }
      }));
      this.setData({ items });
    }
    else if (r.status === 401) this.setData({ loggedIn: false });
    else wx.showToast({ title: (r.error && r.error.message) || '加载失败', icon: 'none' });
  },

  onSearch(e) { this.setData({ keyword: e.detail.value }); },
  onCat(e) { this.setData({ catIndex: Number(e.detail.value) }, () => this.loadItems()); },
  onStatus(e) { this.setData({ statusIndex: Number(e.detail.value) }, () => this.loadItems()); },

  openCreate() { this.setData({ editingItem: null, formVisible: true }); },
  openEdit(e) {
    const id = Number(e.currentTarget.dataset.id);
    const item = this.data.items.find((i) => i.id === id);
    if (item) this.setData({ editingItem: item, formVisible: true });
  },
  onFormClose() { this.setData({ formVisible: false }); },
  onFormSaved() { this.setData({ formVisible: false }); wx.showToast({ title: '已保存' }); this.loadItems(); },

  onConflict(e) {
    this.setData({ formVisible: false, conflict: { local: e.detail.local, server: e.detail.server, item: this.data.editingItem } });
  },
  closeConflict() { this.setData({ conflict: null }); },
  useServer() { this.setData({ conflict: null }); this.loadItems(); wx.showToast({ title: '已保留服务器版本' }); },
  async forceOverwrite() {
    const c = this.data.conflict;
    if (!c) return;
    const payload = Object.assign({}, c.local);
    payload.version = c.item.version;
    const r = await api.itemUpdate(c.item.id, payload);
    this.setData({ conflict: null });
    if (r.ok) { wx.showToast({ title: '已覆盖' }); this.loadItems(); }
    else wx.showToast({ title: (r.error && r.error.message) || '覆盖失败', icon: 'none' });
  },

  removeItem(e) {
    const id = Number(e.currentTarget.dataset.id);
    wx.showModal({
      title: '删除物品', content: '确认删除这件物品？不可撤销。',
      success: async (res) => {
        if (!res.confirm) return;
        const r = await api.itemDelete(id);
        if (r.ok) { wx.showToast({ title: '已删除' }); this.loadItems(); }
        else wx.showToast({ title: (r.error && r.error.message) || '删除失败', icon: 'none' });
      },
    });
  },

  goMe() { wx.switchTab({ url: '/pages/me/me' }); },
  onPullDownRefresh() { this.loadItems().then(() => wx.stopPullDownRefresh()); },
});
