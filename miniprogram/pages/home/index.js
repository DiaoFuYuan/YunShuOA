const auth = require("../../utils/session/auth");
const themeBehavior = require("../../utils/ui/themeBehavior");
const noticeService = require("../../utils/network/notice");

const DEFAULT_ANNOUNCEMENT_HERO_URL = "https://static.example.com/data/img/laba.png";

Page({
  behaviors: [themeBehavior],
  data: {
    userInfo: null,
    currentDate: "",
    bentoGridItems: [
      {
        id: 1,
        title: "隐患整治分析",
        desc: "隐患状态与整治效能可视化",
        icon: "/static/home/data1.png",
        bg: "#E6F0FF",
        type: "large",
        pagePath: "/pages/home/yhzz_data/index",
      },
      {
        id: 2,
        title: "商机池",
        desc: "场景化商机质差",
        icon: "/static/home/sjgl.svg",
        color: "#4080FF",
        bg: "#E6F7FF",
        type: "small",
        pagePath: "/pages/home/sjc_data/index",
      },
      {
        id: 3,
        title: "智能工位",
        desc: "查找闲置工位",
        icon: "/static/heroicons/24/outline/briefcase-34c759.svg",
        color: "#34C759",
        bg: "#E6FFEA",
        type: "small",
        disabled: true,
      },
    ],
    quickActions: [
      {
        id: 1,
        title: "办公用品",
        icon: "/static/heroicons/24/outline/pencil-square-4080ff.svg",
        color: "#4080FF",
        bg: "#E6F7FF",
        disabled: true,
      },
      {
        id: 2,
        title: "报修申请",
        icon: "/static/heroicons/24/outline/wrench-screwdriver-ff9500.svg",
        color: "#FF9500",
        bg: "#FFF8E6",
        disabled: true,
      },
      {
        id: 3,
        title: "WIFI管理",
        icon: "/static/heroicons/24/outline/wifi-5856d6.svg",
        color: "#5856D6",
        bg: "#F2F2FF",
        disabled: true,
      },
      {
        id: 4,
        title: "更多办公",
        icon: "/static/heroicons/24/outline/squares-2x2-af52de.svg",
        color: "#AF52DE",
        bg: "#F3E6FF",
        disabled: true,
      },
    ],
    recommendServices: [
      {
        id: 1,
        title: "智能打印",
        desc: "云端文件快速打印",
        icon: "/static/heroicons/24/outline/printer-4080ff.svg",
        color: "#4080FF",
        disabled: true,
      },
      {
        id: 2,
        title: "考勤统计",
        desc: "查看本月出勤详情",
        icon: "/static/heroicons/24/outline/calendar-days-34c759.svg",
        color: "#34C759",
        disabled: true,
      },
      {
        id: 3,
        title: "办公终端维护申请",
        desc: "可维护WIN、LX系统",
        icon: "/static/heroicons/24/outline/computer-desktop-ff9500.svg",
        color: "#FF9500",
        pagePath: "/pages/home/BGWH/index",
      },
      {
        id: 4,
        title: "空间控制",
        desc: "灯光空调智能调节",
        icon: "/static/heroicons/24/outline/light-bulb-ffcc00.svg",
        color: "#FFCC00",
        disabled: true,
      },
    ],
    activeTab: 0,
    greeting: "您好",
    greetingIcon: "",
    displayName: "",
    // 通知公告
    notices: [],
    // 公告弹窗
    showAnnouncement: false,
    latestAnnouncement: null,
    announcementHeroUrl: DEFAULT_ANNOUNCEMENT_HERO_URL,
    announcementHeroFailed: false,
  },

  onShow() {
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      const tabBar = this.getTabBar();
      tabBar.setData({ value: "home", hidden: false });
      if (typeof tabBar.syncAiEntryVisibility === "function") {
        // 为什么这里显式同步：登录成功后返回 tab 页时，底栏组件的 pageLifetimes.show
        // 在当前嵌入式场景下不稳定，主动刷新可避免 AI 入口停留在登录前状态。
        tabBar.syncAiEntryVisibility();
      }
    } else {
      const tabBar = this.selectComponent("#tab-bar");
      if (tabBar) {
        tabBar.setData({ value: "home" });
        if (typeof tabBar.syncAiEntryVisibility === "function") {
          tabBar.syncAiEntryVisibility();
        }
      }
    }
    this.updateGreeting();
    this.updateDate();
    this.updateUserInfo();
    this.fetchNotices();
  },

  fetchNotices() {
    noticeService
      .getNoticeList()
      .then((list) => {
        // 1. 处理首页滚动的通知列表 (显示最新的几条启用的通知 status=0)
        const activeNotices = list
          .filter((item) => item.status === "0")
          .sort((a, b) => new Date(b.create_time) - new Date(a.create_time))
          .slice(0, 5)
          .map((item) => ({
            id: item.notice_id,
            title: item.notice_title,
          }));
        this.setData({ notices: activeNotices });
        this.checkDailyAnnouncement(list);
      })
      .catch((err) => {
        console.error("Fetch notices failed:", err);
      });
  },
  checkDailyAnnouncement(list) {
    const urgentNotices = list
      .filter(
        (item) => String(item.status) === "0" && String(item.is_urgent) === "1",
      )
      .sort((a, b) => new Date(b.create_time) - new Date(a.create_time));

    if (urgentNotices.length === 0) return;

    const latest = urgentNotices[0];

    const app = getApp();
    if (!app.globalData) app.globalData = {};
    const urgentShownMap = app.globalData.urgentShownMap || {};
    const noticeId = String(latest.notice_id || "");
    const sessionKey = `urgent_shown_${noticeId}`;

    if (!urgentShownMap[sessionKey]) {
      const title = String(latest.notice_title || "")
        .replace(/请立即查看并处理/g, "")
        .trim();
      const content = String(latest.notice_content || "")
        .replace(/请立即查看并处理/g, "")
        .trim();
      this.setData({
        showAnnouncement: true,
        latestAnnouncement: {
          id: latest.notice_id,
          title,
          content,
          isUrgent: true,
        },
        announcementHeroUrl: DEFAULT_ANNOUNCEMENT_HERO_URL,
        announcementHeroFailed: false,
      });
      urgentShownMap[sessionKey] = true;
      app.globalData.urgentShownMap = urgentShownMap;
    }
  },

  onAnnouncementHeroError() {
    this.setData({ announcementHeroFailed: true });
  },

  handleAnnouncementDetail() {
    this.setData({ showAnnouncement: false });
  },

  closeAnnouncement() {
    this.setData({ showAnnouncement: false });
  },

  updateGreeting() {
    const hour = new Date().getHours();
    let greeting = "您好";
    let greetingIcon = "☀️";

    if (hour < 6) {
      greeting = "凌晨好";
      greetingIcon = "🌑";
    } else if (hour < 9) {
      greeting = "早安";
      greetingIcon = "☀️";
    } else if (hour < 12) {
      greeting = "上午好";
      greetingIcon = "☀️";
    } else if (hour < 14) {
      greeting = "中午好";
      greetingIcon = "🌤️";
    } else if (hour < 17) {
      greeting = "下午好";
      greetingIcon = "🌤️";
    } else if (hour < 19) {
      greeting = "傍晚好";
      greetingIcon = "🌙";
    } else {
      greeting = "晚上好";
      greetingIcon = "🌙";
    }
    this.setData({ greeting, greetingIcon });
  },

  updateDate() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const date = now.getDate();
    const days = [
      "星期日",
      "星期一",
      "星期二",
      "星期三",
      "星期四",
      "星期五",
      "星期六",
    ];
    const day = days[now.getDay()];
    this.setData({
      currentDate: `${year}年${month}月${date}日 ${day}`,
    });
  },

  updateUserInfo() {
    const userInfo = auth.getUserInfo();
    const loggedIn = auth.isLoggedIn();

    // 优先使用 sys_user 表头字段：nick_name > real_name > user_name > nickname > phonenumber > phone
    const getDisplayName = (u) => {
      if (!u) return "用户";
      return (
        u.nick_name ||
        u.real_name ||
        u.user_name ||
        u.nickname ||
        u.phonenumber ||
        u.phone ||
        "用户"
      );
    };

    const displayName = loggedIn ? getDisplayName(userInfo) : "";
    this.setData({ userInfo, displayName });

    // 如果已登录，尝试获取最新的用户信息（确保字段同步）
    if (loggedIn) {
      auth.fetchMe().then((user) => {
        if (user) {
          this.setData({
            userInfo: user,
            displayName: getDisplayName(user),
          });
        }
      });
    }
  },

  async handleIconTap(e) {
    const item = e.currentTarget.dataset.item;
    if (!item) return;

    if (item.disabled) {
      // 待开放入口统一走登录提示，避免向用户暴露“未开发”状态文案；
      // 后续模块真正上线时，只需移除 disabled 即可恢复正常跳转。
      await auth.showLoginModal({
        title: "提示",
        content: "登录后才可查看，是否前往登录？",
        confirmText: "去登录",
      });
    } else if (item.pagePath) {
      wx.navigateTo({
        url: item.pagePath,
      });
    }
  },

  handleNoticeTap(e) {
    const { id } = e.currentTarget.dataset;
    wx.navigateTo({
      url: `/pages/home/notice/index?id=${id || ""}`,
    });
  },

  handleNoticeListTap() {
    wx.navigateTo({
      url: "/pages/home/notice-list/index",
    });
  },

  onTabChange(e) {
    this.setData({
      activeTab: e.currentTarget.dataset.index,
    });
  },

  /**
   * 用户点击右上角分享
   */
  onShareAppMessage() {
    return {
      title: "云枢捷联",
      path: "/pages/home/index",
    };
  },

  /**
   * 分享到朋友圈
   */
  onShareTimeline() {
    return {
      title: "云枢捷联",
      query: "",
      path: '/pages/home/index'
    };
  },
});
