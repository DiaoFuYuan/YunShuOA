const themeBehavior = require('../../../utils/ui/themeBehavior');

Page({
  behaviors: [themeBehavior],
  data: {
    contact: '',
    content: '',
    darkMode: false,
    showToast: false,
    isFocused: false
  },
  
  onShow() {
    const darkMode = wx.getStorageSync('darkMode') || false;
    this.setData({ darkMode });
    
    if (darkMode) {
      wx.setNavigationBarColor({
        frontColor: '#ffffff',
        backgroundColor: '#1C1C1E'
      });
    } else {
      wx.setNavigationBarColor({
        frontColor: '#000000',
        backgroundColor: '#F2F2F7'
      });
    }
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/my/index' });
  },

  onContactInput(e) {
    this.setData({ contact: e.detail.value });
  },

  onContentInput(e) {
    this.setData({ content: e.detail.value });
  },

  onFocus() {
    this.setData({ isFocused: true });
  },

  onBlur() {
    this.setData({ isFocused: false });
  },

  submitFeedback() {
    if (!this.data.content.trim()) return;

    this.setData({ showToast: true });
    setTimeout(() => {
      this.setData({ showToast: false });
      wx.navigateBack();
    }, 2000);
  }
});
