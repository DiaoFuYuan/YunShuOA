const { request } = require("../network/request");

// 高德地图相关常量
const AMAP_KEY_STORAGE = "amapKey";
const DEFAULT_PLACE_NAME_CACHE_STORAGE = "mapServices.placeNameCache";

// 高德地图 Web API 地址
// 逆地址解析
const AMAP_GEOCODER_URL = "https://restapi.amap.com/v3/geocode/regeo";
// 地址搜索
const AMAP_SEARCH_URL = "https://restapi.amap.com/v3/place/text";

// 兼容旧代码（渐进迁移）
const TENCENT_MAP_KEY_STORAGE = AMAP_KEY_STORAGE;
const TENCENT_GEOCODER_URL = AMAP_GEOCODER_URL;
let sessionAmapKey = "";
let amapKeyRequest = null;
let legacyKeyStorageCleared = false;
// 合并同一页面会话内、同一完整坐标尚未完成的逆地理编码请求。
const pendingReverseGeocodeRequests = new Map();

function toFiniteNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function pickFirstFilled(...values) {
  for (let i = 0; i < values.length; i += 1) {
    const text = String(values[i] || "").trim();
    if (text) return text;
  }
  return "";
}

/**
 * 创建坐标缓存键
 * @param {object} location { latitude, longitude }
 * @returns {string} 完整精度的 "latitude,longitude" 格式
 */
function createCoordinateCacheKey(location = {}) {
  const latitude = toFiniteNumber(location.latitude);
  const longitude = toFiniteNumber(location.longitude);
  if (latitude === null || longitude === null) return "";
  // 不做小数截断或四舍五入；相邻点位即使只在第 7 位以后不同，也必须拥有不同缓存键。
  return `${latitude},${longitude}`;
}

/**
 * 将 { latitude, longitude } 转换为高德需要的 "经度,纬度" 格式
 * 注意：高德是经度在前，纬度在后
 */
function toAmapLocation(location = {}) {
  const lat = toFiniteNumber(location.latitude);
  const lng = toFiniteNumber(location.longitude);
  if (lat === null || lng === null) return "";
  return `${lng},${lat}`;
}

/**
 * 获取高德地图 Key
 * @param {boolean} forceRefresh 是否强制刷新
 * @returns {Promise<string>} 高德地图 Key
 */
async function ensureAmapKey(forceRefresh = false) {
  // 历史版本曾把不同平台的 Key 落盘并共用 amapKey；只清理，不再读取或写入。
  if (!legacyKeyStorageCleared) {
    legacyKeyStorageCleared = true;
    if (typeof wx.removeStorageSync === "function") {
      wx.removeStorageSync(AMAP_KEY_STORAGE);
      wx.removeStorageSync("amapWebServiceKey");
    }
  }
  if (forceRefresh) sessionAmapKey = "";
  if (sessionAmapKey) return sessionAmapKey;
  if (amapKeyRequest) return amapKeyRequest;
  amapKeyRequest = request({ url: "/config/map-key", method: "GET" })
    .then((res) => {
      if (res?.statusCode === 503) {
        throw new Error(res?.data?.detail || "所有高德地图 Key 今日配额已用完");
      }
      const key = String(res?.data?.amap_key || "").trim();
      if (res?.statusCode !== 200 || !key) throw new Error("高德地图 Key 获取失败");
      sessionAmapKey = key;
      return key;
    })
    .finally(() => { amapKeyRequest = null; });
  return amapKeyRequest;
}

// 兼容旧代码（渐进迁移）
const ensureTencentMapKey = ensureAmapKey;

function getCachedPlaceNames(storageKey = DEFAULT_PLACE_NAME_CACHE_STORAGE) {
  try {
    const cache = wx.getStorageSync(storageKey);
    return cache && typeof cache === "object" ? cache : {};
  } catch (e) {
    return {};
  }
}

function setCachedPlaceNames(cache, storageKey = DEFAULT_PLACE_NAME_CACHE_STORAGE) {
  try {
    wx.setStorageSync(storageKey, cache || {});
  } catch (e) {
    // Place names are display-only; cache failures should not affect page loading.
  }
}

/**
 * 从高德逆地理编码结果中提取地点名称
 * @param {object} data 高德逆地理编码返回的数据
 * @returns {string} 地点名称
 */
function extractPlaceNameFromGeocoder(data) {
  const regeocode = data?.regeocode || {};

  // 优先从POI中取
  const pois = Array.isArray(regeocode.pois) ? regeocode.pois : [];
  if (pois.length > 0) {
    return pois[0].name || "";
  }

  // 其次从地址组件中取
  const addressComponent = regeocode.addressComponent || {};
  return pickFirstFilled(
    addressComponent.neighborhood?.name,
    addressComponent.building?.name,
    addressComponent.township,
  );
}

/**
 * 逆地理编码 - 获取地点名称
 * @param {object} location { latitude, longitude }
 * @param {object} options 选项
 * @returns {Promise<object>} { cacheKey, placeName, fromCache }
 */
async function reverseGeocodePlaceName(location, options = {}) {
  const cacheKey = createCoordinateCacheKey(location);
  if (!cacheKey) return { cacheKey: "", placeName: "" };

  const storageKey = options.cacheStorageKey || DEFAULT_PLACE_NAME_CACHE_STORAGE;
  const cache = options.cache || getCachedPlaceNames(options.cacheStorageKey);
  const persistedCache = options.cache ? getCachedPlaceNames(storageKey) : cache;
  const cachedPlaceName = cache[cacheKey] || persistedCache[cacheKey];
  if (cachedPlaceName) {
    cache[cacheKey] = cachedPlaceName;
    return { cacheKey, placeName: cachedPlaceName, fromCache: true };
  }

  const requestKey = `${storageKey}:${cacheKey}`;
  if (pendingReverseGeocodeRequests.has(requestKey)) {
    return pendingReverseGeocodeRequests.get(requestKey);
  }

  const requestTask = (async () => {
    const amapLocation = toAmapLocation(location);
    const radius = Number(options.radius || 200);
    const placeName = await callMapWithFailover({
      url: AMAP_GEOCODER_URL,
      params: {
        location: amapLocation,
        extensions: "all",
        radius,
      },
      parseResponse: (data) => Number(data?.status) === 1
        ? { success: true, data: extractPlaceNameFromGeocoder(data) }
        : {
          success: false,
          error: String(data?.info || "地址解析失败"),
          isKeyError: isAmapKeyError(data?.infocode),
        },
    });
    if (placeName) {
      cache[cacheKey] = placeName;
      // 与存储中的最新内容合并，避免并发成功的不同点位互相覆盖缓存。
      const persistedCache = getCachedPlaceNames(storageKey);
      persistedCache[cacheKey] = placeName;
      setCachedPlaceNames(persistedCache, storageKey);
    }
    return { cacheKey, placeName, fromCache: false };
  })();

  pendingReverseGeocodeRequests.set(requestKey, requestTask);
  try {
    return await requestTask;
  } finally {
    if (pendingReverseGeocodeRequests.get(requestKey) === requestTask) {
      pendingReverseGeocodeRequests.delete(requestKey);
    }
  }
}

/**
 * 上报故障 Key 给后端，后端会降级该 Key
 * @param {string} key 故障的地图 Key
 */
async function reportBadKey(key) {
  if (!key) return;
  if (sessionAmapKey === key) sessionAmapKey = "";
  try {
    await request({
      url: "/config/map-key/report",
      method: "POST",
      data: { key },
    });
  } catch (error) {
    // 上报失败不阻塞主流程
    console.warn("上报 Key 故障状态失败:", error);
  }
}

function isAmapKeyError(infoCode) {
  return [10001, 10002, 10003, 10004, 10005, 10009].includes(Number(infoCode));
}

/**
 * 带故障切换的地图 API 调用封装
 * - HTTP 4xx/5xx → 上报故障Key → 清缓存 → 获取新Key → 重试
 * - HTTP 200 + Key/权限/配额错误 → 上报故障Key → 切换Key → 重试
 * - HTTP 200 + 其他业务错误 → 直接抛错，不重试
 * - 最多尝试 Key 池中的 4 个 Key
 *
 * @param {object} options
 * @param {string} options.url API URL
 * @param {object} options.params 请求参数（不含 key）
 * @param {function} options.parseResponse 解析响应数据的函数，返回 { success, data, error, isKeyError }
 * @returns {Promise<object>} 解析后的数据
 */
async function callMapWithFailover({ url, params, parseResponse }) {
  const MAX_RETRY = 4;
  let lastError = null;

  for (let attempt = 0; attempt < MAX_RETRY; attempt++) {
    // reportBadKey 只清除当前失败的 Key；若并发请求已经换到新 Key，这里直接复用，避免误伤新 Key。
    const key = await ensureAmapKey();
    let res;
    try {
      res = await request({
        url,
        method: "GET",
        data: { ...params, key },
        enableEncryption: false,
        skipAuth: true,
        allowUnauth: true,
      });

    } catch (error) {
      lastError = error;
      await reportBadKey(key);
      continue;
    }
    if (res?.statusCode >= 400) {
      lastError = new Error(`地图服务异常 (HTTP ${res.statusCode})`);
      await reportBadKey(key);
      continue;
    }
    const result = parseResponse(res?.data);
    if (!result.success && result.isKeyError) {
      lastError = new Error(result.error || "高德 Key 不可用");
      await reportBadKey(key);
      continue;
    }
    if (!result.success) throw new Error(result.error || "地图服务请求失败");
    return result.data;
  }

  try {
    await ensureAmapKey();
  } catch (error) {
    if (String(error?.message || "").includes("所有高德地图 Key 今日配额已用完")) throw error;
  }
  throw lastError || new Error("地图服务暂时不可用，请稍后重试");
}

/**
 * 获取附近地点选项（逆地理编码 + POI搜索）
 * @param {object} currentLocation 当前位置 { latitude, longitude }
 * @param {object} options 可选参数
 * @param {number} options.radius POI搜索半径（米），默认 1000
 * @param {number} options.pageSize 每页结果数，默认 20
 * @returns {Promise<object>} { currentOption, poiOptions, rawResult }
 */
async function fetchNearbyOptions(currentLocation, options = {}) {
  const radius = Number(options.radius || 1000);
  const pageSize = Number(options.pageSize || 20);
  const amapLocation = toAmapLocation(currentLocation);

  return callMapWithFailover({
    url: AMAP_GEOCODER_URL,
    params: {
      location: amapLocation,
      extensions: "all",
      radius,
    },
    parseResponse: (data) => {
      const status = Number(data?.status);
      if (status !== 1) {
        return {
          success: false,
          error: String(data?.info || "地址解析失败"),
          isKeyError: isAmapKeyError(data?.infocode),
        };
      }

      const regeocode = data?.regeocode || {};
      const addressComponent = regeocode.addressComponent || {};

      // 当前位置名称
      const recommendName = pickFirstFilled(
        addressComponent.neighborhood?.name,
        addressComponent.building?.name,
        addressComponent.township,
        "当前位置",
      );

      const currentOption = {
        name: recommendName,
        address: regeocode.formatted_address || "",
        latitude: currentLocation.latitude,
        longitude: currentLocation.longitude,
        distance: 0,
      };

      // 提取POI列表
      const pois = Array.isArray(regeocode.pois) ? regeocode.pois : [];
      const poiOptions = pois.map((poi) => {
        const poiLocation = poi.location || "";
        const [lng, lat] = poiLocation.split(",").map(Number);
        return {
          name: poi.name || "",
          address: poi.address || "",
          latitude: lat,
          longitude: lng,
          distance: toFiniteNumber(poi.distance),
        };
      }).filter((item) => item.latitude && item.longitude);

      return {
        success: true,
        data: {
          currentOption,
          poiOptions,
          rawResult: regeocode,
        },
      };
    },
  });
}

/**
 * 搜索地点建议
 * @param {string} keyword 搜索关键词
 * @param {object} currentLocation 当前位置 { latitude, longitude }
 * @param {object} options 可选参数
 * @param {number} options.pageSize 每页结果数，默认 10
 * @returns {Promise<Array>} 搜索结果列表
 */
async function searchLocationOptions(keyword, currentLocation, options = {}) {
  const trimmedKeyword = String(keyword || "").trim();
  if (!trimmedKeyword) {
    return [];
  }

  const pageSize = Number(options.pageSize || 10);
  const amapLocation = toAmapLocation(currentLocation);

  return callMapWithFailover({
    url: AMAP_SEARCH_URL,
    params: {
      keywords: trimmedKeyword,
      location: amapLocation,
      offset: pageSize,
      extensions: "all",
    },
    parseResponse: (data) => {
      const status = Number(data?.status);
      if (status !== 1) {
        return {
          success: false,
          error: String(data?.info || "地点搜索失败"),
          isKeyError: isAmapKeyError(data?.infocode),
        };
      }

      const pois = Array.isArray(data?.pois) ? data.pois : [];
      const results = pois.map((poi) => {
        const poiLocation = poi.location || "";
        const [lng, lat] = poiLocation.split(",").map(Number);
        return {
          name: poi.name || "",
          address: poi.address || "",
          latitude: lat,
          longitude: lng,
          distance: toFiniteNumber(poi.distance),
        };
      }).filter((item) => item.latitude && item.longitude);

      return {
        success: true,
        data: results,
      };
    },
  });
}

module.exports = {
  // 常量
  AMAP_KEY_STORAGE,
  AMAP_GEOCODER_URL,
  AMAP_SEARCH_URL,
  DEFAULT_PLACE_NAME_CACHE_STORAGE,
  // 兼容旧代码
  TENCENT_MAP_KEY_STORAGE,
  TENCENT_GEOCODER_URL,
  // 核心函数
  createCoordinateCacheKey,
  ensureAmapKey,
  ensureTencentMapKey,
  extractPlaceNameFromGeocoder,
  getCachedPlaceNames,
  setCachedPlaceNames,
  reverseGeocodePlaceName,
  toAmapLocation,
  // 故障切换相关
  reportBadKey,
  isAmapKeyError,
  callMapWithFailover,
  fetchNearbyOptions,
  searchLocationOptions,
};
