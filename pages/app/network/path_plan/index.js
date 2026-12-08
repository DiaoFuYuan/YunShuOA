const themeBehavior = require("../../../../utils/ui/themeBehavior");
const { request } = require("../../../../utils/network/request");

const TENCENT_MAP_KEY_STORAGE = "tencentMapKey";

const DEFAULT_ROUTE = {
  start: "我的位置",
  startLocation: null,
  end: "",
  endLocation: null,
  stops: [],
};

function normalizePlaceResult(item, index) {
  const latitude = Number(item?.location?.lat);
  const longitude = Number(item?.location?.lng);
  const title = String(item?.title || item?.name || "").trim();
  const address = String(item?.address || "").trim();

  return {
    id: String(item?.id || `${Date.now()}_${index}`),
    title,
    address,
    latitude,
    longitude,
  };
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(String(value || ""));
  } catch (err) {
    return String(value || "");
  }
}

function normalizeRoute(route) {
  const stops = Array.isArray(route?.stops) ? route.stops : [];
  return {
    ...DEFAULT_ROUTE,
    ...route,
    start: String(route?.start || DEFAULT_ROUTE.start),
    end: String(route?.end || ""),
    stops,
  };
}

Page({
  behaviors: [themeBehavior],

  data: {
    route: { ...DEFAULT_ROUTE },
    favorites: [],
    history: [],
    nextStopId: 1,

    // 地图相关
    tencentMapKey: "",
    latitude: 30.57447,
    longitude: 104.06654,
    scale: 14,
    markers: [],

    // 搜索相关
    showSearchPanel: false,
    isSearching: false,
    searchResults: [],
    activeInput: null, // { type: 'start' | 'end' | 'stop', index?: number }

    // 路线规划结果
    polyline: [],
    transportMode: "driving", // driving | walking

    showNoGps: false,
    noGpsMessage: "",
    noGpsCanOpenSetting: false,
  },

  onChangeMode(e) {
    const { mode } = e.currentTarget.dataset;
    this.setData({ transportMode: mode });
    // 如果已经有路线，切换模式后重新规划
    if (this.data.polyline.length > 0) {
      this.onStartPlan();
    }
  },

  async onLoad(options) {
    await this.fetchMapKey();
    this.initLocation();

    const end = safeDecodeURIComponent(options?.end);
    if (end) {
      this.setData({ route: { ...this.data.route, end } });
    }
  },

  onShow() {
    if (this.data.showNoGps) {
      this.getUserLocation(true);
    }
  },

  onUnload() {
  },

  async fetchMapKey() {
    let key = String(wx.getStorageSync(TENCENT_MAP_KEY_STORAGE) || "").trim();
    if (!key) {
      try {
        const res = await request({
          url: "/config/map-key",
          method: "GET",
        });
        if (res?.statusCode === 200 && res.data?.tencent_map_key) {
          key = res.data.tencent_map_key;
          wx.setStorageSync(TENCENT_MAP_KEY_STORAGE, key);
        }
      } catch (err) {
        console.error("获取地图 Key 失败:", err);
      }
    }
    this.setData({ tencentMapKey: key });
  },

  getUserLocation(isAuto = false) {
    this.requestUserLocation(isAuto, (res) => {
      this.getLocation(res, isAuto);
    });
  },

  getLocation(locationRes, isAuto = false) {
    const applyLocation = (res) => {
      this.clearNoGpsState();
      const latitude = Number(res?.latitude);
      const longitude = Number(res?.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

      const startName = String(this.data.route?.start || "").trim();
      const shouldResetStartName = isAuto || !startName || startName === DEFAULT_ROUTE.start;

      this.setData(
        {
          latitude,
          longitude,
          ...(shouldResetStartName ? { "route.start": DEFAULT_ROUTE.start } : {}),
          "route.startLocation": { latitude, longitude },
        },
        () => {
          this.updateMarkers();
        },
      );
    };

    if (locationRes) {
      applyLocation(locationRes);
      return;
    }

    this.requestUserLocation(isAuto, applyLocation);
  },

  resolveSystemLocationState() {
    const sys = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
    const locationEnabled = sys?.locationEnabled;
    const locationAuthorized = sys?.locationAuthorized;

    if (locationEnabled === false) {
      return {
        ok: false,
        message: "请在手机系统设置中开启定位服务",
        canOpenSetting: false,
      };
    }

    if (locationAuthorized === false) {
      return {
        ok: false,
        message: "请在系统设置中允许微信使用定位",
        canOpenSetting: false,
      };
    }

    return { ok: true };
  },

  showNoGpsState(message, canOpenSetting) {
    this.setData({
      showNoGps: true,
      noGpsMessage: String(message || ""),
      noGpsCanOpenSetting: !!canOpenSetting,
    });
  },

  clearNoGpsState() {
    if (!this.data.showNoGps) return;
    this.setData({ showNoGps: false, noGpsMessage: "", noGpsCanOpenSetting: false });
  },

  handleNoGpsRetry() {
    this.getUserLocation(false);
  },

  handleOpenLocationSetting() {
    wx.openSetting({
      success: () => {
        this.getUserLocation(false);
      },
    });
  },

  requestUserLocation(isAuto, onSuccess) {
    const promptOpenSetting = () => {
      this.showNoGpsState("请在设置中允许小程序使用位置信息", true);
      if (isAuto) return;
      wx.hideLoading();
      wx.showModal({
        title: "需要定位权限",
        content: "请在设置中开启定位权限后再试",
        confirmText: "去设置",
        success: (modalRes) => {
          if (!modalRes.confirm) return;
          wx.openSetting({
            success: () => {
              this.requestUserLocation(false, onSuccess);
            },
          });
        },
      });
    };

    const ensurePrivacyAuthorized = (next) => {
      if (typeof wx.requirePrivacyAuthorize !== "function") {
        next();
        return;
      }
      wx.requirePrivacyAuthorize({
        success: () => next(),
        fail: () => {
          if (!isAuto) wx.hideLoading();
          wx.showToast({ title: "未同意隐私协议", icon: "none" });
        },
      });
    };

    const handleFail = (err) => {
      if (!isAuto) wx.hideLoading();

      const sys = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
      const platform = String(sys?.platform || "");

      const errMsg = String(err?.errMsg || "");
      const errCode = err?.errCode;

      if (platform === "devtools") {
        const content =
          "开发者工具默认不会返回真实定位，请先设置模拟位置。\n\n" +
          "操作路径：工具 → 位置模拟 → 选择/输入坐标\n\n" +
          `错误信息：${errMsg}${typeof errCode === "number" ? `（${errCode}）` : ""}`;
        wx.showModal({ title: "定位失败", content, showCancel: false });
        return;
      }

      const systemState = this.resolveSystemLocationState();
      if (systemState?.ok === false) {
        this.showNoGpsState(systemState.message, systemState.canOpenSetting);
        wx.showToast({ title: systemState.message, icon: "none" });
        return;
      }

      let msg = "定位失败";
      if (errMsg.includes("auth deny")) {
        msg = "未获得定位授权";
      } else if (errMsg.includes("system permission denied")) {
        msg = "请开启系统定位服务";
      } else if (errMsg.includes("not authorized") || errMsg.includes("authorize")) {
        msg = "未获得定位授权";
      }

      if (msg === "未获得定位授权") {
        promptOpenSetting();
        if (isAuto) return;
        return;
      }

      if (msg === "请开启系统定位服务") {
        this.showNoGpsState(msg, false);
      }

      wx.showToast({ title: msg, icon: "none" });
    };

    const getCurrentLocation = () => {
      if (!isAuto) {
        wx.showLoading({ title: "正在定位...", mask: true });
      }
      wx.getLocation({
        type: "gcj02",
        success: (res) => {
          if (!isAuto) wx.hideLoading();
          onSuccess(res);
        },
        fail: handleFail,
      });
    };

    const authorizeAndLocate = () => {
      wx.authorize({
        scope: "scope.userLocation",
        success: () => {
          getCurrentLocation();
        },
        fail: () => {
          promptOpenSetting();
        },
      });
    };

    ensurePrivacyAuthorized(() => {
      const systemState = this.resolveSystemLocationState();
      if (systemState?.ok === false) {
        if (!isAuto) wx.hideLoading();
        this.showNoGpsState(systemState.message, systemState.canOpenSetting);
        wx.showToast({ title: systemState.message, icon: "none" });
        return;
      }
      wx.getSetting({
        success: (res) => {
          const hasAuth = res?.authSetting?.["scope.userLocation"];
          if (hasAuth === true) {
            getCurrentLocation();
            return;
          }

          if (hasAuth === false) {
            promptOpenSetting();
            return;
          }

          authorizeAndLocate();
        },
        fail: (err) => {
          if (!isAuto) wx.hideLoading();
        },
      });
    });
  },

  initLocation() {
    this.getUserLocation(true);
  },

  updateMarkers() {
    const markers = [];
    const { route } = this.data;

    // 默认标记样式配置
    const baseMarker = {
      width: 28,
      height: 34,
      anchor: { x: 0.5, y: 1 }, // 锚点设在底部中心，防止标记漂移
      callout: {
        fontSize: 12,
        color: "#ffffff",
        bgColor: "rgba(0, 0, 0, 0.7)",
        padding: 4,
        borderRadius: 4,
        display: "ALWAYS",
      },
    };

    if (route.startLocation) {
      const startName = String(route.start || "").trim();
      const isMyLocation = startName === DEFAULT_ROUTE.start;
      const startLabel = isMyLocation ? DEFAULT_ROUTE.start : "起点";
      markers.push({
        ...baseMarker,
        id: 10000, // 修改 ID，避免使用 0
        latitude: route.startLocation.latitude,
        longitude: route.startLocation.longitude,
        title: startLabel,
        iconPath: "/static/map/start.svg", 
        width: 32,
        height: 32,
        anchor: { x: 0.5, y: 0.5 }, // 起点图标通常是圆点或大头针，居中更稳
        callout: {
          content: startLabel,
          color: "#ffffff",
          bgColor: "#2563eb",
          padding: 8,
          borderRadius: 8,
          display: "ALWAYS",
          fontSize: 12,
          textAlign: "center",
          borderWidth: 2,
          borderColor: "#ffffff"
        },
      });
    }

    route.stops.forEach((stop, index) => {
      if (stop.location) {
        markers.push({
          ...baseMarker,
          id: index + 1,
          latitude: stop.location.latitude,
          longitude: stop.location.longitude,
          title: `途径点${index + 1}`,
          iconPath: "/static/map/waypoint.svg",
          width: 20,
          height: 20,
          anchor: { x: 0.5, y: 0.5 }, // 途径点通常使用圆形小图标，居中锚点
          callout: { 
            ...baseMarker.callout, 
            content: `途径点 ${index + 1}`,
            bgColor: "#f59e0b",
            padding: 6,
            borderRadius: 6
          },
        });
      }
    });

    if (route.endLocation) {
      markers.push({
        ...baseMarker,
        id: 999,
        latitude: route.endLocation.latitude,
        longitude: route.endLocation.longitude,
        title: "终点",
        iconPath: "/static/map/dest.svg",
        width: 32,
        height: 32,
        callout: { 
          ...baseMarker.callout, 
          content: "终点",
          bgColor: "#ef4444",
          padding: 8,
          borderRadius: 6,
          borderWidth: 2,
          borderColor: "#ffffff"
        },
      });
    }

    this.setData({ markers });

    if (markers.length > 0) {
      const mapCtx = wx.createMapContext("pathMap");
      mapCtx.includePoints({
        points: markers,
        padding: [100, 80, 100, 80], // 增加内边距确保标记不贴边
      });
    }
  },

  onSearchFocus(e) {
    const { type, index } = e.currentTarget.dataset;
    this.setData({
      showSearchPanel: true,
      activeInput: { type, index },
      searchResults: []
    });
    
    // 如果已有内容，触发一次搜索显示建议
    let value = "";
    if (type === "start") value = this.data.route.start;
    else if (type === "end") value = this.data.route.end;
    else if (type === "stop") value = this.data.route.stops[index].value;
    
    if (value) this.doSearch(value);
  },

  onClearInput(e) {
    const { type, index } = e.currentTarget.dataset;
    if (type === "start") {
      this.setData({ "route.start": "" });
    } else if (type === "end") {
      this.setData({ "route.end": "" });
    } else if (type === "stop") {
      const stops = [...this.data.route.stops];
      stops[index].value = "";
      this.setData({ "route.stops": stops });
    }
    this.setData({ searchResults: [] });
  },

  onUseCurrentLocation() {
    this.requestUserLocation(false, (res) => {
      const item = {
        title: "我的位置",
        latitude: res.latitude,
        longitude: res.longitude,
      };
      this.onSelectLocation({
        currentTarget: {
          dataset: { item },
        },
      });
    });
  },

  onCloseSearch() {
    this.setData({ 
      showSearchPanel: false,
      searchResults: []
    });
  },

  onSearchInput(e) {
    const value = e.detail.value;
    const { type, index } = e.currentTarget.dataset;

    // 直接更新路由数据
    if (type === "start") {
      this.setData({ "route.start": value });
    } else if (type === "end") {
      this.setData({ "route.end": value });
    } else if (type === "stop") {
      const stops = [...this.data.route.stops];
      stops[index].value = value;
      this.setData({ "route.stops": stops });
    }

    if (!value.trim()) {
      this.setData({ searchResults: [] });
      return;
    }

    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.doSearch(value);
    }, 500);
  },

  async doSearch(keyword) {
    if (!this.data.tencentMapKey) {
      console.warn("未找到腾讯地图 Key，搜索功能不可用");
      return;
    }

    this.setData({ isSearching: true });
    try {
      // 微信小程序环境下，直接请求腾讯地图域名会受到合法域名限制
      // 建议通过后端代理请求，或在微信后台添加腾讯地图为合法域名
      // 这里改为尝试使用后端封装好的搜索接口（如果有），或者增加错误处理提示
      const res = await request({
        url: "/map/suggestion", // 尝试使用后端代理接口
        method: "GET",
        data: {
          keyword,
          key: this.data.tencentMapKey,
          region: "全国"
        },
      });

      // 如果后端没有代理接口，res 可能会返回 404，这里做兼容处理
      if (res?.statusCode === 200 && res.data?.status === 0) {
        const results = (res.data.data || []).map(normalizePlaceResult);
        this.setData({ searchResults: results });
        return;
      }

      // 这里显式跳过业务鉴权：腾讯地图属于外部服务，带上业务 Token 会增加泄露风险。
      const directRes = await request({
        url: "https://apis.map.qq.com/ws/place/v1/suggestion",
        method: "GET",
        data: {
          keyword,
          key: this.data.tencentMapKey,
          region: "全国",
        },
        allowUnauth: true,
        skipAuth: true,
      });

      if (directRes?.data?.status === 0) {
        const results = (directRes.data.data || []).map(normalizePlaceResult);
        this.setData({ searchResults: results });
        return;
      }

      console.error("腾讯地图 API 返回错误:", directRes?.data?.message);
      this.setData({ searchResults: [] });
    } catch (err) {
      console.error("搜索逻辑执行出错:", err);
      this.setData({ searchResults: [] });
    } finally {
      this.setData({ isSearching: false });
    }
  },

  onSelectLocation(e) {
    const item = e.currentTarget.dataset.item;
    const { activeInput } = this.data;

    if (!activeInput) return;

    const { type, index } = activeInput;
    const location = { latitude: item.latitude, longitude: item.longitude };

    if (type === "start") {
      this.setData({
        "route.start": item.title,
        "route.startLocation": location,
      });
    } else if (type === "end") {
      this.setData({
        "route.end": item.title,
        "route.endLocation": location,
      });
    } else if (type === "stop") {
      const stops = [...this.data.route.stops];
      stops[index] = { ...stops[index], value: item.title, location };
      this.setData({ "route.stops": stops });
    }

    this.setData({
      showSearchPanel: false,
      searchFocus: false,
      latitude: item.latitude,
      longitude: item.longitude,
    });

    this.updateMarkers();
  },

  async onStartPlan() {
    const { route, transportMode } = this.data;
    
    // 基础校验：必须有起点和终点坐标
    const startLoc = route.startLocation;
    const endLoc = route.endLocation;

    if (!startLoc || !endLoc || 
        !Number.isFinite(startLoc.latitude) || !Number.isFinite(startLoc.longitude) ||
        !Number.isFinite(endLoc.latitude) || !Number.isFinite(endLoc.longitude)) {
      wx.showToast({ title: "请选择有效的起点和终点", icon: "none" });
      return;
    }

    this.setData({ polyline: [] });
    wx.showLoading({ title: "正在规划路线..." });

    try {
      // 自动优化途径点顺序 (就近原则)
      let optimizedStops = [];
      if (Array.isArray(route.stops) && route.stops.length > 0) {
        const validStops = route.stops.filter((s) => 
          s.location && 
          Number.isFinite(s.location.latitude) && 
          Number.isFinite(s.location.longitude)
        );

        if (validStops.length > 1) {
          // 贪心算法：从起点开始，每次寻找最近的下一个点
          let currentPos = startLoc;
          const unvisited = [...validStops];
          
          while (unvisited.length > 0) {
            let nearestIdx = -1;
            let minDistance = Infinity;

            for (let i = 0; i < unvisited.length; i += 1) {
              const dist = this.calculateDistance(currentPos, unvisited[i].location);
              if (dist < minDistance) {
                minDistance = dist;
                nearestIdx = i;
              }
            }

            if (nearestIdx !== -1) {
              const nextStop = unvisited.splice(nearestIdx, 1)[0];
              optimizedStops.push(nextStop);
              currentPos = nextStop.location;
            }
          }
          
          // 更新界面上的途径点顺序，让用户看到优化结果
          this.setData({ "route.stops": optimizedStops });
        } else {
          optimizedStops = validStops;
        }
      }

      const from = `${startLoc.latitude},${startLoc.longitude}`;
      const to = `${endLoc.latitude},${endLoc.longitude}`;
      
      // 处理途径点 (仅驾车支持多途径点)
      let waypoints = "";
      if (transportMode === "driving" && optimizedStops.length > 0) {
        waypoints = optimizedStops
          .map((s) => `${s.location.latitude},${s.location.longitude}`)
          .join(";");
      }

      let apiUrl = "https://apis.map.qq.com/ws/direction/v1/driving";
      if (transportMode === "walking") {
        apiUrl = "https://apis.map.qq.com/ws/direction/v1/walking";
      } else if (transportMode === "bicycling") {
        apiUrl = "https://apis.map.qq.com/ws/direction/v1/bicycling";
      }

      const requestData = {
        from,
        to,
        key: this.data.tencentMapKey,
      };

      // 只有在 waypoints 不为空时才加入参数
      if (waypoints) {
        requestData.waypoints = waypoints;
      }

      // 这里显式跳过业务鉴权：外部地图服务只需要路线参数，不应透传内部登录态。
      const res = await request({
        url: apiUrl,
        method: "GET",
        data: requestData,
        allowUnauth: true,
        skipAuth: true,
      });

      if (res.data?.status === 0) {
        const result = res.data.result;
        const routeData = result.routes[0];
        const polylinePoints = [];
        const coors = routeData.polyline;

        // 腾讯地图坐标解压算法
        for (let i = 2; i < coors.length; i += 1) {
          coors[i] = coors[i - 2] + coors[i] / 1000000;
        }

        for (let i = 0; i < coors.length; i += 2) {
          polylinePoints.push({
            latitude: coors[i],
            longitude: coors[i + 1],
          });
        }

        this.setData({
          polyline: [
            {
              points: polylinePoints,
              color: "#2979FF",
              width: 6,
              arrowLine: true,
              borderColor: "#ffffff",
              borderWidth: 1,
            },
          ],
        });

        // 调整视野以包含整条路线
        const mapCtx = wx.createMapContext("pathMap");
        mapCtx.includePoints({
          points: polylinePoints,
          padding: [100, 60, 100, 60],
        });

        wx.showToast({ title: "路线规划成功", icon: "success" });
      } else {
        wx.showToast({ title: res.data?.message || "路线规划失败", icon: "none" });
      }
    } catch (err) {
      console.error("规划逻辑错误:", err);
      wx.showToast({ title: "网络请求失败", icon: "none" });
    } finally {
      wx.hideLoading();
    }
  },

  // 开始导航
  onStartNavigation() {
    const { route } = this.data;

    if (!route.startLocation || !route.endLocation) {
      wx.showToast({ title: "请先规划路线", icon: "none" });
      return;
    }

    // 确定导航目标点
    // 由于微信 openLocation 仅支持单个终点，我们将导航到“下一个”目标
    // 逻辑：如果有途径点且未到达，导航到第一个途径点；否则导航到终点
    let target = null;
    let targetName = "";

    if (Array.isArray(route.stops) && route.stops.length > 0) {
      const validStops = route.stops.filter((s) => s.location);
      if (validStops.length > 0) {
        // 这里默认导航到优化后的第一个途径点
        target = validStops[0].location;
        targetName = validStops[0].value || "途径点 1";
      }
    }

    if (!target) {
      target = route.endLocation;
      targetName = route.end || "终点";
    }

    if (!target || !Number.isFinite(target.latitude) || !Number.isFinite(target.longitude)) {
      wx.showToast({ title: "目标位置无效", icon: "none" });
      return;
    }

    wx.openLocation({
      latitude: target.latitude,
      longitude: target.longitude,
      name: targetName,
      address: targetName,
      scale: 18,
      fail: (err) => {
        console.error("唤起导航失败:", err);
        wx.showToast({ title: "导航唤起失败", icon: "none" });
      }
    });
  },

  // 计算两点间的球面距离 (单位: km)
  calculateDistance(p1, p2) {
    const R = 6371;
    const dLat = ((p2.latitude - p1.latitude) * Math.PI) / 180;
    const dLon = ((p2.longitude - p1.longitude) * Math.PI) / 180;
    const lat1 = (p1.latitude * Math.PI) / 180;
    const lat2 = (p2.latitude * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: "/pages/app/index" });
  },

  onRouteReset() {
    this.setData({
      route: { ...DEFAULT_ROUTE },
      nextStopId: 1,
      markers: [],
      polyline: []
    }, () => {
      this.initLocation();
    });
  },

  onRouteSwap() {
    const { route } = this.data;
    this.setData({
      "route.start": route.end,
      "route.startLocation": route.endLocation,
      "route.end": route.start,
      "route.endLocation": route.startLocation,
    }, () => {
      this.updateMarkers();
    });
  },

  onAddStop() {
    const route = this.data.route;
    const stops = [...route.stops];
    const nextStopId = this.data.nextStopId;
    
    stops.push({
      id: nextStopId,
      value: "",
      location: null
    });
    
    this.setData({
      "route.stops": stops,
      nextStopId: nextStopId + 1
    });
  },

  onRemoveStop(e) {
    const index = e.currentTarget.dataset.index;
    const stops = [...this.data.route.stops];
    stops.splice(index, 1);
    this.setData({ "route.stops": stops }, () => {
      this.updateMarkers();
    });
  },

  onPickFavorite(e) {
    const item = e?.currentTarget?.dataset?.item;
    const name = String(item?.name || "").trim();
    if (!name) return;

    const route = normalizeRoute(this.data.route);
    this.setData({ route: { ...route, end: name } });
  },

  onPickHistory(e) {
    const item = e?.currentTarget?.dataset?.item;
    const name = String(item?.name || "").trim();
    if (!name) return;

    const route = normalizeRoute(this.data.route);
    this.setData({ route: { ...route, end: name } });
  },

  onClearHistory() {
    this.setData({ history: [] });
  },
});
