Component({
  properties: {
    value: {
      type: String,
      value: "home",
    },
  },
  data: {
    hidden: false,
  },
  pageLifetimes: {
    show() {
      this.syncAiEntryVisibility();
    },
  },
  methods: {
    syncAiEntryVisibility() {
      const commonTabBar = this.selectComponent("#common-tab-bar");
      if (
        commonTabBar &&
        typeof commonTabBar.syncAiEntryVisibility === "function"
      ) {
        // 为什么在包装层透传：页面通过 getTabBar() 拿到的是 custom-tab-bar，
        // 不做转发就无法触发内部真实底栏刷新登录态。
        commonTabBar.syncAiEntryVisibility();
      }
    },
  },
});
