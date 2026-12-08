const auth = require("../../utils/session/auth");
const { request, buildUrl } = require("../../utils/network/request");
const themeBehavior = require("../../utils/ui/themeBehavior");
const {
  getMobileMapPagePath,
  isMobileMapPagePath,
  normalizeMobileMapEntryName,
  ensureMobileMapLogin,
} = require("../../utils/map/mobileMap");

const WX_CONFIG_KEY = "__wxConfig";
const APP_ENTRY_COLOR_CLASSES = [
  "bg-blue",
  "bg-cyan",
  "bg-green",
  "bg-purple",
  "bg-turquoise",
  "bg-pink",
  "bg-indigo",
  "bg-mint",
];

function getAppEntryColorClass(categoryIndex, appIndex) {
  const normalizedCategoryIndex = Number.isFinite(categoryIndex) ? categoryIndex : 0;
  const normalizedAppIndex = Number.isFinite(appIndex) ? appIndex : 0;
  const paletteIndex =
    (normalizedCategoryIndex * 3 + normalizedAppIndex) % APP_ENTRY_COLOR_CLASSES.length;
  return APP_ENTRY_COLOR_CLASSES[paletteIndex];
}

/**
 * 小程序内合法注册的所有页面路径
 * 用于校验后端返回的跳转路径是否存在，防止显示失效的应用入口
 */
const VALID_PAGE_PATHS_FALLBACK = [
  "/pages/home/index",
  "/pages/app/index",
  "/pages/workorder/index",
  "/pages/my/index",
  "/pages/login/index",
  "/pages/common/webview/index",
  "/pages/app/jk/DICT/index",
  "/pages/app/jk/SJXS/index",
  "/pages/app/jk/SJXS/SJLB/index",
  "/pages/app/jk/SJXS/SJTB/index",
  "/pages/app/jk/QSJTDWYWXX/index",
  "/pages/app/jk/CLYY/index",
  "/pages/app/jk/CLYY/ZXNG/index",
  "/pages/app/jk/CLYY/ZXNG/detail/index",
  "/pages/app/yw/YHZZ/YHZZ_store/index",
  "/pages/app/yw/BGWH/index",
  "/pages/app/yw/YHZZ/YHZZ_store_detail/index",
  "/pages/app/yw/YHZZ/YHZZ_new/index",
  "/pages/app/network/Fault_Inspection/index",
  "/pages/app/network/path_plan/index",
  "/pages/app/network/WLWX/index",
  "/pages/app/sc/CKXS/index",
  "/pages/app/sc/QJGL/index",
  "/pages/app/sc/LJSJ/index",
  "/pages/app/sc/QZSJ/index",
  "/pages/app/sc/XTZZ/index",
  "/pages/my/my-workorder/index",
  "/pages/chat/index",
  "/pages/chat/person_chatpage/index",
  "/pages/home/yhzz_data/index",
  "/pages/home/sjc_data/index",
  "/pages/home/notice/index",
  "/pages/home/notice-list/index",
  "/pages/remuneration/index",
  "/pages/my/about/index",
  "/pages/my/my-card/index",
  "/pages/my/theme/index",
  "/pages/my/help/index",
  "/pages/my/feedback/index",
  "/pages/my/settings/index",
];

function normalizeRegisteredPath(path) {
  const text = typeof path === "string" ? path.trim() : "";
  if (!text) return "";
  const ensuredLeadingSlash = text.startsWith("/") ? text : `/${text}`;
  return ensuredLeadingSlash.replace(/\/+$/, "");
}

function buildValidPagePathsFromConfig(config) {
  if (!config || typeof config !== "object") return [];
  const paths = [];

  const pages = Array.isArray(config.pages) ? config.pages : [];
  pages.forEach((item) => {
    const normalized = normalizeRegisteredPath(item);
    if (normalized) paths.push(normalized);
  });

  let subPackages = [];
  if (Array.isArray(config.subPackages)) {
    subPackages = config.subPackages;
  } else if (Array.isArray(config.subpackages)) {
    subPackages = config.subpackages;
  }

  subPackages.forEach((pkg) => {
    const root = typeof pkg?.root === "string" ? pkg.root.trim().replace(/\/+$/, "") : "";
    const pkgPages = Array.isArray(pkg?.pages) ? pkg.pages : [];
    pkgPages.forEach((page) => {
      const pageText = typeof page === "string" ? page.trim().replace(/^\/+/, "") : "";
      if (!root || !pageText) return;
      const normalized = normalizeRegisteredPath(`${root}/${pageText}`);
      if (normalized) paths.push(normalized);
    });
  });

  return Array.from(new Set(paths));
}

function getWxConfig() {
  const wxConfigFromWx = wx && wx[WX_CONFIG_KEY];
  if (wxConfigFromWx) return wxConfigFromWx;
  const app = typeof getApp === "function" ? getApp() : null;
  if (app && app[WX_CONFIG_KEY]) return app[WX_CONFIG_KEY];
  if (typeof window !== "undefined" && window && window[WX_CONFIG_KEY]) return window[WX_CONFIG_KEY];
  return null;
}

let VALID_PAGE_PATH_SET = null;

function getValidPagePathSet() {
  if (VALID_PAGE_PATH_SET) return VALID_PAGE_PATH_SET;
  const config = getWxConfig();
  const runtimePaths = buildValidPagePathsFromConfig(config);
  const paths = runtimePaths.length > 0 ? runtimePaths : VALID_PAGE_PATHS_FALLBACK;
  VALID_PAGE_PATH_SET = new Set(paths);
  return VALID_PAGE_PATH_SET;
}

/**
 * 校验路径是否在小程序中注册
 * @param {string} path 
 * @returns {boolean}
 */
function isValidPagePath(path) {
  if (!path) return false;
  // 确保以 / 开头
  const ensuredPath = path.startsWith("/") ? path : `/${path}`;
  // 移除末尾斜杠
  const normalizedPath = ensuredPath.replace(/\/+$/, "");
  return getValidPagePathSet().has(normalizedPath);
}

const APP_LIST_CACHE_KEY = "appListCacheV3";
const COMMON_APPS_STORAGE_KEY = "commonAppIdsV1";
const COMMON_APPS_MAX_COUNT = 8;
const FAVORITE_PRESS_MS = 1000;

const STOCK_OPERATION_PATH = "/pages/app/jk/CLYY/index";
const LEGACY_ZXNG_PATH = "/pages/app/jk/ZXNG/index";
function isStockOperationEntry({ normalizedId = "", normalizedName = "", normalizedPath = "" } = {}) {
  return (
    normalizedId.includes("zxng") ||
    normalizedId.includes("zhuanxian-renew") ||
    normalizedId.includes("stock-operation") ||
    normalizedId.includes("clyy") ||
    normalizedName.includes("专线续签") ||
    normalizedName.includes("续签") ||
    normalizedName.includes("专线纳管") ||
    normalizedName.includes("纳管") ||
    normalizedName.includes("存量运营") ||
    normalizedPath === LEGACY_ZXNG_PATH.toLowerCase()
  );
}

function normalizeStockOperationApp(app) {
  const normalizedId = String(app?.id || "").trim().toLowerCase();
  const normalizedName = String(app?.name || "")
    .trim()
    .replace(/\s+/g, "");
  const action = String(app?.path || app?.tap || app?.tap_action || app?.tapAction || "").trim();
  const normalizedPath = action
    ? normalizeRegisteredPath(action).toLowerCase()
    : "";

  if (!isStockOperationEntry({ normalizedId, normalizedName, normalizedPath })) {
    return app;
  }

  return {
    ...app,
    id: "stock-operation",
    name: "存量运营",
    path: STOCK_OPERATION_PATH,
    tap: "",
    desc: app?.desc || "存量客户与业务卡单",
  };
}

function resolveBackendAppPath(app) {
  return app?.path || app?.tap || app?.tap_action || app?.tapAction || "";
}

// 下架应用即使仍由后端返回，也不能重新出现在入口、搜索和常用应用中。
function isRetiredApp(app) {
  const id = String(app?.id || "").trim().toLowerCase();
  const name = String(app?.name || "").replace(/\s+/g, "");
  const retiredIds = ["zdfw", "lottery", "jtldtz", "group-radar-ledger"];
  const hasRetiredPath = [app?.path, app?.tap, app?.tap_action, app?.tapAction].some(
    (value) => /^(?:\/)?pages\/app\/jk\/(?:zdfw|jtldtz)(?:[/?#]|$)/i.test(String(value || "").trim()),
  );
  return (
    retiredIds.includes(id) ||
    name.includes("驻点服务") ||
    name.includes("集团雷达") ||
    name.includes("雷达台账") ||
    hasRetiredPath
  );
}

function normalizeBackendApp(app = {}) {
  const id = app.id || app.app_id || app.appId || "";
  const path = app.path || app.tap_action || app.tapAction || "";
  const tap = app.tap || "";
  const backendName = app.name || app.app_name || app.appName || "";
  const name = normalizeMobileMapEntryName(path || tap, backendName);

  return {
    ...app,
    id,
    name,
    path,
    tap,
    category_id: app.category_id !== undefined ? app.category_id : app.categoryId,
    category_name: app.category_name || app.categoryName || "",
  };
}

function normalizeBackendCategory(cat = {}) {
  const id = cat.id !== undefined ? cat.id : cat.category_id;
  const name = cat.name || cat.category_name || "";
  return { ...cat, id, name };
}

function getPayloadAppRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];

  const candidates = [
    payload.items,
    payload.apps,
    payload.list,
    payload.records,
    payload.rows,
    payload.data,
  ];

  for (let i = 0; i < candidates.length; i += 1) {
    if (Array.isArray(candidates[i])) return candidates[i];
  }

  return [];
}

function normalizeAppListPayload(payload, depth = 0) {
  if (!payload) return null;

  if (payload.categories && payload.appsByCategory) {
    const categories = Array.isArray(payload.categories)
      ? payload.categories.map(normalizeBackendCategory)
      : [];
    const appsByCategory = {};
    Object.keys(payload.appsByCategory || {}).forEach((catId) => {
      const list = Array.isArray(payload.appsByCategory[catId])
        ? payload.appsByCategory[catId]
        : [];
      appsByCategory[catId] = list.map(normalizeBackendApp);
    });
    return { categories, appsByCategory };
  }

  if (
    depth < 2 &&
    payload &&
    typeof payload === "object" &&
    payload.data &&
    typeof payload.data === "object" &&
    !Array.isArray(payload.data)
  ) {
    const nested = normalizeAppListPayload(payload.data, depth + 1);
    if (nested) return nested;
  }

  const rows = getPayloadAppRows(payload).map(normalizeBackendApp);
  if (rows.length === 0) return null;

  const categoryMap = {};
  const appsByCategory = {};
  rows.forEach((app) => {
    const catId =
      app.category_id !== undefined && app.category_id !== null
        ? app.category_id
        : "uncategorized";
    const catKey = String(catId);
    if (!categoryMap[catKey]) {
      categoryMap[catKey] = {
        id: catId,
        name: app.category_name || "未分类",
        icon: "",
      };
    }
    if (!appsByCategory[catKey]) appsByCategory[catKey] = [];
    appsByCategory[catKey].push(app);
  });

  const categories = Object.keys(categoryMap)
    .map((key) => categoryMap[key])
    .sort((a, b) => Number(a.id) - Number(b.id));

  return { categories, appsByCategory };
}

// 路由优先，兼容后端使用不同的应用 ID。
const APP_ENTRY_ICONS = new Map([
  ["ckxs", "usergroup-add-filled"], ["touch-customer-pool", "usergroup-add-filled"],
  ["qjgl", "file-restore-filled"],
  ["xtzz", "map-navigation-filled"], ["path-plan", "map-route-planning-filled"],
  ["path_plan", "map-route-planning-filled"],
  ["ljsj", "flag-1-filled"], ["qzsj", "file-safety-filled"],
  ["dict", "service-filled"], ["dict-store", "task-filled"],
  ["sjxs", "chart-add-filled"], ["opportunity-form", "chart-add-filled"],
  ["qsjtdwywxx", "city-filled"], ["city-group-business", "city-filled"],
  ["clyy", "chart-ring-filled"], ["stock-operation", "chart-ring-filled"],
  ["yhzz", "shield-error-filled"], ["yhzz-store", "shield-error-filled"],
  ["bgwh", "desktop-filled"],
  ["fault_inspection", "task-error-filled"], ["fault-inspection", "task-error-filled"],
  ["wlwx", "tools-filled"], ["work-order-plaza", "task-double-filled"],
  ["network-monitor", "control-platform-filled"], ["network-wired", "internet-filled"],
  ["remuneration", "wallet-filled"], ["reimbursement", "money-filled"],
  ["approval", "task-checked-filled"], ["documents", "folder-open-filled"],
  ["announcements", "notification-filled"], ["complaint", "user-talk-filled"],
  ["cloud", "cloud-filled"], ["wifi", "wifi-1-filled"],
  ["database", "data-base-filled"], ["server", "server-filled"],
  ["shop", "shop-2-filled"], ["store", "store-filled"], ["sales", "mobile-filled"],
]);

const APP_ICON_KEYWORDS = [
  [/触客蓄水/, "usergroup-add-filled"],
  [/弃降/, "file-restore-filled"],
  [/触客路径|协同地图/, "map-navigation-filled"],
  [/路径|导航|地图/, "map-route-planning-filled"],
  [/蓝军/, "flag-1-filled"], [/取证/, "file-safety-filled"],
  [/接单|工单/, "task-filled"], [/dict|支撑/i, "service-filled"],
  [/商机/, "chart-add-filled"], [/集团|单位/, "city-filled"],
  [/存量|续签|纳管/, "chart-ring-filled"],
  [/隐患/, "shield-error-filled"], [/故障|巡检/, "task-error-filled"],
  [/维修|维护/, "tools-filled"], [/酬金|报销/, "wallet-filled"],
  [/审批|授权/, "task-checked-filled"], [/公告|通知/, "notification-filled"],
  [/资料|文档|文件/, "folder-open-filled"], [/需求|申请|表单/, "file-add-filled"],
  [/监控/, "control-platform-filled"], [/云网|云资源/, "cloud-filled"],
  [/网络/, "internet-filled"], [/设置/, "setting-filled"],
];

function normalizeAuthorized(value) {
  return value === true || value === 1 || value === "1";
}

function resolveAppEntryIcon(app, action) {
  const route = normalizeRegisteredPath(action).toLowerCase();
  const moduleName = /^\/pages\/app\/[^/]+\/([^/]+)/.exec(route)?.[1];
  if (route.includes("/dict_store")) return "task-filled";
  if (route === "/pages/remuneration/index") return "wallet-filled";

  const id = String(app.id || "").trim().toLowerCase();
  const name = String(app.name || "").replace(/\s+/g, "");
  return APP_ENTRY_ICONS.get(moduleName) || APP_ENTRY_ICONS.get(id) ||
    APP_ICON_KEYWORDS.find(([pattern]) => pattern.test(name))?.[1] || "app-filled";
}

function dedupeApps(list) {
  const safeList = Array.isArray(list) ? list : [];
  const seenId = new Set();
  const seenPath = new Set();
  const seenName = new Set();
  const result = [];
  
  safeList.forEach((item) => {
    const id = String(item?.id || "").trim().toLowerCase();
    const name = String(item?.name || "").trim().toLowerCase();
    const path = String(resolveBackendAppPath(item) || "").trim().toLowerCase();
    
    // 如果 ID, 路径 或 名称 任何一个已经存在，则认为是重复的
    if (id && seenId.has(id)) return;
    if (path && seenPath.has(path)) return;
    if (name && seenName.has(name)) return;
    
    if (id) seenId.add(id);
    if (path) seenPath.add(path);
    if (name) seenName.add(name);
    
    result.push(item);
  });
  return result;
}

function getAppIdentity(app) {
  return String(app?.id || resolveBackendAppPath(app) || app?.name || "").trim();
}

function clearLegacyAppListCache() {
  ["appListCacheV1", "appListCacheV2", APP_LIST_CACHE_KEY].forEach((key) => {
    try {
      wx.removeStorageSync(key);
    } catch (e) {
      // ignore storage cleanup errors
    }
  });
}

Component({
  behaviors: [themeBehavior],
  data: {
    activeCategory: -1,
    searchKeyword: "",
    isSearching: false,
    isLoading: false,
    filteredApps: [],
    categories: [],
    appsByCategory: {},
    appPosterUrl: buildUrl("/data/img/app.png"),
    commonApps: [],
    commonAppIds: [],
    favoriteEditMode: false,
    statusBarHeight: 20, // 默认值
    navBarHeight: 44, // 默认值
    headerTotalHeight: 64 // 默认值
  },

  lifetimes: {
    attached() {
      this.calcHeaderHeight();
    },
  },

  pageLifetimes: {
    show() {
      // 隐藏右上角分享菜单
      wx.hideShareMenu({
        menus: ["shareAppMessage", "shareTimeline"],
      });

      // 尝试设置自定义 tabbar 的选中态
      if (typeof this.getTabBar === "function" && this.getTabBar()) {
        const tabBar = this.getTabBar();
        tabBar.setData({ value: "app", hidden: false });
        if (typeof tabBar.syncAiEntryVisibility === "function") {
          // 为什么这里主动同步：登录完成后切回 tab 页时，需立即刷新中间 AI 入口，
          // 避免组件仍保留登录前的隐藏状态。
          tabBar.syncAiEntryVisibility();
        }
      } else {
        // 如果是通过页面内组件引入的 tab-bar，尝试直接通过选择器获取并设置
        const tabBar = this.selectComponent("#tab-bar");
        if (tabBar) {
          tabBar.setData({ value: "app" });
          if (typeof tabBar.syncAiEntryVisibility === "function") {
            tabBar.syncAiEntryVisibility();
          }
        }
      }
      this.fetchApps();
    },
  },

  methods: {
    getAllApps() {
      const seen = new Set();
      const allApps = [];
      Object.values(this.data.appsByCategory || {}).forEach((categoryApps) => {
        (categoryApps || []).forEach((app) => {
          const appId = getAppIdentity(app);
          if (!appId || seen.has(appId)) return;
          seen.add(appId);
          allApps.push({ ...app, commonId: appId });
        });
      });
      return allApps;
    },

    readCommonAppIds() {
      const raw = wx.getStorageSync(COMMON_APPS_STORAGE_KEY);
      return Array.isArray(raw)
        ? raw.map((item) => String(item || "").trim()).filter(Boolean)
        : [];
    },

    writeCommonAppIds(ids) {
      wx.setStorageSync(COMMON_APPS_STORAGE_KEY, ids);
    },

    syncCommonAppsFromStorage() {
      const allApps = this.getAllApps();
      const appMap = {};
      allApps.forEach((app) => {
        appMap[app.commonId] = app;
      });

      const commonAppIds = this.readCommonAppIds().filter((id) => appMap[id]);
      const commonApps = commonAppIds.map((id) => appMap[id]).filter(Boolean);
      this.setData({ commonAppIds, commonApps });
    },

    onAppTouchStart(e) {
      const item = e.currentTarget.dataset.item;
      this.clearFavoritePressTimer();
      this.favoritePressTriggered = false;
      this.favoritePressTimer = setTimeout(() => {
        this.favoritePressTriggered = true;
        this.suppressNextAppTap = true;
        if (!this.data.favoriteEditMode) {
          this.setData({ favoriteEditMode: true });
          if (wx.vibrateShort) wx.vibrateShort({ type: "light" });
        }
      }, FAVORITE_PRESS_MS);
      this.favoritePressItem = item;
    },

    onAppTouchEnd() {
      this.clearFavoritePressTimer();
    },

    clearFavoritePressTimer() {
      if (this.favoritePressTimer) {
        clearTimeout(this.favoritePressTimer);
        this.favoritePressTimer = null;
      }
    },

    exitFavoriteEditMode() {
      this.clearFavoritePressTimer();
      this.setData({ favoriteEditMode: false });
    },

    onFavoriteBlankTap() {
      if (!this.data.favoriteEditMode) return;
      this.exitFavoriteEditMode();
    },

    onFavoriteAppTap(e) {
      const item = e.currentTarget.dataset.item;
      const appId = getAppIdentity(item);
      if (!appId) return;

      const currentIds = this.readCommonAppIds();
      if (currentIds.indexOf(appId) !== -1) {
        wx.showToast({ title: "已在常用应用中", icon: "none" });
        return;
      }
      if (currentIds.length >= COMMON_APPS_MAX_COUNT) {
        wx.showToast({ title: `最多添加${COMMON_APPS_MAX_COUNT}个常用应用`, icon: "none" });
        return;
      }

      const nextIds = currentIds.concat(appId);
      this.writeCommonAppIds(nextIds);
      this.setData({ commonAppIds: nextIds }, () => {
        this.syncCommonAppsFromStorage();
      });
      wx.showToast({ title: "已添加到常用应用", icon: "success" });
    },

    onRemoveCommonAppTap(e) {
      const item = e.currentTarget.dataset.item;
      const appId = getAppIdentity(item);
      if (!appId) return;

      const nextIds = this.readCommonAppIds().filter((id) => id !== appId);
      this.writeCommonAppIds(nextIds);
      this.setData({ commonAppIds: nextIds }, () => {
        this.syncCommonAppsFromStorage();
      });
      wx.showToast({ title: "已取消常用", icon: "none" });
    },

    calcHeaderHeight() {
      const systemInfo = wx.getSystemInfoSync();
      const menuButtonInfo = wx.getMenuButtonBoundingClientRect
        ? wx.getMenuButtonBoundingClientRect()
        : null;
      const statusBarHeight = systemInfo.statusBarHeight || 20;
      const navBarHeight = menuButtonInfo
        ? (menuButtonInfo.top - statusBarHeight) * 2 + menuButtonInfo.height
        : 44;
      this.setData({
        statusBarHeight,
        navBarHeight,
        headerTotalHeight: statusBarHeight + navBarHeight,
      });
    },

    normalizeAppPath(item) {
      const rawPath = item?.path || item?.tap;
      if (!rawPath) return "";

      // 基础格式化：确保以 / 开头且无末尾斜杠
      const ensuredLeadingSlash = rawPath.startsWith("/")
        ? rawPath
        : `/${rawPath}`;
      return ensuredLeadingSlash.replace(/\/+$/, "");
    },

    isPagePath(value) {
      if (typeof value !== "string") return false;
      const text = value.trim();
      if (!text) return false;
      return text.startsWith("/") || text.startsWith("pages/");
    },
    /**
     * 从后端获取应用列表及分类
     * 结合授权管理，实时同步最新应用数据
     */
    async fetchApps() {
      const self = this;
      if (self.fetchAppsRunning) return;
      self.fetchAppsRunning = true;

      clearLegacyAppListCache();

      const userInfo = auth.getUserInfo();
      const phone = userInfo?.phonenumber || "未登录";
      console.log(`[App] 正在为用户 [${phone}] 获取应用列表...`);

      self.setData({
        isLoading: true,
        categories: [],
        appsByCategory: {},
        activeCategory: 0,
        commonApps: [],
        commonAppIds: [],
      });

      try {
        const res = await request({
          url: "/apps/list",
          method: "GET",
          allowUnauth: true,
        }).catch((error) => {
          if (error?.crypto?.requestMode !== "cbc-hmac" || error.crypto.reason !== "INVALID_ENCODING") {
            throw error;
          }
          console.warn("[App] 会话响应格式异常，读取访客应用目录", error.crypto);
          return request({ url: "/apps/list", skipAuth: true, allowUnauth: true });
        });

        const appData = normalizeAppListPayload(res.data);
        if (appData && appData.categories && appData.appsByCategory) {
          console.log(
            "[App] 成功从后端获取应用列表",
            `categories=${Array.isArray(appData.categories) ? appData.categories.length : 0}`,
            `appsByCategory=${appData.appsByCategory ? Object.keys(appData.appsByCategory).length : 0}`,
          );

          const appsWithColor = {};
          const rawAppsByCategory = { ...(appData.appsByCategory || {}) };
          Object.keys(rawAppsByCategory).forEach((catId, categoryIndex) => {
            const rawCategoryApps = Array.isArray(rawAppsByCategory[catId])
              ? rawAppsByCategory[catId]
              : [];
            appsWithColor[catId] = dedupeApps(
              rawCategoryApps.map(normalizeBackendApp).filter((app) => !isRetiredApp(app)),
            )
              .map((app) => normalizeStockOperationApp(app))
              .filter((app) => {
                const path = resolveBackendAppPath(app);
                if (self.isPagePath(path)) {
                  if (!isValidPagePath(path)) {
                    console.warn(`[App] 发现无效的应用路径，已自动隐藏: [${app.name}] -> ${path}`);
                    return false;
                  }
                }
                return true;
              })
              .map((app, appIndex) => {
                const action = String(resolveBackendAppPath(app) || "").trim();
                const iconName = resolveAppEntryIcon(app, action);

                const authorized = normalizeAuthorized(
                  app?.authorized ?? app?.isAuthorized ?? app?.hasPermission ?? app?.permission,
                );

                const isNewBadge =
                  app?.isNew === true ||
                  app?.isNew === 1 ||
                  app?.is_new === true ||
                  app?.is_new === 1 ||
                  app?.is_new === "1" ||
                  app?.tag === "new" ||
                  app?.badge === "new";

                // 按分类和顺序稳定分配柔和底色；红、橙仍只用于业务状态提示。
                const colorClass = getAppEntryColorClass(categoryIndex, appIndex);

                let path = typeof app?.path === "string" ? app.path.trim() : "";
                let tap = typeof app?.tap === "string" ? app.tap.trim() : "";
                if (!path && self.isPagePath(action)) path = action;
                if (!tap && action && !self.isPagePath(action)) tap = action;

                return {
                  ...app,
                  path,
                  tap,
                  iconName,
                  authorized,
                  isNewBadge,
                  colorClass,
                };
              });
          });

          const categoryNames = new Map([
            ["0", "市场"],
            ["1", "集客"],
            ["2", "云网"],
            ["3", "网络"],
          ]);

          const normalizedCategories = Array.isArray(appData.categories)
            ? appData.categories.map((cat) => {
              const normalizedCat = normalizeBackendCategory(cat);
              const name = categoryNames.get(String(normalizedCat.id));
              return name ? { ...normalizedCat, name } : normalizedCat;
            })
            : [];

          self.setData({
            categories: normalizedCategories,
            appsByCategory: appsWithColor,
          }, () => {
            self.syncCommonAppsFromStorage();
            const hasCommonApps =
              Array.isArray(self.data.commonApps) && self.data.commonApps.length > 0;
            if (!hasCommonApps && self.data.activeCategory === -1) {
              const firstCategoryIndex = normalizedCategories.findIndex((category) => {
                const categoryApps =
                  appsWithColor[category.id] || appsWithColor[String(category.id)] || [];
                return Array.isArray(categoryApps) && categoryApps.length > 0;
              });
              if (firstCategoryIndex >= 0) {
                self.setData({ activeCategory: firstCategoryIndex });
              }
            }
          });

        } else {
          console.warn(
            "[App] 接口返回数据格式有误或为空，已按后端严格模式清空应用列表。",
            res,
          );
          self.setData({
            categories: [],
            appsByCategory: {},
            commonApps: [],
            commonAppIds: [],
          });
        }
      } catch (err) {
        if (err?.statusCode !== 401) {
          console.error("[App] 获取应用列表失败:", {
            statusCode: err?.statusCode,
            detail: err?.data?.detail || err?.message || err?.errMsg,
            crypto: err?.crypto,
          });
        }
        self.setData({
          categories: [],
        appsByCategory: {},
          activeCategory: 0,
          commonApps: [],
          commonAppIds: [],
        });
      } finally {
        self.setData({ isLoading: false });
        self.fetchAppsRunning = false;
      }
    },

    /**
     * 后端严格模式：应用入口只能来自 /apps/list。
     * 接口不可用或返回异常时不注入任何本地硬编码应用。
     */
    initLocalData() {
      this.setData({
        categories: [],
        appsByCategory: {},
        commonApps: [],
        commonAppIds: [],
        isLoading: false,
      });
    },

    /**
     * 统一的应用点击处理函数
     * 实现基于后端 sys_appermission 的访问权限控制
     */
    async onAppTap(e) {
      console.log("[App] 触发点击事件:", e.currentTarget.dataset);
      if (this.suppressNextAppTap) {
        this.suppressNextAppTap = false;
        return;
      }
      if (this.data.favoriteEditMode) return;
      const { item } = e.currentTarget.dataset;
      if (isRetiredApp(item)) {
        wx.showToast({ title: "该应用已下架", icon: "none" });
        return;
      }

      // 1. 核心权限校验：当 authorized 不存在或为 false 时，判定为未授权
      if (item.authorized !== true) {
        console.warn("[App] 访问未授权的应用:", item.name);
        wx.showModal({
          title: "访问受限",
          content: "您当前未获得该应用的访问授权，请联系管理员开通。",
          showCancel: false,
          confirmText: "我知道了",
          confirmColor: "#0052D9",
        });
        return;
      }

      // 2. 路由跳转逻辑
      const path = item.path || item.tap;
      if (this.isPagePath(path)) {
        // 二次校验路径合法性（兜底）
        if (!isValidPagePath(path)) {
          console.error(`[App] 尝试跳转到无效路径: ${path}`);
          wx.showToast({ title: "应用路径配置错误", icon: "none" });
          return;
        }

        const url = this.normalizeAppPath(item);
        if (isMobileMapPagePath(url)) {
          if (!(await ensureMobileMapLogin())) return;
          console.log("[App] 正在切换到地图页:", url);
          wx.switchTab({
            url: getMobileMapPagePath(),
            fail: (err) => {
              console.error("[App] 地图页切换失败:", err);
              wx.showToast({ title: "地图页面打开失败", icon: "none" });
            },
          });
          return;
        }
        console.log("[App] 正在跳转到页面:", url);
        wx.navigateTo({
          url,
          fail: (err) => {
            console.error("[App] 跳转失败:", err);
            wx.showToast({ title: "页面跳转失败", icon: "none" });
          },
        });
        return;
      }

      // 3. 兼容旧有的动作标识跳转 (action string)
      const action = item.tap || item.path;
      const actionFn = typeof action === "string" ? this[action] : null;
      if (typeof actionFn === "function") {
        console.log("[App] 执行预定义动作:", action);
        actionFn.call(this);
        return;
      }

      console.warn("[App] 未找到对应的跳转路径或预定义动作:", item);
      this.handleModuleTap();
    },

    switchCategory(e) {
      const index = Number(e.currentTarget.dataset.index || 0);
      this.setData({
        activeCategory: index,
        isSearching: false,
        searchKeyword: "",
        favoriteEditMode: false,
      });
    },

    onSearchInput(e) {
      const keyword = e.detail.value.trim().toLowerCase();

      if (!keyword) {
        this.setData({
          searchKeyword: "",
          isSearching: false,
          filteredApps: [],
          favoriteEditMode: false,
        });
        return;
      }

      // 收集所有分类下的应用
      const allApps = [];
      Object.values(this.data.appsByCategory).forEach((categoryApps) => {
        allApps.push(...categoryApps);
      });

      // 根据关键词过滤（去重）
      const seenIds = new Set();
      const filteredApps = allApps.filter((app) => {
        if (seenIds.has(app.id)) return false;
        seenIds.add(app.id);
        return app.name.toLowerCase().includes(keyword);
      });

      this.setData({
        searchKeyword: keyword,
        isSearching: true,
        filteredApps,
      });
    },

    onClearSearch() {
      this.setData({
        searchKeyword: "",
        isSearching: false,
        filteredApps: [],
        favoriteEditMode: false,
      });
    },

    navigateToRemuneration() {
      wx.navigateTo({
        url: "/pages/remuneration/index",
      });
    },

    async openMobileMap() {
      if (!(await ensureMobileMapLogin())) return;
      wx.switchTab({
        url: getMobileMapPagePath(),
        fail: () => wx.showToast({ title: "地图页面打开失败", icon: "none" }),
      });
    },

    handleModuleTap() {
      wx.showToast({ title: "功能开发中", icon: "none" });
    },
  },
});
