const auth = require("../../../../utils/session/auth");
const { startMobileMapTracking } = require("../../../../utils/map/mobileMapTracking");
const { startMobileMapLocationRefresh } = require("../../../../utils/map/mobileMapLocationRefresh");
const {
  MOBILE_MAP_DEVTOOLS_URL,
  buildMobileMapUrl,
  buildMobileMapLocationUpdate,
  getMobileMapLocation,
  getMobileMapUrl,
  ensureMobileMapLogin,
} = require("../../../../utils/map/mobileMap");

Page({
  data: {
    mapUrl: "",
    mapBaseUrl: "",
    loading: false,
    errorMessage: "",
    loginRequired: true,
    statusBarHeight: 20,
    navigationBarHeight: 44,
  },

  onLoad() {
    const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const menuButton = wx.getMenuButtonBoundingClientRect?.() || null;
    const statusBarHeight = windowInfo?.statusBarHeight || 20;
    const menuTop = menuButton?.top || statusBarHeight + 6;
    const menuHeight = menuButton?.height || 32;
    this.setData({
      statusBarHeight,
      navigationBarHeight: (menuTop - statusBarHeight) * 2 + menuHeight,
    });
  },

  onShow() {
    this._pageHidden = false;
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ hidden: true });
    }
    if (this.resumeMap()) return Promise.resolve();
    return this.loadMap();
  },

  onHide() {
    this._pageHidden = true;
    this.stopTracking();
    this._loadVersion = (this._loadVersion || 0) + 1;
    // 保留当前 web-view，避免原生导航往返时丢失缩放、选点和路线状态。
    // 离开期间停止定位和迟到回调；同一登录会话返回时只恢复前台同步。
    if (this.data.loading) this.setData({ loading: false });
  },

  onUnload() {
    this._pageHidden = true;
    this.clearMapSession();
    this._loadVersion = (this._loadVersion || 0) + 1;
  },

  resumeMap() {
    const token = auth.getToken() || "";
    if (!this.data.mapUrl || this.data.loading || !auth.isLoggedIn() || !token
      || token !== this._mapSessionToken || this.data.mapBaseUrl !== getMobileMapUrl()) return false;
    this._mapToken = token;
    this.startTracking();
    return true;
  },

  async loadMap() {
    if (this.data.loading) return;
    this.clearMapSession();
    const version = this._loadVersion = (this._loadVersion || 0) + 1;
    const baseUrl = getMobileMapUrl();
    this.setData({ loading: true, errorMessage: "", mapUrl: "", loginRequired: !auth.isLoggedIn() });
    if (!(await ensureMobileMapLogin(auth))) {
      if (version === this._loadVersion) this.setData({ loading: false, loginRequired: true });
      return;
    }
    if (version !== this._loadVersion) return;
    // 复用小程序请求链核验会话，过期时由 request.js 刷新，再交接最新凭证。
    const user = await auth.fetchMe();
    if (version !== this._loadVersion) return;
    const token = auth.getToken() || "";
    if (!user || !token) {
      this.setData({
        loading: false,
        loginRequired: !token,
        errorMessage: token ? "暂时无法核验登录状态，请检查网络后重试" : "",
      });
      return;
    }
    // 预备原生降级通道；H5 首选高德，原生坐标仅在高德失败后用于显示。
    const location = await getMobileMapLocation();
    if (version !== this._loadVersion) return;
    if (!auth.isLoggedIn() || auth.getToken() !== token) {
      this.setData({ loading: false, loginRequired: !auth.isLoggedIn(), errorMessage: "登录状态已变化，请重新进入地图" });
      return;
    }
    this._mapToken = token;
    this._mapSessionToken = token;
    this._locationChannel = `${Date.now()}-${version}-${Math.random().toString(36).slice(2)}`;
    this._locationSequence = 0;
    this.setData({
      mapUrl: buildMobileMapUrl(token, baseUrl, location, this._locationChannel),
      mapBaseUrl: baseUrl,
      loading: false,
      loginRequired: false,
    });
  },

  stopTracking() {
    this._locationRefresh?.stop(); this._locationRefresh = null;
    this._stopTracking?.(); this._stopTracking = null; this._mapToken = '';
  },

  clearMapSession() {
    this.stopTracking();
    this._mapSessionToken = "";
  },

  handleMapLoad() {
    this.startTracking();
  },

  handleBack() {
    wx.switchTab({
      url: "/pages/app/index",
      fail: () => wx.showToast({ title: "返回应用页失败", icon: "none" }),
    });
  },

  startTracking() {
    if (this._stopTracking || !this._mapToken || !this.data.mapUrl || this.data.loading) return;
    const version = this._loadVersion;
    const publish = location => {
      if (version !== this._loadVersion || !this.data.mapUrl) return;
      if (!auth.isLoggedIn() || auth.getToken() !== this._mapToken) {
        this.clearMapSession(); this._loadVersion += 1;
        this.setData({ mapUrl: '', loginRequired: true, loading: false }); return;
      }
      this.setData({ mapUrl: buildMobileMapLocationUpdate(this.data.mapBaseUrl, this._locationChannel, ++this._locationSequence, location) });
    };
    this._locationRefresh = startMobileMapLocationRefresh(getMobileMapLocation, publish);
    this._stopTracking = startMobileMapTracking(location => {
      this._locationRefresh?.observe(location); publish(location);
    }, errorMessage => publish({ error: true, errorMessage, timestamp: Date.now() }));
  },

  handleMapError() {
    if (this._pageHidden) return;
    this.clearMapSession();
    const isLocal = this.data.mapBaseUrl === MOBILE_MAP_DEVTOOLS_URL;
    wx.showModal({
      title: "地图暂时无法打开",
      content: isLocal
        ? "请确认电脑上的地图服务已启动（端口 5173），并在开发者工具中关闭本地域名校验。"
        : "请检查网络、地图服务部署及小程序业务域名配置。",
      showCancel: false,
      confirmText: "我知道了",
      confirmColor: "#2979ff",
    });
  },
});
