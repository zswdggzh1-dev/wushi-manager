const api = require('../../utils/api');

Page({
  data: {
    user: null,
    tab: 'login',
    loginUsername: '', loginPassword: '', loginError: '',
    regUsername: '', regEmail: '', regPassword: '', regError: '',
    loading: false,
  },

  onShow() {
    this.checkSession();
  },

  async checkSession() {
    if (!api.getToken()) { this.setData({ user: null }); return; }
    const r = await api.me();
    if (r.ok && r.data) this.setData({ user: r.data });
    else { api.setToken(''); this.setData({ user: null }); }
  },

  switchTab(e) { this.setData({ tab: e.currentTarget.dataset.tab, loginError: '', regError: '' }); },
  onLoginUser(e) { this.setData({ loginUsername: e.detail.value }); },
  onLoginPass(e) { this.setData({ loginPassword: e.detail.value }); },
  onRegUser(e) { this.setData({ regUsername: e.detail.value }); },
  onRegEmail(e) { this.setData({ regEmail: e.detail.value }); },
  onRegPass(e) { this.setData({ regPassword: e.detail.value }); },

  async doLogin() {
    const { loginUsername, loginPassword } = this.data;
    if (!loginUsername || !loginPassword) { this.setData({ loginError: '请填写账号和密码' }); return; }
    this.setData({ loading: true, loginError: '' });
    const r = await api.login(loginUsername, loginPassword);
    this.setData({ loading: false });
    if (r.ok) { api.setToken(r.data.token); this.setData({ user: r.data.user, loginPassword: '' }); wx.showToast({ title: '登录成功' }); }
    else this.setData({ loginError: (r.error && r.error.message) || '登录失败' });
  },

  async doRegister() {
    const { regUsername, regEmail, regPassword } = this.data;
    if (!regUsername || !regPassword) { this.setData({ regError: '请填写账号和密码' }); return; }
    this.setData({ loading: true, regError: '' });
    const r = await api.register(regUsername, regPassword, regEmail);
    this.setData({ loading: false });
    if (r.ok) { api.setToken(r.data.token); this.setData({ user: r.data.user, regPassword: '' }); wx.showToast({ title: '注册成功' }); }
    else this.setData({ regError: (r.error && r.error.message) || '注册失败' });
  },

  async doDemo() {
    this.setData({ loading: true });
    const r = await api.demo();
    this.setData({ loading: false });
    if (r.ok) {
      api.setToken(r.data.token);
      this.setData({ user: r.data.user });
      wx.showToast({ title: '示例账号', icon: 'none' });
    } else {
      wx.showToast({ title: (r.error && r.error.message) || '进入失败', icon: 'none' });
    }
  },

  async logout() {
    try { await api.logout(); } catch (_) {}
    api.clearImageTickets();
    api.setToken('');
    this.setData({ user: null });
    wx.showToast({ title: '已退出' });
  },

  goOverview() { wx.switchTab({ url: '/pages/overview/overview' }); },
});
