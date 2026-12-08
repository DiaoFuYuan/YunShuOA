Page({
  data: {
    url: '',
    originalUrl: '',
    title: '网页',
  },

  onLoad(options) {
    const rawUrl = options && options.url;
    const rawTitle = options && options.title;
    const originalUrl = rawUrl ? decodeURIComponent(String(rawUrl)) : '';
    const safeUrl = originalUrl ? originalUrl.split('#')[0] : '';
    const title = rawTitle ? decodeURIComponent(String(rawTitle)) : '网页';
    this.setData({ url: safeUrl, originalUrl, title });
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: '/pages/app/index',
    });
  },

  handleWebviewError() {
    const url = this.data.originalUrl || this.data.url;
    wx.showModal({
      title: '无法打开该页面',
      content: '可能未配置业务域名或页面被限制。可先复制链接在浏览器打开。',
      confirmText: '复制链接',
      cancelText: '返回',
      success: (res) => {
        if (res.confirm && url) {
          wx.setClipboardData({
            data: url,
            success: () => {
              wx.showToast({
                title: '链接已复制',
                icon: 'none',
              });
            },
          });
          return;
        }
        this.handleBack();
      },
    });
  },
});
