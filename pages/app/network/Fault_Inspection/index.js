const themeBehavior = require("../../../../utils/ui/themeBehavior");
const { request } = require("../../../../utils/network/request");

// 搜索结果内存缓存，减少重复 API 调用
const searchCache = new Map();

const PLAN_CACHE_STORAGE = "faultInspectionPlanCache_v2";
const PLAN_CACHE_TTL = 24 * 60 * 60 * 1000;

const TENCENT_MAP_KEY_STORAGE = "tencentMapKey";

const DEFAULT_POI = {
  name: "我的位置",
  tag: "当前位置",
  subTag: "正在获取地址...",
  distance: "0m",
};

function normalizePlaceResult(item, index) {
  const latitude = Number(item?.location?.lat);
  const longitude = Number(item?.location?.lng);
  const title = String(item?.title || item?.name || "").trim();
  const address = String(item?.address || "").trim();
  const category = String(item?.category || "").trim();
  const distance = Number(item?.distance);

  return {
    id: String(item?.id || `${index + 1}`),
    title,
    address,
    category,
    latitude: Number.isFinite(latitude) ? latitude : NaN,
    longitude: Number.isFinite(longitude) ? longitude : NaN,
    distance: Number.isFinite(distance) ? distance : NaN,
  };
}

function formatDistance(meters) {
  if (!Number.isFinite(meters) || meters < 0) return "--";
  if (meters < 1000) return `${Math.round(meters)}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h${m}min`;
}

function normalizeDurationSeconds(duration, distanceMeters) {
  const raw = Number(duration);
  if (!Number.isFinite(raw) || raw < 0) return NaN;
  if (raw === 0) return 0;

  const dist = Number(distanceMeters);
  if (!Number.isFinite(dist) || dist <= 0) return raw;

  if (raw <= 60 && dist >= 500) return raw * 60;

  const metersPerSecond = dist / raw;
  if (metersPerSecond > 60) return raw * 60;
  return raw;
}

function normalizePlanLegs(legs) {
  if (!Array.isArray(legs)) return [];
  return legs.map((leg) => {
    const distance = Number(leg?.distance);
    const durationSeconds = normalizeDurationSeconds(leg?.duration, distance);

    const next = { ...leg };
    if (Number.isFinite(distance)) next.distance = distance;
    if (Number.isFinite(durationSeconds)) next.duration = durationSeconds;

    const finalDistance = Number(next.distance);
    const finalDuration = Number(next.duration);
    next.distanceText = formatDistance(finalDistance);
    next.durationText = formatDuration(finalDuration);
    return next;
  });
}

function decodeTencentPolyline(coors) {
  if (!Array.isArray(coors) || coors.length < 4) return [];
  const points = [];
  const arr = [...coors];
  for (let i = 2; i < arr.length; i += 1) {
    arr[i] = arr[i - 2] + arr[i] / 1000000;
  }
  for (let i = 0; i < arr.length; i += 2) {
    points.push({ latitude: arr[i], longitude: arr[i + 1] });
  }
  return points;
}

function pickBestRoute(routes) {
  if (!Array.isArray(routes) || routes.length === 0) return null;
  let best = routes[0];
  for (let i = 1; i < routes.length; i += 1) {
    const current = routes[i];
    const bestDuration = Number(best?.duration);
    const currentDuration = Number(current?.duration);
    const bestDistance = Number(best?.distance);
    const currentDistance = Number(current?.distance);

    const durationBetter =
      Number.isFinite(currentDuration) &&
      (!Number.isFinite(bestDuration) || currentDuration < bestDuration);
    const durationSame =
      Number.isFinite(currentDuration) &&
      Number.isFinite(bestDuration) &&
      currentDuration === bestDuration;
    const distanceBetter =
      durationSame &&
      Number.isFinite(currentDistance) &&
      (!Number.isFinite(bestDistance) || currentDistance < bestDistance);

    if (durationBetter || distanceBetter) best = current;
  }
  return best;
}

function getNow() {
  return Date.now();
}

function normalizeErrorText(err) {
  if (!err) return "";
  if (typeof err === "string") return err;
  if (err instanceof Error) return String(err.message || "");
  return String(err?.errMsg || err?.message || "");
}

function getPlanErrorText(err) {
  const raw = normalizeErrorText(err).trim();
  if (!raw) return "规划失败";
  if (raw === "NO_TENCENT_KEY") return "未获取到腾讯地图Key";

  const lower = raw.toLowerCase();
  if (lower.includes("url not in domain list") || lower.includes("domain list")) {
    return "请配置 request 合法域名 apis.map.qq.com";
  }
  if (lower.includes("timeout")) return "请求超时，请重试";
  if (lower.includes("ssl") || lower.includes("handshake")) {
    return "网络异常（SSL），请稍后重试";
  }

  const normalized = raw.replace(/^error:\s*/i, "").trim();
  if (!normalized) return "规划失败";
  if (normalized.length > 20) return "规划失败";
  return normalized;
}

Page({
  behaviors: [themeBehavior],

  data: {
    tencentMapKey: "",
    latitude: 30.57447,
    longitude: 104.06654,
    scale: 12, // 调整初始缩放级别以适应 5km 半径
    markers: [],
    circles: [], // 新增圆形区域数据
    polyline: [],

    activeAssetType: "",
    assetResults: [],
    lastSearchType: "",
    planEnabled: false,
    selectedAssetIds: [],
    selectedAssetMap: {},
    selectedCount: 0,
    planStatus: "idle",
    planLegs: [],
    planCollapsed: false,
    planStops: [],
    planResultReady: false,
    currentLegIndex: -1,
    pendingLegIndex: -1,
    planHistory: [],
    currentPlanKey: "",
    planSearchKeyword: "",
    planFilteredResults: [],
    address: "",
    hasLocation: false,
    showNoGps: false,
    noGpsMessage: "",
    noGpsCanOpenSetting: false,
    showSettings: false,
    searchKeyword: "",
    showSearchPanel: false,
    isSearching: false,
    searchResults: [],
    poi: { ...DEFAULT_POI },
    scanRadius: 5000, // 默认 5km
    radiusOptions: [
      { label: "2KM", value: 2000 },
      { label: "3KM", value: 3000 },
      { label: "5KM", value: 5000 },
    ],
  },

  noop() {
  },

  updatePlanFilteredResults() {
    const keyword = String(this.data.planSearchKeyword || "").trim().toLowerCase();
    const list = Array.isArray(this.data.assetResults) ? this.data.assetResults : [];

    if (!keyword) {
      this.setData({ planFilteredResults: list });
      return;
    }

    const filtered = list.filter((item) => {
      const title = String(item?.title || "").toLowerCase();
      const address = String(item?.address || item?.subTag || "").toLowerCase();
      return title.includes(keyword) || address.includes(keyword);
    });

    this.setData({ planFilteredResults: filtered });
  },

  onPlanSearchInput(e) {
    const value = String(e?.detail?.value || "");
    this.setData({ planSearchKeyword: value }, () => {
      this.updatePlanFilteredResults();
    });
  },

  clearPlanSearch() {
    this.setData({ planSearchKeyword: "" }, () => {
      this.updatePlanFilteredResults();
    });
  },

  createAssetMarkers(type, assets, options = {}) {
    const selectedAssetMap = options.selectedAssetMap || this.data.selectedAssetMap || {};
    const planEnabled = typeof options.planEnabled === "boolean" ? options.planEnabled : this.data.planEnabled;
    const showBadge = !!planEnabled;

    const visibleAssets = planEnabled
      ? assets.filter((item) => !!selectedAssetMap[Number(item?.id)])
      : assets;

    return visibleAssets.map((item) => {
      const id = Number(item.id);
      const selected = !!selectedAssetMap[id];
      const marker = {
        id,
        latitude: item.latitude,
        longitude: item.longitude,
        title: item.title,
        iconPath: type === "room" ? "/static/map/jifang.svg" : "/static/map/jizhan.svg",
        width: 20,
        height: 20,
        anchor: { x: 0.5, y: 0.5 },
        callout: {
          content: `${item.title}\n距离: ${item.distanceText}`,
          padding: 8,
          borderRadius: 10,
          display: "ALWAYS",
          fontSize: 11,
          color: "#ffffff",
          bgColor: "#2563eb",
          borderWidth: 2,
          borderColor: "#ffffff",
          textAlign: "center",
        },
      };

      if (showBadge) {
        marker.label = {
          content: selected ? "●" : "○",
          color: selected ? "#22c55e" : "#94a3b8",
          fontSize: 12,
          x: -14,
          y: -30,
        };
      }

      return marker;
    });
  },

  async onLoad() {
    // 优先从后端获取最新的地图 Key
    await this.fetchMapKey();
    
    // 如果获取失败，尝试从本地缓存读取兜底
    if (!this.data.tencentMapKey) {
      const key = String(wx.getStorageSync(TENCENT_MAP_KEY_STORAGE) || "").trim();
      if (key) {
        this.setData({ tencentMapKey: key });
      }
    }
  },

  async fetchMapKey() {
    try {
      const res = await request({
        url: "/config/map-key",
        method: "GET",
      });

      const data = res?.data;
      if (res?.statusCode === 200 && data?.tencent_map_key) {
        const key = String(data.tencent_map_key).trim();
        this.setData({ tencentMapKey: key });
        // 同步更新缓存以便离线或异常时兜底
        wx.setStorageSync(TENCENT_MAP_KEY_STORAGE, key);
      }
    } catch (err) {
      console.error("获取地图 Key 失败:", err);
    }
  },

  onUnload() {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  },

  onReady() {
    this.mapContext = wx.createMapContext("faultMap", this);
    // 延迟一秒执行定位，确保地图组件已就绪
    setTimeout(() => {
      this.onLocate(true);
    }, 1000);
  },

  onShow() {
    if (this.data.showNoGps) {
      this.onLocate(true);
    }
  },

  resolveSystemLocationState() {
    // 微信已弃用 getSystemInfoSync，改用 getSystemSetting 和 getAppAuthorizeSetting
    let locationEnabled = true;
    let locationAuthorized = true;

    if (typeof wx.getSystemSetting === "function") {
      const setting = wx.getSystemSetting();
      locationEnabled = setting?.locationEnabled !== false;
    } else {
      const sys = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
      locationEnabled = sys?.locationEnabled !== false;
    }

    if (typeof wx.getAppAuthorizeSetting === "function") {
      const auth = wx.getAppAuthorizeSetting();
      locationAuthorized = auth?.locationAuthorized !== "denied";
    } else {
      const sys = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
      locationAuthorized = sys?.locationAuthorized !== false;
    }

    if (!locationEnabled) {
      return {
        ok: false,
        message: "请在手机系统设置中开启定位服务",
        canOpenSetting: false,
      };
    }

    if (!locationAuthorized) {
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
    this.onLocate(false);
  },

  handleOpenLocationSetting() {
    wx.openSetting({
      success: () => {
        this.onLocate(false);
      },
    });
  },

  handleBack() {
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: "/pages/app/index",
    });
  },

  onSearchInput(e) {
    const value = String(e?.detail?.value || "");
    const keyword = value.trim();
    this.setData({ searchKeyword: value, showSearchPanel: !!value });

    if (this.searchTimer) clearTimeout(this.searchTimer);

    // 优化：1. 空值直接隐藏面板并返回
    if (!keyword) {
      this.setData({ searchResults: [], isSearching: false, showSearchPanel: false });
      return;
    }

    // 优化：2. 长度门槛：少于 2 个字不自动触发 API 请求
    if (keyword.length < 2) {
      this.setData({ searchResults: [], isSearching: false });
      return;
    }

    // 优化：3. 内存缓存：如果该关键词近期搜过，直接使用缓存结果
    if (searchCache.has(keyword)) {
      this.setData({ 
        searchResults: searchCache.get(keyword), 
        isSearching: false, 
        showSearchPanel: true 
      });
      return;
    }

    // 优化：4. 延长防抖时间到 600ms，减少打字过程中的中间请求
    this.searchTimer = setTimeout(() => {
      this.fetchPlaceSuggestions(keyword);
    }, 600);
  },

  onSearchFocus() {
    if (this.data.searchKeyword) this.setData({ showSearchPanel: true });
  },

  onSearchConfirm(e) {
    const keyword = String(e?.detail?.value || this.data.searchKeyword || "").trim();
    if (!keyword) return;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.fetchPlaceSuggestions(keyword);
  },

  onMapTap() {
    if (!this.data.showSearchPanel) return;
    this.setData({ showSearchPanel: false });
  },

  async fetchPlaceSuggestions(keyword) {
    const key = String(this.data.tencentMapKey || "").trim();
    if (!key) {
      this.setData({ isSearching: false, searchResults: [] });
      wx.showToast({ title: "请先在设置中保存腾讯地图 key", icon: "none" });
      return;
    }

    this.setData({ isSearching: true, showSearchPanel: true });

    const data = {
      keyword,
      key,
      page_size: 10,
    };

    if (this.data.hasLocation) {
      data.location = `${this.data.latitude},${this.data.longitude}`;
    }

    try {
      const res = await request({
        url: "https://apis.map.qq.com/ws/place/v1/suggestion",
        method: "GET",
        data,
        enableEncryption: false,
        skipAuth: true,
        allowUnauth: true,
      });

      const responseData = res?.data;
      if (Number(responseData?.status) !== 0) {
        this.setData({ isSearching: false, searchResults: [] });
        wx.showToast({
          title: String(responseData?.message || "搜索失败"),
          icon: "none",
        });
        return;
      }

      const list = Array.isArray(responseData?.data) ? responseData.data : [];
      const searchResults = list
        .map((item, index) => normalizePlaceResult(item, index))
        .filter(
          (item) =>
            item.title &&
            Number.isFinite(item.latitude) &&
            Number.isFinite(item.longitude),
        );

      // 成功获取结果后存入缓存
      if (searchResults.length > 0) {
        searchCache.set(keyword, searchResults);
        // 限制缓存大小，防止内存占用过大（保留最近 50 条）
        if (searchCache.size > 50) {
          const firstKey = searchCache.keys().next().value;
          searchCache.delete(firstKey);
        }
      }

      this.setData({ isSearching: false, searchResults, showSearchPanel: true });
    } catch (err) {
      this.setData({ isSearching: false, searchResults: [] });
      wx.showToast({ title: "搜索请求失败", icon: "none" });
    }
  },

  onSelectSearchResult(e) {
    const item = e?.currentTarget?.dataset?.item;
    const latitude = Number(item?.latitude);
    const longitude = Number(item?.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    const marker = {
      id: 1,
      latitude,
      longitude,
      width: 28,
      height: 28,
    };

    const title = String(item?.title || "").trim();
    const address = String(item?.address || "").trim();
    const category = String(item?.category || "").trim();
    const distance = formatDistance(Number(item?.distance));

    this.setData(
      {
        latitude,
        longitude,
        scale: 16,
        markers: [marker],
        showSearchPanel: false,
        poi: {
          ...this.data.poi,
          name: title || this.data.poi.name,
          tag: category || "地点",
          subTag: address || "",
          distance,
        },
      },
      () => {
        this.mapContext?.moveToLocation?.({ latitude, longitude });
      },
    );
  },

  onVoiceTap() {
    wx.showToast({ title: "功能开发中", icon: "none" });
  },

  onToggleLayer() {
    wx.showToast({ title: "功能开发中", icon: "none" });
  },

  // 计算两个经纬度之间的距离（单位：米）
  getDistance(lat1, lng1, lat2, lng2) {
    const radLat1 = (lat1 * Math.PI) / 180.0;
    const radLat2 = (lat2 * Math.PI) / 180.0;
    const a = radLat1 - radLat2;
    const b = (lng1 * Math.PI) / 180.0 - (lng2 * Math.PI) / 180.0;
    let s =
      2 *
      Math.asin(
        Math.sqrt(
          Math.sin(a / 2) ** 2 +
            Math.cos(radLat1) * Math.cos(radLat2) * Math.sin(b / 2) ** 2
        )
      );
    s *= 6378137.0; // 地球半径
    s = Math.round(s * 10000) / 10000;
    return s;
  },

  fetchNearbyAssets(type, isUpdateOnly = false) {
    if (!this.data.hasLocation) {
      if (!isUpdateOnly) wx.showToast({ title: "请先定位", icon: "none" });
      return;
    }

    if (!isUpdateOnly) wx.showLoading({ title: "搜索中..." });

    // 记录最后搜索类型，以便切换半径时自动刷新
    this.setData({ lastSearchType: type });

    const mockData = [
      {
        id: 101,
        title: "锦江机房 A 区",
        latitude: this.data.latitude + 0.005,
        longitude: this.data.longitude + 0.005,
        type: "room",
      },
      {
        id: 102,
        title: "高新机房 B 区",
        latitude: this.data.latitude - 0.008,
        longitude: this.data.longitude + 0.012,
        type: "room",
      },
      {
        id: 103,
        title: "武侯核心机房",
        latitude: this.data.latitude + 0.015,
        longitude: this.data.longitude - 0.01,
        type: "room",
      },
      {
        id: 104,
        title: "青羊机房节点",
        latitude: this.data.latitude - 0.025,
        longitude: this.data.longitude - 0.02,
        type: "room",
      },
      {
        id: 201,
        title: "移动 5G 基站 #01",
        latitude: this.data.latitude + 0.003,
        longitude: this.data.longitude - 0.004,
        type: "station",
      },
      {
        id: 202,
        title: "电信基站 #42",
        latitude: this.data.latitude + 0.012,
        longitude: this.data.longitude + 0.008,
        type: "station",
      },
      {
        id: 203,
        title: "联通基站 #15",
        latitude: this.data.latitude - 0.018,
        longitude: this.data.longitude - 0.015,
        type: "station",
      },
    ];

    const radius = this.data.scanRadius || 5000;
    const filtered = mockData
      .filter((item) => item.type === type)
      .map((item) => {
        const dist = this.getDistance(
          this.data.latitude,
          this.data.longitude,
          item.latitude,
          item.longitude,
        );
        return {
          ...item,
          distance: dist,
          distanceText: formatDistance(dist),
        };
      })
      .filter((item) => item.distance <= radius);

    const markers = this.createAssetMarkers(type, filtered, {
      planEnabled: this.data.planEnabled,
      selectedAssetMap: this.data.selectedAssetMap,
    });

    const updateMarkers = () => {
      if (!isUpdateOnly) wx.hideLoading();
      if (markers.length === 0 && !isUpdateOnly) {
        wx.showToast({ title: `范围内未找到相关${type === "room" ? "机房" : "基站"}`, icon: "none" });
      }
      this.setData({ markers, assetResults: filtered }, () => {
        this.updatePlanFilteredResults();
      });
      if (this.data.planEnabled) {
        this.pruneSelectionAfterResultsUpdate(filtered);
      }
    };

    if (isUpdateOnly) {
      updateMarkers();
    } else {
      setTimeout(updateMarkers, 500);
    }
  },

  onAssetChipTap(e) {
    const type = e.currentTarget.dataset.type;
    if (type !== "room" && type !== "station") return;

    this.resetPlanState();
    this.setData({ activeAssetType: type, planEnabled: false, currentPlanKey: "" }, () => {
      this.refreshPlanHistory();
      this.fetchNearbyAssets(type);
    });
  },

  togglePlanMode() {
    if (!this.data.activeAssetType) return;
    if (!this.data.assetResults.length) {
      wx.showToast({ title: "范围内暂无点位", icon: "none" });
      return;
    }

    const next = !this.data.planEnabled;
    if (!next) {
      this.resetPlanState();
      const markers = this.createAssetMarkers(this.data.activeAssetType, this.data.assetResults, {
        planEnabled: false,
        selectedAssetMap: this.data.selectedAssetMap,
      });
      this.setData({ planEnabled: false, markers, currentPlanKey: "" });
      return;
    }

    const markers = this.createAssetMarkers(this.data.activeAssetType, this.data.assetResults, {
      planEnabled: true,
      selectedAssetMap: this.data.selectedAssetMap,
    });
    this.setData({ planEnabled: true, markers }, () => {
      this.refreshPlanHistory();
      this.updatePlanFilteredResults();
      this.maybeLoadCachedPlan();
    });
  },

  cancelAssetMode() {
    this.resetPlanState();
    this.setData({
      activeAssetType: "",
      planEnabled: false,
      assetResults: [],
      planFilteredResults: [],
      markers: [],
      polyline: [],
    });
  },

  onMarkerTap(e) {
    const id = Number(e?.detail?.markerId);
    if (!this.data.planEnabled || !Number.isFinite(id)) return;
    const exists = this.data.assetResults.some((item) => Number(item?.id) === id);
    if (!exists) return;
    this.toggleSelectAsset(id);
  },

  onPlanItemTap(e) {
    const id = Number(e?.currentTarget?.dataset?.id);
    if (!Number.isFinite(id)) return;
    this.toggleSelectAsset(id);
  },

  toggleSelectAsset(id) {
    const currentIds = Array.isArray(this.data.selectedAssetIds) ? this.data.selectedAssetIds : [];
    const set = new Set(currentIds.map((v) => Number(v)));
    if (set.has(id)) set.delete(id);
    else set.add(id);
    this.applySelection([...set]);
    this.maybeLoadCachedPlan();
  },

  clearPlanSelection() {
    this.applySelection([]);
    this.setData({
      polyline: [],
      planLegs: [],
      planStops: [],
      planResultReady: false,
      currentLegIndex: -1,
      pendingLegIndex: -1,
      currentPlanKey: "",
    });
  },

  onPlanHistoryTap(e) {
    const key = String(e?.currentTarget?.dataset?.key || "");
    if (!this.data.planEnabled || !key) return;
    const cacheMap = this.prunePlanCache(this.readPlanCacheMap());
    this.writePlanCacheMap(cacheMap);
    const entry = cacheMap[key];
    if (!entry) return;
    this.applyPlanCacheEntry(key, entry);
  },

  pruneSelectionAfterResultsUpdate(nextResults) {
    const validIds = new Set(nextResults.map((item) => Number(item.id)));
    const kept = (Array.isArray(this.data.selectedAssetIds) ? this.data.selectedAssetIds : [])
      .map((id) => Number(id))
      .filter((id) => validIds.has(id));
    if (kept.length !== this.data.selectedCount) {
      this.applySelection(kept);
      this.setData({
        polyline: [],
        planLegs: [],
        planStops: [],
        planResultReady: false,
        currentLegIndex: -1,
      });
    }
  },

  applySelection(ids) {
    const map = {};
    ids.forEach((id) => {
      map[id] = true;
    });
    const nextData = {
      selectedAssetIds: ids,
      selectedAssetMap: map,
      selectedCount: ids.length,
    };
    if (
      this.data.activeAssetType &&
      Array.isArray(this.data.assetResults) &&
      this.data.assetResults.length
    ) {
      nextData.markers = this.createAssetMarkers(
        this.data.activeAssetType,
        this.data.assetResults,
        {
          planEnabled: this.data.planEnabled,
          selectedAssetMap: map,
        }
      );
    }
    this.setData(nextData);
  },

  resetPlanState() {
    this.applySelection([]);
    this.setData(
      {
        planStatus: "idle",
        planLegs: [],
        planStops: [],
        planResultReady: false,
        currentLegIndex: -1,
        pendingLegIndex: -1,
        polyline: [],
        planSearchKeyword: "",
      },
      () => {
        this.updatePlanFilteredResults();
      },
    );
  },

  getPlanCacheKey(ids) {
    const sorted = [...ids].map((v) => String(v)).sort();
    return `${this.data.activeAssetType}_${this.data.scanRadius}_${sorted.join(",")}`;
  },

  parsePlanCacheIds(key) {
    if (!this.data.activeAssetType) return [];
    const prefix = `${this.data.activeAssetType}_${this.data.scanRadius}_`;
    if (!String(key).startsWith(prefix)) return [];
    return String(key)
      .slice(prefix.length)
      .split(",")
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v));
  },

  refreshPlanHistory() {
    if (!this.data.activeAssetType) {
      this.setData({ planHistory: [] });
      return;
    }
    const prefix = `${this.data.activeAssetType}_${this.data.scanRadius}_`;
    const cacheMap = this.prunePlanCache(this.readPlanCacheMap());
    this.writePlanCacheMap(cacheMap);

    const list = Object.keys(cacheMap)
      .filter((key) => String(key).startsWith(prefix))
      .map((key) => {
        const entry = cacheMap[key];
        const ts = Number(entry?.ts);
        const ids = Array.isArray(entry?.selectedAssetIds)
          ? entry.selectedAssetIds
          : this.parsePlanCacheIds(key);
        return {
          key,
          ts: Number.isFinite(ts) ? ts : 0,
          selectedCount: Array.isArray(ids) ? ids.length : 0,
        };
      })
      .sort((a, b) => b.ts - a.ts)
      .map((item, index) => ({
        ...item,
        label: `规划${index + 1}`,
      }));

    this.setData({ planHistory: list });
  },

  applyPlanCacheEntry(cacheKey, entry) {
    const ids = Array.isArray(entry?.selectedAssetIds)
      ? entry.selectedAssetIds
      : this.parsePlanCacheIds(cacheKey);
    const normalizedIds = (Array.isArray(ids) ? ids : [])
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v));

    const selectedMap = {};
    normalizedIds.forEach((id) => {
      selectedMap[id] = true;
    });

    const planLegs = normalizePlanLegs(entry?.planLegs);
    const planStops = Array.isArray(entry?.planStops) ? entry.planStops : [];
    const polyline = Array.isArray(entry?.polyline) ? entry.polyline : [];

    const markers = this.createAssetMarkers(this.data.activeAssetType, this.data.assetResults, {
      planEnabled: true,
      selectedAssetMap: selectedMap,
    });

    if (polyline.length <= 1 && planLegs.length > 1) {
      this.setData(
        {
          selectedAssetIds: normalizedIds,
          selectedAssetMap: selectedMap,
          selectedCount: normalizedIds.length,
          markers,
          polyline: [],
          planLegs: [],
          planStops: [],
          planResultReady: false,
          planStatus: "idle",
          currentLegIndex: -1,
          pendingLegIndex: -1,
          currentPlanKey: "",
        },
        () => {
          this.startPlan();
        },
      );
      return;
    }

    this.setData(
      {
        selectedAssetIds: normalizedIds,
        selectedAssetMap: selectedMap,
        selectedCount: normalizedIds.length,
        markers,
        planLegs,
        planStops,
        polyline,
        planResultReady: planLegs.length > 0,
        planStatus: "done",
        currentLegIndex: -1,
        pendingLegIndex: -1,
        currentPlanKey: cacheKey,
      },
      () => {
        this.updateCurrentLegIndex();
      },
    );
  },

  readPlanCacheMap() {
    const raw = wx.getStorageSync(PLAN_CACHE_STORAGE);
    if (!raw || typeof raw !== "object") return {};
    return raw;
  },

  writePlanCacheMap(map) {
    wx.setStorageSync(PLAN_CACHE_STORAGE, map);
  },

  prunePlanCache(map) {
    const now = getNow();
    const next = { ...map };
    Object.keys(next).forEach((key) => {
      const entry = next[key];
      const ts = Number(entry?.ts);
      if (!Number.isFinite(ts) || now - ts > PLAN_CACHE_TTL) {
        delete next[key];
      }
    });
    return next;
  },

  maybeLoadCachedPlan() {
    if (!this.data.planEnabled) return;
    if (!this.data.selectedCount) {
      this.setData({
        polyline: [],
        planLegs: [],
        planStops: [],
        planResultReady: false,
        currentLegIndex: -1,
        pendingLegIndex: -1,
        currentPlanKey: "",
      });
      return;
    }
    const key = this.getPlanCacheKey(this.data.selectedAssetIds);
    const cacheMap = this.prunePlanCache(this.readPlanCacheMap());
    this.writePlanCacheMap(cacheMap);
    const entry = cacheMap[key];
    if (!entry) {
      this.setData({
        polyline: [],
        planLegs: [],
        planStops: [],
        planResultReady: false,
        currentLegIndex: -1,
        pendingLegIndex: -1,
        currentPlanKey: "",
      });
      return;
    }
    const planLegs = normalizePlanLegs(entry?.planLegs);
    const planStops = Array.isArray(entry?.planStops) ? entry.planStops : [];
    const polyline = Array.isArray(entry?.polyline) ? entry.polyline : [];
    if (!planLegs.length || !planStops.length) return;
    const isLegacyPolyline = polyline.length <= 1 && planLegs.length > 1;
    if (isLegacyPolyline) {
      this.setData(
        {
          polyline: [],
          planLegs: [],
          planStops: [],
          planResultReady: false,
          currentLegIndex: -1,
          pendingLegIndex: -1,
          currentPlanKey: "",
        },
        () => {
          this.startPlan();
        },
      );
      return;
    }
    this.setData(
      {
        planLegs,
        planStops,
        polyline,
        planResultReady: true,
        planStatus: "done",
        currentPlanKey: key,
      },
      () => {
        this.updateCurrentLegIndex();
      },
    );
  },

  persistPlanCache() {
    if (!this.data.planResultReady || !this.data.selectedCount) return;
    const key = this.getPlanCacheKey(this.data.selectedAssetIds);
    const cacheMap = this.prunePlanCache(this.readPlanCacheMap());
    cacheMap[key] = {
      ts: getNow(),
      selectedAssetIds: this.data.selectedAssetIds,
      planLegs: this.data.planLegs,
      planStops: this.data.planStops,
      polyline: this.data.polyline,
    };
    this.writePlanCacheMap(cacheMap);
    this.setData({ currentPlanKey: key }, () => {
      this.refreshPlanHistory();
    });
  },

  orderStopsByNearest(start, stops) {
    const remaining = [...stops];
    const ordered = [];
    let current = start;
    while (remaining.length) {
      let nearestIndex = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < remaining.length; i += 1) {
        const next = remaining[i];
        const dist = this.getDistance(
          current.latitude,
          current.longitude,
          next.latitude,
          next.longitude,
        );
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestIndex = i;
        }
      }
      const picked = remaining.splice(nearestIndex, 1)[0];
      ordered.push(picked);
      current = picked;
    }
    return ordered;
  },

  async requestTencentDirection({ from, to, waypoints }) {
    const key = String(this.data.tencentMapKey || "").trim();
    if (!key) throw new Error("NO_TENCENT_KEY");
    const data = {
      from: `${from.latitude},${from.longitude}`,
      to: `${to.latitude},${to.longitude}`,
      key,
    };
    if (waypoints) data.waypoints = waypoints;

    try {
      const proxyRes = await request({
        url: "/map/direction",
        method: "GET",
        data,
      });
      const proxyData = proxyRes?.data;
      if (
        proxyRes?.statusCode === 200 &&
        Number(proxyData?.status) === 0 &&
        proxyData?.result
      ) {
        return proxyData.result;
      }
    } catch (err) {
      console.error("[FaultInspection] direction proxy failed:", err);
    }

    const res = await request({
      url: "https://apis.map.qq.com/ws/direction/v1/driving",
      method: "GET",
      data,
      enableEncryption: false,
      skipAuth: true,
      allowUnauth: true,
    });
    if (res?.data?.status !== 0) {
      throw new Error(String(res?.data?.message || "DIRECTION_FAILED"));
    }
    return res.data.result;
  },

  async startPlan() {
    if (this.data.planStatus === "planning") return;
    if (!this.data.selectedCount) return;
    if (!this.data.hasLocation) {
      wx.showToast({ title: "请先定位", icon: "none" });
      return;
    }

    if (!String(this.data.tencentMapKey || "").trim()) {
      wx.showToast({ title: "未获取到腾讯地图Key", icon: "none" });
      return;
    }

    const selectedIds = this.data.selectedAssetIds.map((id) => Number(id));
    const selectedAssets = this.data.assetResults.filter((item) =>
      selectedIds.includes(Number(item.id))
    );
    if (!selectedAssets.length) return;

    this.setData({ planStatus: "planning" });
    wx.showLoading({ title: "规划中...", mask: true });

    try {
      const start = {
        latitude: this.data.latitude,
        longitude: this.data.longitude,
        title: "我的位置",
      };
      const orderedStops = this.orderStopsByNearest(start, selectedAssets);

      const segments = orderedStops.map((to, index) => {
        const from = index === 0 ? start : orderedStops[index - 1];
        return { from, to, index };
      });

      const segmentResults = await Promise.all(
        segments.map(({ from, to }) => this.requestTencentDirection({ from, to }))
      );

      const legs = segments.map(({ from, to, index }, i) => {
        const route = pickBestRoute(segmentResults[i]?.routes);
        const distance = Number(route?.distance);
        const durationSeconds = normalizeDurationSeconds(route?.duration, distance);
        return {
          from: index === 0 ? "我的位置" : String(from.title || ""),
          to: String(to.title || ""),
          distance,
          duration: durationSeconds,
          distanceText: formatDistance(distance),
          durationText: formatDuration(durationSeconds),
          toLocation: { latitude: to.latitude, longitude: to.longitude },
        };
      });

      const normalizedLegs = normalizePlanLegs(legs);

      const polyline = legs.map((leg, i) => {
        const route = pickBestRoute(segmentResults[i]?.routes);
        const points = decodeTencentPolyline(route?.polyline);
        return {
          points,
          color: "#2563eb",
          width: 6,
          arrowLine: true,
          zIndex: 1,
        };
      });

      this.setData(
        {
          planLegs: normalizedLegs,
          planStops: orderedStops,
          polyline,
          planResultReady: normalizedLegs.length > 0,
          planStatus: "done",
        },
        () => {
          this.updateCurrentLegIndex();
          this.persistPlanCache();

          const pendingLegIndex = Number(this.data.pendingLegIndex);
          if (Number.isFinite(pendingLegIndex) && pendingLegIndex >= 0) {
            this.setData({ pendingLegIndex: -1 }, () => {
              this.highlightLegByIndex(pendingLegIndex);
            });
          }
        },
      );
    } catch (err) {
      console.error("[FaultInspection] startPlan failed:", err);
      const raw = normalizeErrorText(err).trim();
      const title = getPlanErrorText(err);
      if (title === "规划失败" && raw && raw.length > 20) {
        wx.showModal({ title: "规划失败", content: raw.slice(0, 200), showCancel: false });
      } else {
        wx.showToast({ title, icon: "none" });
      }
      this.setData({ planStatus: "idle" });
    } finally {
      wx.hideLoading();
    }
  },

  updateCurrentLegIndex() {
    if (!this.data.planResultReady) {
      this.setData({ currentLegIndex: -1 });
      return;
    }
    const stops = Array.isArray(this.data.planStops) ? this.data.planStops : [];
    const legs = Array.isArray(this.data.planLegs) ? this.data.planLegs : [];
    if (!stops.length || !legs.length) {
      this.setData({ currentLegIndex: -1 });
      return;
    }

    const lat = Number(this.data.latitude);
    const lng = Number(this.data.longitude);
    let reachedIndex = -1;
    for (let i = 0; i < stops.length; i += 1) {
      const stop = stops[i];
      const dist = this.getDistance(lat, lng, stop.latitude, stop.longitude);
      if (dist <= 150) reachedIndex = i;
    }
    const nextLegIndex = reachedIndex >= stops.length - 1 ? -1 : reachedIndex + 1;
    this.setData({ currentLegIndex: nextLegIndex });
  },

  navigatePlan() {
    if (!this.data.planResultReady) return;
    const stops = Array.isArray(this.data.planStops) ? this.data.planStops : [];
    if (!stops.length) return;
    const idx = this.data.currentLegIndex === -1 ? stops.length - 1 : this.data.currentLegIndex;
    const target = stops[Math.min(Math.max(idx, 0), stops.length - 1)];
    wx.openLocation({
      latitude: Number(target.latitude),
      longitude: Number(target.longitude),
      name: String(target.title || ""),
      scale: 16,
    });
  },

  togglePlanCollapse() {
    this.setData({
      planCollapsed: !this.data.planCollapsed,
    });
  },

  navigateLeg(e) {
    const { index } = e.currentTarget.dataset;
    const legs = Array.isArray(this.data.planLegs) ? this.data.planLegs : [];
    const leg = legs[index];
    if (!leg || !leg.toLocation) return;

    wx.openLocation({
      latitude: Number(leg.toLocation.latitude),
      longitude: Number(leg.toLocation.longitude),
      name: String(leg.to || ""),
      scale: 16,
    });
  },

  highlightLegByIndex(index, moveTo = true) {
    const idx = Number(index);
    const legs = Array.isArray(this.data.planLegs) ? this.data.planLegs : [];
    if (!Number.isFinite(idx) || idx < 0 || !legs[idx]) return;

    const polyline = Array.isArray(this.data.polyline) ? this.data.polyline : [];
    if (polyline.length > 1) {
      const nextPolyline = polyline.map((p, i) => ({
        ...p,
        color: i === idx ? "#22c55e" : "#2563eb",
        width: i === idx ? 8 : 6,
        zIndex: i === idx ? 999 : 1,
      }));
      this.setData({ currentLegIndex: idx, polyline: nextPolyline });
    } else if (polyline.length === 1) {
      const nextPolyline = [{
        ...polyline[0],
        color: "#22c55e",
        width: 6,
        zIndex: 999,
      }];
      this.setData({ currentLegIndex: idx, polyline: nextPolyline });
    } else {
      this.setData({ currentLegIndex: idx });
    }

    if (!moveTo) return;
    const leg = legs[idx];
    if (leg?.toLocation) {
      this.mapContext?.moveToLocation?.({
        latitude: leg.toLocation.latitude,
        longitude: leg.toLocation.longitude,
      });
    }
  },

  onLegTap(e) {
    const { index } = e.currentTarget.dataset;
    const idx = Number(index);
    const legs = Array.isArray(this.data.planLegs) ? this.data.planLegs : [];
    if (!Number.isFinite(idx) || idx < 0 || !legs[idx]) return;

    const polyline = Array.isArray(this.data.polyline) ? this.data.polyline : [];
    if (polyline.length <= 1 && legs.length > 1) {
      this.setData({ pendingLegIndex: idx }, () => {
        this.startPlan();
      });
      return;
    }

    this.highlightLegByIndex(idx);
  },

  onDeletePlanHistory(e) {
    const { key } = e.currentTarget.dataset;
    if (!key) return;

    wx.showModal({
      title: "提示",
      content: "确定要删除这条规划记录吗？",
      success: (res) => {
        if (res.confirm) {
          const cacheMap = this.readPlanCacheMap();
          if (cacheMap[key]) {
            delete cacheMap[key];
            this.writePlanCacheMap(cacheMap);

            const isCurrent = this.data.currentPlanKey === key;
            if (isCurrent) {
              this.setData({
                currentPlanKey: "",
                selectedAssetMap: {},
                selectedCount: 0,
                planResultReady: false,
                polyline: [],
                planLegs: [],
                currentLegIndex: -1,
              });
            }

            this.refreshPlanHistory();
            wx.showToast({ title: "已删除", icon: "success" });
          }
        }
      },
    });
  },

  onCollect() {
    wx.showToast({ title: "功能开发中", icon: "none" });
  },

  onShare() {
    wx.showToast({ title: "功能开发中", icon: "none" });
  },

  onRadiusChange(e) {
    const radius = Number(e.currentTarget.dataset.value);
    this.setData({ scanRadius: radius, currentPlanKey: "" }, () => {
      this.refreshPlanHistory();
      if (this.data.hasLocation) {
        this.updateScanCircle(this.data.latitude, this.data.longitude);
        // 如果当前已经渲染了资产点（机房或基站），切换范围时重新过滤
        const currentType = this.data.lastSearchType;
        if (currentType) {
          this.fetchNearbyAssets(currentType, true);
        }
      }
    });
  },

  updateScanCircle(lat, lng) {
    const radius = this.data.scanRadius || 5000;
    this.setData({
      circles: [{
        latitude: lat,
        longitude: lng,
        radius,
        fillColor: "#2563eb33",
        color: "#00000000",
        strokeWidth: 0,
      }],
    });
  },

  toggleSettings() {
    this.setData({ showSettings: true });
  },

  closeSettings() {
    this.setData({ showSettings: false });
  },

  openRoutePlanner() {
    const end = encodeURIComponent(String(this.data.poi?.name || "").trim());
    wx.navigateTo({
      url: `/pages/app/network/path_plan/index${end ? `?end=${end}` : ""}`,
    });
  },

  onLocate(e) {
    const isAuto = e === true;

    const promptOpenSetting = () => {
      this.showNoGpsState("请在设置中允许小程序使用位置信息", true);
      if (isAuto) return;
      wx.showModal({
        title: "需要定位权限",
        content: "请在设置中开启定位权限后再试",
        confirmText: "去设置",
        success: (modalRes) => {
          if (!modalRes.confirm) return;
          wx.openSetting({
            success: () => {
              this.onLocate(false);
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
          wx.hideLoading();
          wx.showToast({ title: "未同意隐私协议", icon: "none" });
        },
      });
    };

    const getCurrentLocation = () => {
      const applyLocation = (loc) => {
        wx.hideLoading();
        this.clearNoGpsState();
        const latitude = Number(loc?.latitude);
        const longitude = Number(loc?.longitude);

        this.setData(
          {
            latitude,
            longitude,
            hasLocation: true,
            markers: [],
            poi: {
              ...this.data.poi,
              name: "我的位置",
              tag: "当前位置",
              subTag: "正在解析地址...",
              distance: "0m",
            },
          },
          () => {
            this.updateScanCircle(latitude, longitude); // 定位成功后更新扫描圆圈
            const mapContext = this.mapContext;
            if (mapContext?.moveToLocation) {
              mapContext.moveToLocation({
                latitude,
                longitude,
                fail: () => {
                  try {
                    mapContext.moveToLocation();
                  } catch (err) {
                    wx.hideLoading();
                  }
                },
              });
            }
            if (this.data.tencentMapKey) {
              this.onReverseGeocode(true);
            }
          },
        );
      };

      const handleFail = (err) => {
        wx.hideLoading();

        let platform = "unknown";
        if (typeof wx.getDeviceInfo === "function") {
          platform = wx.getDeviceInfo().platform;
        } else {
          const sys = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
          platform = String(sys?.platform || "");
        }

        const errMsg = String(err?.errMsg || "");
        const errCode = err?.errCode;

        if (errMsg.includes("scope is not declared in the privacy agreement")) {
          wx.showModal({
            title: "定位不可用",
            content:
              "小程序后台《用户隐私保护指引》未声明 getLocation，微信将禁用定位接口。\n\n请在公众平台补充声明并审核通过后重新发布/更新体验版。",
            showCancel: false,
          });
          return;
        }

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
          return;
        }

        if (msg === "请开启系统定位服务") {
          this.showNoGpsState(msg, false);
        }
        wx.showToast({ title: msg, icon: "none" });
      };

      wx.showLoading({ title: "正在定位...", mask: true });
      wx.getLocation({ type: "gcj02", success: applyLocation, fail: handleFail });
    };

    ensurePrivacyAuthorized(() => {
      const systemState = this.resolveSystemLocationState();
      if (systemState?.ok === false) {
        this.showNoGpsState(systemState.message, systemState.canOpenSetting);
        if (!isAuto) wx.showToast({ title: systemState.message, icon: "none" });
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

          wx.authorize({
            scope: "scope.userLocation",
            success: () => {
              getCurrentLocation();
            },
            fail: (err) => {
              promptOpenSetting();
            },
          });
        },
        fail: (err) => {
          wx.hideLoading();
        },
      });
    });
  },

  async onReverseGeocode(e) {
    const isAuto = e === true;
    const key = String(this.data.tencentMapKey || "").trim();
    if (!key) {
      if (!isAuto) wx.showToast({ title: "请先填写并保存 key", icon: "none" });
      return;
    }

    if (!this.data.hasLocation) {
      if (!isAuto) wx.showToast({ title: "请先定位", icon: "none" });
      return;
    }

    const location = `${this.data.latitude},${this.data.longitude}`;

    try {
      const res = await request({
        url: "https://apis.map.qq.com/ws/geocoder/v1/",
        method: "GET",
        data: { location, key },
        enableEncryption: false,
        skipAuth: true,
        allowUnauth: true,
      });

      const data = res?.data;
      if (Number(data?.status) !== 0) {
        if (!isAuto) wx.showToast({ title: String(data?.message || "地址解析失败"), icon: "none" });
        return;
      }

      const result = data?.result;
      const address = String(result?.address || "").trim();
      
      // 提取推荐地点名并精简（移除省市区前缀）
      let recommend = result?.formatted_addresses?.recommend || "";
      if (recommend && result?.address_component) {
        const { province, city, district } = result.address_component;
        if (province && recommend.startsWith(province)) recommend = recommend.replace(province, "");
        if (city && recommend.startsWith(city)) recommend = recommend.replace(city, "");
        if (district && recommend.startsWith(district)) recommend = recommend.replace(district, "");
      }

      // 如果精简后为空，则使用 ad_info.name 或默认值
      const finalName = recommend || result?.ad_info?.name || "我的位置";
      
      this.setData({ 
        address,
        poi: {
          ...this.data.poi,
          name: finalName,
          subTag: address || "暂无详细地址"
        }
      });
    } catch (err) {
      if (!isAuto) wx.showToast({ title: "请求失败", icon: "none" });
    }
  },
});
