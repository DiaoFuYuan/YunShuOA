const auth = require("../../utils/session/auth");

Component({
  options: {
    multipleSlots: true
  },
  properties: {
    title: {
      type: String,
      value: ''
    },
    titleAlign: {
      type: String,
      value: 'center'
    },
    useTitleSlot: {
      type: Boolean,
      value: false
    },
    backgroundColor: {
      type: String,
      value: 'rgba(249, 250, 251, 0.9)'
    },
    titleColor: {
      type: String,
      value: '#111827'
    },
    iconColor: {
      type: String,
      value: '#4b5563'
    },
    useHeroicons: {
      type: Boolean,
      value: false
    },
    backBtnBg: {
      type: String,
      value: '#fff'
    },
    showBack: {
      type: Boolean,
      value: true
    },
    showAvatar: {
      type: Boolean,
      value: true
    },
    avatarUrl: {
      type: String,
      value: ''
    }
  },
  data: {
    statusBarHeight: 20,
    rightPadding: 20,
    titleBarHeight: 44,
    watermarkVisible: false,
    watermarkText: "",
    watermarkItems: []
  },
  lifetimes: {
    attached() {
      const systemInfo = wx.getSystemInfoSync();
      const menuButtonInfo = wx.getMenuButtonBoundingClientRect?.() || null;

      // 计算胶囊按钮相对于顶部的距离
      // titleBarHeight = (胶囊底部 - 状态栏高度) + (胶囊顶部 - 状态栏高度)
      // 这样可以确保标题栏高度能够完美包裹胶囊按钮，并增加一些垂直内边距
      let titleBarHeight = 44; // 默认高度
      if (menuButtonInfo) {
        const { bottom, top } = menuButtonInfo;
        const { statusBarHeight } = systemInfo;
        titleBarHeight = (bottom - statusBarHeight) + (top - statusBarHeight);
        // 在胶囊高度的基础上再增加 8px 以获得更好的视觉效果（“高一点”）
        titleBarHeight += 8;
      }

      const screenWidth = systemInfo?.screenWidth || 375;
      const rightPadding = menuButtonInfo?.left
        ? Math.max(12, screenWidth - menuButtonInfo.left + 12)
        : 20;

      this.setData({
        statusBarHeight: systemInfo.statusBarHeight || 20,
        titleBarHeight,
        rightPadding
      });
      this.refreshWatermark();
    }
  },
  pageLifetimes: {
    show() {
      this.refreshWatermark();
    }
  },
  methods: {
    refreshWatermark() {
      const app = getApp?.();
      const userInfo =
        app?.globalData?.userInfo || auth.getUserInfo() || wx.getStorageSync("userInfo") || null;
      const name = userInfo?.real_name || userInfo?.nick_name || userInfo?.user_name || userInfo?.nickname || "";
      const phone = userInfo?.phonenumber || userInfo?.phone || "";
      const watermarkText = [name, phone].filter(Boolean).join(" ");

      if (!watermarkText && auth.isLoggedIn() && !this.watermarkFetchInFlight) {
        this.watermarkFetchInFlight = true;
        auth.fetchMe().finally(() => {
          this.watermarkFetchInFlight = false;
          this.refreshWatermark();
        });
        return;
      }
      const fixedPositions = [
        { top: 15, left: 25 }, // 左1
        { top: 28, left: 75 }, // 右1
        { top: 41, left: 25 }, // 左2
        { top: 54, left: 75 }, // 右2
        { top: 67, left: 25 }, // 左3
        { top: 80, left: 75 } // 右3
      ];
      const watermarkItems = watermarkText
        ? fixedPositions.map((pos) => {
          const opacity = 0.08 + Math.random() * 0.04;
          return {
            style: `top:${pos.top}%;left:${pos.left}%;transform:translate(-50%,-50%) rotate(-20deg);opacity:${opacity.toFixed(2)};`
          };
        })
        : [];
      this.setData({
        watermarkVisible: Boolean(watermarkText),
        watermarkText,
        watermarkItems
      });
    },
    onBack() {
      this.triggerEvent('back');
    },
    onAvatarTap() {
      this.triggerEvent('avatartap');
    }
  }
});
