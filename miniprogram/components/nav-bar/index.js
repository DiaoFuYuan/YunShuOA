const themeBehavior = require("../../utils/ui/themeBehavior");
const auth = require("../../utils/session/auth");

Component({
  options: {
    multipleSlots: true
  },
  behaviors: [themeBehavior],
  properties: {
    title: {
      type: String,
      value: "云枢捷联",
    },
    titleOptions: {
      type: Array,
      value: [],
    },
    titleIndex: {
      type: Number,
      value: 0,
    },
    back: {
      type: Boolean,
      value: false,
    },
    placeholder: {
      type: Boolean,
      value: true,
    },
    background: {
      type: String,
      value: "#ffffff",
    },
    color: {
      type: String,
      value: "#000000",
    },
    iconColor: {
      type: String,
      value: "black", // 'black' or 'white' to toggle filter
    },
    useHeroicons: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    statusBarHeight: 20,
    navBarHeight: 44,
    menuButtonHeight: 32,
    watermarkVisible: false,
    watermarkText: "",
    watermarkItems: [],
  },
  lifetimes: {
    attached() {
      const systemInfo = wx.getWindowInfo
        ? wx.getWindowInfo()
        : wx.getSystemInfoSync();
      const menuButtonInfo = wx.getMenuButtonBoundingClientRect();
      const statusBarHeight = systemInfo.statusBarHeight || 20;
      const menuTop =
        menuButtonInfo && menuButtonInfo.top
          ? menuButtonInfo.top
          : statusBarHeight;
      const menuHeight =
        menuButtonInfo && menuButtonInfo.height ? menuButtonInfo.height : 32;
      const navBarHeight = (menuTop - statusBarHeight) * 2 + menuHeight;

      this.setData({
        statusBarHeight,
        navBarHeight,
        menuButtonHeight: menuHeight,
      });
      this.refreshWatermark();
    },
  },
  pageLifetimes: {
    show() {
      this.refreshWatermark();
    },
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
        watermarkItems,
      });
    },
    goBack() {
      wx.navigateBack({
        delta: 1,
      });
    },
    onTitlePickerChange(e) {
      const index = Number(e.detail.value) || 0;
      const options = Array.isArray(this.data.titleOptions)
        ? this.data.titleOptions
        : [];
      const title = options[index] || "";
      this.triggerEvent("titlechange", { index, title });
    },
  },
});
