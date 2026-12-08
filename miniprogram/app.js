const auth = require("./utils/session/auth");
const { request } = require("./utils/network/request");

let authTimer = null;
let isStarted = false;
const nativePage = Page;

function finishPullDownRefresh() {
  if (wx.hideNavigationBarLoading) {
    wx.hideNavigationBarLoading();
  }
  if (wx.stopPullDownRefresh) {
    wx.stopPullDownRefresh();
  }
}

function triggerDefaultPageRefresh(pageInstance) {
  if (!pageInstance || typeof pageInstance !== "object") return;

  if (typeof pageInstance.onShow === "function") {
    pageInstance.onShow();
    return;
  }

  if (typeof pageInstance.onLoad === "function") {
    pageInstance.onLoad(pageInstance.options || {});
  }
}

Page = function registerPageWithPullDownRefresh(pageOptions = {}) {
  const originalOnPullDownRefresh = pageOptions.onPullDownRefresh;

  return nativePage({
    ...pageOptions,
    onPullDownRefresh(...args) {
      if (wx.showNavigationBarLoading) {
        wx.showNavigationBarLoading();
      }

      let refreshResult;

      if (typeof originalOnPullDownRefresh === "function") {
        refreshResult = originalOnPullDownRefresh.apply(this, args);
      } else {
        triggerDefaultPageRefresh(this);
      }

      if (refreshResult && typeof refreshResult.finally === "function") {
        return refreshResult.finally(finishPullDownRefresh);
      }

      // 统一兜底结束下拉刷新，兼容未显式调用 stopPullDownRefresh 的页面。
      setTimeout(finishPullDownRefresh, 800);
      return refreshResult;
    },
  });
};

function startAuthGuard() {
  if (isStarted) return;

  // 仅在已登录状态下启动心跳
  if (!auth.isLoggedIn()) return;

  isStarted = true;
  console.log("[Heartbeat] Started");

  const performPing = () => {
    if (!isStarted || !auth.isLoggedIn()) {
      stopAuthGuard();
      return;
    }

    request({
      url: "/auth/ping",
      method: "GET",
    })
      .then(() => {
        // 成功后，设置下一次定时
        if (isStarted) {
          authTimer = setTimeout(performPing, 30000);
        }
      })
      .catch((err) => {
        // 401 会在 request.js 的封装里统一处理：清理 token + 弹窗 + reLaunch 到登录页
        // 即使失败，如果不是 401，也可以尝试在 30s 后重试
        if (isStarted && err.statusCode !== 401 && err.statusCode !== 403) {
          authTimer = setTimeout(performPing, 30000);
        }
      });
  };

  // 立即执行第一次，然后进入定时循环
  performPing();
}

function stopAuthGuard() {
  if (authTimer) {
    clearTimeout(authTimer);
    authTimer = null;
    console.log("[Heartbeat] Stopped");
  }
  isStarted = false;
}

function initUpdateManager() {
  if (!wx.getUpdateManager) return;
  if (wx.canIUse && !wx.canIUse("getUpdateManager")) return;

  const updateManager = wx.getUpdateManager();

  updateManager.onCheckForUpdate((res) => {
    if (res?.hasUpdate) {
      console.log("检测到新版本，后台自动下载中...");
    }
  });

  updateManager.onUpdateReady(() => {
    wx.showModal({
      title: "版本更新",
      content: "已为您更新小程序，点击确定重启生效",
      cancelText: "稍后",
      confirmText: "确定",
      success: (res) => {
        if (res?.confirm) {
          updateManager.applyUpdate();
        }
      },
    });
  });

  updateManager.onUpdateFailed(() => {
    wx.showToast({
      title: "更新失败，请手动清理缓存重试",
      icon: "none",
    });
  });
}

App({
  onLaunch() {
    // 禁用 vConsole (防止在打包后的 App 中出现调试按钮)
    if (wx.setEnableDebug) {
      wx.setEnableDebug({
        enableDebug: false,
      });
    }

    // 初始化主题
    const theme = wx.getStorageSync("theme") || "blue";
    this.globalData.theme = theme;
    initUpdateManager();
    auth.restoreSession();
    this.globalData.userInfo = auth.getUserInfo();

    if (auth.isLoggedIn()) {
      auth.fetchMe().then((user) => {
        if (user) {
          this.globalData.userInfo = user;
          startAuthGuard(); // 登录状态下启动心跳
          return;
        }
        if (auth.isLoggedIn() && auth.getRefreshToken()) return;
        auth.clearToken();
        auth.setUserInfo(null);
        this.globalData.userInfo = null;
      });
    }
  },
  onShow() {
    console.log("App Show");
    startAuthGuard(); // 回到前台时确保心跳在运行
  },
  onHide() {
    console.log("App Hide");
    // 切后台时停止心跳以节省服务器资源和手机电量
    stopAuthGuard();
  },
  globalData: {
    userInfo: null,
    theme: "blue",
  },
  // 暴露给外部调用
  startAuthGuard,
  stopAuthGuard,
  // 切换主题
  changeTheme(themeName) {
    this.globalData.theme = themeName;
    wx.setStorageSync("theme", themeName);
    // 可以在这里触发全局通知或让页面在 onShow 自行刷新
  },
});
