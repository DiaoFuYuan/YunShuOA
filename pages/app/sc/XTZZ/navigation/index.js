const auth = require("../../../../../utils/session/auth");
const { navigationOwner, parseNavigationTarget } = require("../../../../../utils/map/mobileMapNavigation");

Page({
  data: { name: "任务点位", modeName: "驾车", opening: false, returnReady: false, error: "" },
  onLoad(options) {
    try {
      this._target = parseNavigationTarget(options);
      this.setData({ name: this._target.name, modeName: this._target.mode === "walking" ? "步行" : "驾车" });
    } catch (error) { this._loadError = error.message; }
  },
  onShow() {
    this._visible = true;
    if (this._returnFromLocation) {
      // iOS 在微信位置页、地图 App 选择器和外部地图之间可能多次触发 onShow/onHide。
      // 成功打开位置页后永不在生命周期里自动退页，避免任何一次短暂 onShow 中断系统交接。
      this.setData({ opening: false, returnReady: true });
    }
    else if (this._ready && this._target && !this._returning) void this.openNavigation();
  },
  onReady() {
    this._ready = true;
    if (this._loadError) this.finishWithError(this._loadError);
    else if (this._target) void this.openNavigation();
  },
  onHide() {
    if (this._nativeOpening) {
      this._returnFromLocation = true;
    }
    this.invalidate();
  },
  onUnload() { this.invalidate(); },
  invalidate() {
    this._visible = false;
    this._version = (this._version || 0) + 1;
    this._opening = false;
  },
  async openNavigation() {
    if (!this._target || this._opening || !this._visible) return;
    this._opening = true;
    const version = this._version = (this._version || 0) + 1;
    this.setData({ opening: true, returnReady: false, error: "" });
    const active = () => this._visible && version === this._version;
    try {
      if (!auth.isLoggedIn()) throw new Error("登录已失效，请返回地图重新登录");
      const user = await auth.fetchMe();
      if (!active()) return;
      if (!auth.isLoggedIn()) throw new Error("登录已失效，请返回地图重新登录");
      if (!user) throw new Error("暂时无法核验登录状态，请检查网络后重试");
      if (navigationOwner(user) !== this._target.owner
        || navigationOwner(auth.getUserInfo()) !== this._target.owner) throw new Error("登录状态已变化，请返回地图重新选择点位");
      // 地名由已加载高德 JS API 的 H5 解析后随目标坐标传入。
      // 原生页不再拿 JS API Key 请求 Web 服务接口；地名失败也不能阻断坐标导航。
      const suppliedName = String(this._target.name || "").trim();
      const placeName = suppliedName && suppliedName !== "地图选点" ? suppliedName : "目标位置";
      this._nativeOpening = true;
      wx.openLocation({ latitude: this._target.latitude, longitude: this._target.longitude,
        name: placeName, scale: 18,
        fail: (error) => {
          if (!active()) return;
          const detail = String(error?.errMsg || error?.errCode || "").slice(0, 180);
          this.finishWithError(/cancel/i.test(detail) ? "已取消导航" : "无法打开微信位置页，请检查微信版本后重试", detail);
        },
        complete: () => { if (active()) { this._opening = false; this.setData({ opening: false }); } },
      });
    } catch (error) {
      if (active()) this.finishWithError(error.message || "暂时无法打开导航");
    }
  },
  finishWithError(message, detail = "") {
    this._opening = false;
    this.setData({ opening: false, returnReady: true, error: detail && detail !== message ? `${message}\n${detail}` : message });
    wx.showToast({ title: message, icon: "none", duration: 3000 });
  },
  returnToMap() {
    if (this._returning) return;
    this._returning = true;
    this.invalidate();
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: "/pages/app/sc/XTZZ/index" }) });
  },
});
