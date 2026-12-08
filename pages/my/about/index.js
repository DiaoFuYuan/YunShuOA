const themeBehavior = require("../../../utils/ui/themeBehavior");

Page({
  behaviors: [themeBehavior],
  data: {
    version: "V2.1.0",
    team: "YunShuOA Contributors",
    date: "2025-12-27",
  },
  onLoad() {
    // 获取系统信息用于适配导航栏
    const systemInfo = wx.getSystemInfoSync();
    this.setData({
      statusBarHeight: systemInfo.statusBarHeight,
    });
  },
  onBack() {
    wx.navigateBack();
  },
});
