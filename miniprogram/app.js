const api = require('./utils/api');

App({
    globalData: {
        meta: null,
        demoNotice: '示例数据仅用于功能测试，不代表真实物品与任务。'
    },

    onLaunch() {
        this.loadMeta();
    },

    // 拉取分类配置（公开接口），供各页面表单使用
    loadMeta() {
        return api.meta().then((r) => {
            if (r.ok) {
                this.globalData.meta = r.data;
                this.globalData.demoNotice = r.data.demo_notice || this.globalData.demoNotice;
            }
            return r;
        });
    },

    // 登录失效时跳转“我的”页重新登录
    onAuthLost() {
        wx.showToast({ title: '请先登录', icon: 'none' });
    }
});
