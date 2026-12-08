Page({
  data: {
    navBarHeight: 0,
    theme: "default",
    cards: [
      {
        id: 1,
        title: "DICT项目",
        count: 0,
        desc: "需求工单|支撑工单",
        status: "active",
        icon: "/static/heroicons/24/outline/document-text-007aff.svg",
        color: "#007aff",
        layout: "tall",
      },
      {
        id: 2,
        title: "支撑工单",
        count: 0,
        desc: "故障处理|技术支持",
        status: "active",
        icon: "/static/heroicons/24/outline/lifebuoy-34c759.svg",
        color: "#34c759",
        layout: "normal",
      },
      {
        id: 3,
        title: "需求审批",
        count: 5,
        desc: "待办审批|已办审批",
        status: "active",
        icon: "/static/heroicons/24/outline/clipboard-document-check-ff9500.svg",
        color: "#ff9500",
        layout: "wide",
      },
      {
        id: 4,
        title: "资源申请",
        status: "pending",
        desc: "云资源|网络资源",
        icon: "/static/heroicons/24/outline/server-stack-af52de.svg",
        color: "#af52de",
        layout: "normal",
      },
      {
        id: 5,
        title: "周报日报",
        status: "pending",
        desc: "工作汇报|进度跟踪",
        icon: "/static/heroicons/24/outline/calendar-days-ff2d55.svg",
        color: "#ff2d55",
        layout: "normal",
      },
      {
        id: 6,
        title: "消息通知",
        status: "pending",
        desc: "系统消息|预警通知",
        icon: "/static/heroicons/24/outline/bell-5856d6.svg",
        color: "#5856d6",
        layout: "normal",
      },
    ],
  },
  onLoad() {
    // 页面加载
    const systemInfo = wx.getSystemInfoSync();
    const menuButtonInfo = wx.getMenuButtonBoundingClientRect();
    const barHeight = systemInfo.statusBarHeight;
    const navBarHeight =
      menuButtonInfo.bottom + (menuButtonInfo.top - barHeight);

    // 获取全局主题配置
    const app = getApp();
    const theme = app.globalData.theme || "default";

    this.setData({
      navBarHeight,
      theme,
    });
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: "/pages/my/index",
    });
  },
  onShow() {
    const app = getApp();
    if (app.globalData.theme && app.globalData.theme !== this.data.theme) {
      this.setData({ theme: app.globalData.theme });
    }
  },

  onCardTap(e) {
    const item = e.currentTarget.dataset.item;
    if (item.status === "active") {
      // 跳转到DICT工单列表，并选中“我的工单”tab
      wx.navigateTo({
        url: "/pages/app/yw/YHZZ/YHZZ_store/index?tab=5",
      });
    } else {
      wx.showToast({ title: "功能开发中", icon: "none" });
    }
  },
});
