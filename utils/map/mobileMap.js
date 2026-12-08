const MOBILE_MAP_URL = "https://static.example.com/dash/sc-center/mobile-map.html";
const MOBILE_MAP_DEVTOOLS_URL = "http://127.0.0.1:5173/mobile-map.html";
const MOBILE_MAP_PAGE = "/pages/app/sc/XTZZ/index";

function getMobileMapUrl(runtime = typeof wx === "undefined" ? null : wx) {
  let platform = "";
  try {
    platform = String(
      runtime?.getDeviceInfo?.()?.platform ||
        runtime?.getSystemInfoSync?.()?.platform ||
        "",
    ).toLowerCase();
  } catch (_error) {
    platform = "";
  }
  return platform === "devtools" ? MOBILE_MAP_DEVTOOLS_URL : MOBILE_MAP_URL;
}

function buildMobileMapUrl(accessToken, baseUrl = getMobileMapUrl(), location = null, channel = "") {
  const token = String(accessToken || "").trim();
  const cleanBaseUrl = String(baseUrl).split("#")[0];
  if (!token) return cleanBaseUrl;
  const fields = { access_token: token };
  if (location) {
    fields.location_source = "miniprogram";
    if (!location.error && typeof location.longitude === "number" && typeof location.latitude === "number"
      && Number.isFinite(location.longitude) && Number.isFinite(location.latitude)
      && Math.abs(location.longitude) <= 180 && Math.abs(location.latitude) <= 90) {
      fields.coordinate_type = "gcj02";
      fields.longitude = location.longitude;
      fields.latitude = location.latitude;
      fields.location_time = location.timestamp;
    } else { fields.location_error = "failed"; fields.location_error_detail = String(location.errorMessage || '原生定位未返回坐标').slice(0, 180); }
  }
  if (channel) fields.location_channel = channel;
  return `${cleanBaseUrl}#${Object.keys(fields).map(key => `${key}=${encodeURIComponent(String(fields[key]))}`).join("&")}`;
}

// 后续位置只改变 fragment，不重新传递凭证，也不把坐标放进 HTTP query。
function buildMobileMapLocationUpdate(baseUrl, channel, sequence, location) {
  const fields = { location_source: "miniprogram", location_update: "1", location_channel: channel,
    location_sequence: sequence, location_time: location.timestamp || Date.now() };
  if (location.error) { fields.location_error = "tracking_failed"; fields.location_error_detail = String(location.errorMessage || '连续定位未返回坐标').slice(0, 180); }
  else Object.assign(fields, { coordinate_type: "gcj02", longitude: location.longitude, latitude: location.latitude });
  return `${String(baseUrl).split("#")[0]}#${Object.keys(fields).map(key => `${key}=${encodeURIComponent(String(fields[key]))}`).join("&")}`;
}

function getMobileMapLocation(runtime = typeof wx === "undefined" ? null : wx) {
  return new Promise((resolve) => {
    if (!runtime || typeof runtime.getLocation !== "function") { resolve({ error: true, errorMessage: 'getLocation 接口不可用' }); return; }
    let finished = false;
    const finish = (value) => { if (finished) return; finished = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => finish({ error: true, errorMessage: 'getLocation 超过 20 秒未回调' }), 20_000);
    try {
      runtime.getLocation({
        type: "gcj02",
        success: (result) => finish({ longitude: result.longitude, latitude: result.latitude, timestamp: Date.now() }),
        fail: (error) => finish({ error: true, errorMessage: String(error?.errMsg || error?.errCode || 'getLocation 调用失败').slice(0, 180) }),
      });
    } catch (error) { finish({ error: true, errorMessage: String(error?.message || 'getLocation 调用异常').slice(0, 180) }); }
  });
}

function getMobileMapPagePath() {
  return MOBILE_MAP_PAGE;
}

function isMobileMapPagePath(path) {
  return `/${String(path || "").replace(/^\/+/, "").split("?")[0]}` === MOBILE_MAP_PAGE;
}

function normalizeMobileMapEntryName(path, currentName = "") {
  return isMobileMapPagePath(path) ? "触客路径导航" : currentName;
}

let loginPrompt = null;
async function ensureMobileMapLogin(authApi = require("../session/auth")) {
  if (authApi.isLoggedIn()) return true;
  if (!loginPrompt) {
    loginPrompt = authApi.showLoginModal({
      title: "提示",
      content: "登录后可查看分派给您的任务地图，是否登录？",
    }).finally(() => { loginPrompt = null; });
  }
  await loginPrompt;
  // 点击“去登录”仅代表打开登录页，不代表认证已经完成。
  return false;
}

module.exports = {
  MOBILE_MAP_DEVTOOLS_URL,
  MOBILE_MAP_URL,
  buildMobileMapUrl,
  buildMobileMapLocationUpdate,
  getMobileMapLocation,
  getMobileMapUrl,
  getMobileMapPagePath,
  isMobileMapPagePath,
  normalizeMobileMapEntryName,
  ensureMobileMapLogin,
};
