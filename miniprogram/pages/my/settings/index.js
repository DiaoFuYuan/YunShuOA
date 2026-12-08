const themeBehavior = require('../../../utils/ui/themeBehavior');
const auth = require('../../../utils/session/auth');

Page({
  behaviors: [themeBehavior],
  data: {
    darkMode: false,
    darkModeValue: 'system', // system, light, dark
    darkModeLabel: '跟随系统',
    accentColor: '#2979ff',
    notificationsEnabled: true,
    cacheSize: '2.3MB',
    userInfo: {
      avatar: '/static/heroicons/24/outline/user-64748b.svg',
      name: '张三',
      phone: '138****8888'
    },
    version: 'v1.0.0'
  },

  onShow() {
    this.syncThemeAccent();
    // Read dark mode setting
    const mode = wx.getStorageSync('darkModeValue') || 'system';
    this.updateDarkModeState(mode);
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/my/index' });
  },

  syncThemeAccent() {
    const app = getApp();
    const theme = (app && app.globalData && app.globalData.theme) || 'blue';
    const accentColor = this.getAccentColorByTheme(theme);
    this.setData({ accentColor });
  },

  getAccentColorByTheme(theme) {
    const themeColors = {
      blue: '#2979ff',
      green: '#19be6b',
      red: '#ff3b30',
      orange: '#ff9500',
      purple: '#7000ff',
      dark: '#333333',
    };

    return themeColors[theme] || '#2979ff';
  },

  updateDarkModeState(mode) {
    let isDark = false;
    let label = '跟随系统';
    
    if (mode === 'system') {
      const sysInfo = wx.getSystemInfoSync();
      isDark = sysInfo.theme === 'dark';
      label = '跟随系统';
    } else if (mode === 'dark') {
      isDark = true;
      label = '深色';
    } else {
      isDark = false;
      label = '浅色';
    }

    this.setData({
      darkModeValue: mode,
      darkModeLabel: label,
      darkMode: isDark
    });
    
    // Save to storage
    wx.setStorageSync('darkModeValue', mode);
    wx.setStorageSync('darkMode', isDark);

    // Update Nav Bar
    if (isDark) {
      wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: '#1C1C1E' });
    } else {
      wx.setNavigationBarColor({ frontColor: '#000000', backgroundColor: '#F2F2F7' });
    }
  },

  toggleNotifications(e) {
    this.setData({ notificationsEnabled: e.detail.value });
  },

  showDarkModeOptions() {
    wx.showActionSheet({
      itemList: ['跟随系统', '浅色', '深色'],
      success: (res) => {
        const modes = ['system', 'light', 'dark'];
        const selected = modes[res.tapIndex];
        this.updateDarkModeState(selected);
        this.syncThemeAccent();
        
        // Need to reload to apply theme changes immediately if strictly relying on behavior
        // But here we set data `darkMode`, so view updates.
      }
    });
  },

  clearCache() {
    this.setData({ cacheSize: '0KB' });
    this.showCustomToast('缓存已清理');
  },

  showCustomToast(msg) {
    this.setData({ toastMsg: msg, showToast: true });
    setTimeout(() => {
      this.setData({ showToast: false });
    }, 2000);
  },

  handleLogout() {
    wx.showModal({
      title: '提示',
      content: '确定要退出登录吗？',
      confirmColor: '#2B86F8',
      cancelColor: '#86868B',
      success: (res) => {
        if (res.confirm) {
          auth.logout();
          wx.reLaunch({ url: '/pages/login/index' });
        }
      }
    });
  }
});
