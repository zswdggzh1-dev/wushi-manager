const api = require('../../utils/api');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    todo: { type: Object, value: null },
  },
  data: {
    editing: false,
    categories: [], priorities: [],
    catIndex: 0, prioIndex: 0,
    form: { title: '', due_date: '', priority: '中', category: '', note: '', version: null },
    error: '', saving: false,
  },
  observers: {
    'visible, todo': function (visible, todo) {
      if (!visible) return;
      const meta = getApp().globalData.meta || {};
      const categories = meta.todo_categories || [];
      const priorities = meta.priorities || [];
      const editing = !!todo;
      const form = todo
        ? { title: todo.title, due_date: todo.due_date || '', priority: todo.priority, category: todo.category, note: todo.note, version: todo.version }
        : { title: '', due_date: '', priority: priorities[1] || '中', category: categories[0] || '', note: '', version: null };
      this.setData({
        editing, categories, priorities, form, error: '',
        catIndex: Math.max(0, categories.indexOf(form.category)),
        prioIndex: Math.max(0, priorities.indexOf(form.priority)),
      });
    },
  },
  methods: {
    onClose() { if (!this.data.saving) this.triggerEvent('close'); },
    onField(e) { this.setData({ ['form.' + e.currentTarget.dataset.k]: e.detail.value }); },
    onDate(e) { this.setData({ 'form.due_date': e.detail.value }); },
    onCat(e) { const i = Number(e.detail.value); this.setData({ catIndex: i, 'form.category': this.data.categories[i] }); },
    onPrio(e) { const i = Number(e.detail.value); this.setData({ prioIndex: i, 'form.priority': this.data.priorities[i] }); },

    async onSave() {
      if (this.data.saving) return;
      const f = this.data.form;
      if (!f.title || !f.title.trim()) { this.setData({ error: '请填写标题' }); return; }
      this.setData({ error: '', saving: true });
      const payload = {
        title: f.title.trim(), due_date: f.due_date, priority: f.priority, category: f.category, note: f.note,
      };
      let r;
      if (this.data.editing) {
        payload.version = f.version;
        r = await api.todoUpdate(this.data.todo.id, payload);
      } else {
        r = await api.todoCreate(payload);
      }
      this.setData({ saving: false });
      if (r.ok) {
        this.triggerEvent('saved');
      } else if (r.status === 409) {
        this.triggerEvent('conflict', { local: payload, server: (r.error && r.error.server) || r.server, message: r.error && r.error.message });
      } else {
        this.setData({ error: (r.error && r.error.message) || '保存失败' });
      }
    },
  },
});
