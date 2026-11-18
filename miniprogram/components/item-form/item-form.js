const api = require('../../utils/api');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    item: { type: Object, value: null },
  },
  data: {
    editing: false,
    categories: [], statuses: [],
    catIndex: 0, statusIndex: 0,
    form: { name: '', category: '', quantity: 1, location: '', status: '', note: '', images: [], version: null },
    displayImages: [],
    error: '', saving: false,
    pendingSave: null,
  },
  // 将图片原始 URL 换成限时凭证地址（<image> 组件无法带鉴权头）。
  async refreshDisplayImages(images) {
    const display = await Promise.all((images || []).map((u) => api.imageSrc(u)));
    this.setData({ displayImages: display });
  },
  observers: {
    'visible, item': function (visible, item) {
      if (!visible) return;
      const meta = getApp().globalData.meta || {};
      const categories = meta.item_categories || [];
      const statuses = meta.item_statuses || [];
      const editing = !!item;
      const form = item
        ? { name: item.name, category: item.category, quantity: item.quantity, location: item.location, status: item.status, note: item.note, images: item.images || [], version: item.version }
        : { name: '', category: categories[0] || '', quantity: 1, location: '', status: statuses[0] || '', note: '', images: [], version: null };
      this.setData({
        editing, categories, statuses, form, error: '',
        catIndex: Math.max(0, categories.indexOf(form.category)),
        statusIndex: Math.max(0, statuses.indexOf(form.status)),
        pendingSave: null,
      });
      this.refreshDisplayImages(form.images);
    },
  },
  methods: {
    onClose() { this.triggerEvent('close'); },
    onField(e) { this.setData({ ['form.' + e.currentTarget.dataset.k]: e.detail.value }); },
    onCat(e) { const i = Number(e.detail.value); this.setData({ catIndex: i, 'form.category': this.data.categories[i] }); },
    onStatus(e) { const i = Number(e.detail.value); this.setData({ statusIndex: i, 'form.status': this.data.statuses[i] }); },

    addImage() {
      wx.chooseMedia({ count: 9 - this.data.form.images.length, mediaType: ['image'], sizeType: ['compressed'], sourceType: ['album', 'camera'],
        success: (res) => {
          const files = res.tempFiles || [];
          // 逐张读取并上传
          let p = Promise.resolve();
          const urls = [];
          files.forEach((f) => {
            p = p.then(() => new Promise((resolve) => {
              wx.getFileSystemManager().readFile({
                filePath: f.tempFilePath, encoding: 'base64',
                success: (r) => {
                  api.upload('data:image/jpeg;base64,' + r.data, 'jpg').then((up) => {
                    if (up.ok) urls.push(up.data.url);
                    resolve();
                  });
                },
                fail: () => resolve(),
              });
            }));
          });
          p.then(() => {
            const images = this.data.form.images.concat(urls).slice(0, 9);
            this.setData({ 'form.images': images });
            this.refreshDisplayImages(images);
          });
        },
      });
    },
    removeImage(e) {
      const i = Number(e.currentTarget.dataset.i);
      const images = this.data.form.images.slice();
      images.splice(i, 1);
      this.setData({ 'form.images': images });
      this.refreshDisplayImages(images);
    },

    async onSave() {
      const f = this.data.form;
      if (!f.name || !f.name.trim()) { this.setData({ error: '请填写名称' }); return; }
      this.setData({ error: '', saving: true });
      const payload = {
        name: f.name.trim(), category: f.category, quantity: Number(f.quantity) || 0,
        location: f.location, status: f.status, note: f.note, images: f.images,
      };
      let r;
      if (this.data.editing) {
        payload.version = f.version;
        r = await api.itemUpdate(this.data.item.id, payload);
      } else {
        r = await api.itemCreate(payload);
      }
      this.setData({ saving: false });
      if (r.ok) {
        this.triggerEvent('saved');
      } else if (r.status === 409) {
        // 冲突：交回页面弹窗处理
        this.triggerEvent('conflict', { local: payload, server: r.error && r.error.server || r.server, message: r.error && r.error.message });
      } else {
        this.setData({ error: (r.error && r.error.message) || '保存失败' });
      }
    },
  },
});
