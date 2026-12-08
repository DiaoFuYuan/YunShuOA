module.exports = Behavior({
  data: {
    theme: "blue",
  },
  methods: {
    refreshTheme() {
      const app = getApp();
      const currentTheme = app.globalData.theme || "blue";
      if (this.data.theme !== currentTheme) {
        this.setData({ theme: currentTheme });
      }
    },
  },
  lifetimes: {
    attached() {
      this.refreshTheme();
    },
  },
  pageLifetimes: {
    show() {
      this.refreshTheme();
    },
  },
});
