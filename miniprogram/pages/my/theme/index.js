const app = getApp();
const themeBehavior = require("../../../utils/ui/themeBehavior");

Page({
  behaviors: [themeBehavior],
  data: {
    darkMode: false,
    showToast: false,
    themes: [
      { name: "blue", label: "商务蓝", color: "#2979ff" },
      { name: "green", label: "清新绿", color: "#19be6b" },
      { name: "red", label: "活力红", color: "#ff3b30" },
      { name: "orange", label: "温暖橙", color: "#ff9500" },
      { name: "purple", label: "优雅紫", color: "#7000ff" },
      { name: "dark", label: "深邃黑", color: "#333333" },
    ],
  },

  onShow() {
    const darkMode = wx.getStorageSync('darkMode') || false;
    this.setData({ darkMode });

    if (darkMode) {
      wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: '#1C1C1E' });
    } else {
      wx.setNavigationBarColor({ frontColor: '#000000', backgroundColor: '#F2F2F7' });
    }
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: '/pages/my/index',
    });
  },

  selectTheme(e) {
    const theme = e.currentTarget.dataset.theme;
    app.changeTheme(theme);
    this.refreshTheme(); // 立即更新当前页面主题

    this.setData({ showToast: true });
    setTimeout(() => {
      this.setData({ showToast: false });
    }, 2000);
  },
});
