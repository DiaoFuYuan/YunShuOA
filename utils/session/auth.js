const { request, readStoredToken } = require("../network/request");
const { setSessionKey, clearSessionKey } = require("./sessionCrypto");

const ACCESS_TOKEN_KEY = "authToken";
const REFRESH_TOKEN_KEY = "refreshToken";
const USER_KEY = "userInfo";
const REMEMBER_KEY = "rememberLogin";
const REMEMBER_TIME_KEY = "loginTimestamp";
const DEVICE_ID_KEY = "authDeviceId";
const EXPIRY_DAYS = 7;

function getGlobalData() {
  const app = getApp?.();
  return app?.globalData || null;
}

function setMemoryToken(token) {
  const globalData = getGlobalData();
  if (!globalData) return;
  globalData.authToken = String(token || "");
}

function getMemoryToken() {
  const globalData = getGlobalData();
  return String(globalData?.authToken || "");
}

function setMemoryRefreshToken(token) {
  const globalData = getGlobalData();
  if (!globalData) return;
  globalData.refreshToken = String(token || "");
}

function getMemoryRefreshToken() {
  const globalData = getGlobalData();
  return String(globalData?.refreshToken || "");
}

function setDeviceId(deviceId) {
  const text = String(deviceId || "").trim();
  if (!text) return;
  const globalData = getGlobalData();
  if (globalData) globalData.deviceId = text;
  wx.setStorageSync(DEVICE_ID_KEY, text);
}

function restoreDeviceId() {
  const text = String(wx.getStorageSync(DEVICE_ID_KEY) || "").trim();
  if (text) setDeviceId(text);
  return text;
}

function setRemember(isRemember) {
  wx.setStorageSync(REMEMBER_KEY, !!isRemember);
  if (isRemember) {
    wx.setStorageSync(REMEMBER_TIME_KEY, Date.now());
  } else {
    wx.removeStorageSync(REMEMBER_TIME_KEY);
  }
}

function getRemember() {
  const stored = wx.getStorageSync(REMEMBER_KEY);
  if (stored === false) return false;
  if (stored === true) return true;
  if (stored === "" || stored === undefined || stored === null) return true;
  return Boolean(stored);
}

function isRememberExpired() {
  if (!getRemember()) return true;
  const timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
  if (!timestamp) return true;

  const now = Date.now();
  const diffDays = (now - timestamp) / (1000 * 60 * 60 * 24);
  return diffDays > EXPIRY_DAYS;
}

function isRememberWindowExpired() {
  if (!getRemember()) return false;
  const timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
  if (!timestamp) return true;

  const now = Date.now();
  const diffDays = (now - timestamp) / (1000 * 60 * 60 * 24);
  return diffDays > EXPIRY_DAYS;
}

function getStoredToken() {
  if (isRememberExpired()) return "";
  return readStoredToken(ACCESS_TOKEN_KEY);
}

function getToken() {
  if (isRememberWindowExpired()) {
    clearToken();
    setUserInfo(null);
    return "";
  }
  return getMemoryToken() || getStoredToken();
}

function setToken(token, options = {}) {
  const { persist = false, encKey, expiresIn } = options;
  if (Object.prototype.hasOwnProperty.call(options, "encKey")) {
    setSessionKey(encKey, token, expiresIn);
  }
  setMemoryToken(token);
  if (persist) {
    wx.setStorageSync(ACCESS_TOKEN_KEY, String(token || ""));
  }
}

function clearToken() {
  clearSessionKey();
  setMemoryToken("");
  setMemoryRefreshToken("");
  wx.removeStorageSync(ACCESS_TOKEN_KEY);
  wx.removeStorageSync(REFRESH_TOKEN_KEY);
  wx.removeStorageSync(REMEMBER_KEY);
  wx.removeStorageSync(REMEMBER_TIME_KEY);
}

function getUserInfo() {
  return wx.getStorageSync(USER_KEY) || null;
}

function setUserInfo(userInfo) {
  if (userInfo) {
    wx.setStorageSync(USER_KEY, userInfo);
    return;
  }
  wx.removeStorageSync(USER_KEY);
}

function isLoggedIn() {
  return Boolean(getToken());
}

function ensureLogin({ showToast = true, redirectToLogin = true } = {}) {
  if (isLoggedIn()) return true;
  if (showToast) {
    wx.showToast({ title: "请先登录", icon: "none" });
  }
  if (redirectToLogin) {
    wx.navigateTo({ url: "/pages/login/index?forceTerms=1" });
  }
  return false;
}

/**
 * 显示登录确认弹窗
 * @param {Object} options
 * @param {string} options.title 弹窗标题
 * @param {string} options.content 弹窗内容
 * @param {string} options.confirmText 确认按钮文字
 * @param {string} options.cancelText 取消按钮文字
 * @returns {Promise<boolean>} 用户是否确认登录
 */
function showLoginModal({
  title = "提示",
  content = "登录可使用该功能，是否登录？",
  confirmText = "去登录",
  cancelText = "取消",
} = {}) {
  return new Promise((resolve) => {
    wx.showModal({
      title,
      content,
      confirmText,
      cancelText,
      confirmColor: "#2979ff",
      success: (res) => {
        if (res.confirm) {
          wx.navigateTo({
            url: "/pages/login/index?forceTerms=1",
          });
          resolve(true);
        } else {
          resolve(false);
        }
      },
      fail: () => resolve(false),
    });
  });
}

async function fetchMe() {
  try {
    const res = await request({ url: "/auth/me", method: "GET" });
    if (res.statusCode === 200 && res.data) {
      const cached = getUserInfo() || {};
      const merged =
        !res.data.login_date && cached.login_date
          ? { ...res.data, login_date: cached.login_date }
          : res.data;

      setUserInfo(merged);
      return merged;
    }
    return null;
  } catch (e) {
    return null;
  }
}

function getRefreshToken() {
  const memoryToken = getMemoryRefreshToken();
  if (memoryToken) return memoryToken;
  if (isRememberExpired()) return "";
  return readStoredToken(REFRESH_TOKEN_KEY);
}

function setRefreshToken(token, { persist = false } = {}) {
  setMemoryRefreshToken(token);
  if (!persist) return;
  wx.setStorageSync(REFRESH_TOKEN_KEY, String(token || ""));
}

function restoreSession() {
  restoreDeviceId();
  const persisted = readStoredToken(ACCESS_TOKEN_KEY);
  if ((!persisted && wx.getStorageSync(ACCESS_TOKEN_KEY)) ||
      (!readStoredToken(REFRESH_TOKEN_KEY) && wx.getStorageSync(REFRESH_TOKEN_KEY))) {
    clearToken();
    setUserInfo(null);
    return false;
  }
  if (!persisted) return false;

  if (!getRemember()) return false;

  let timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
  if (!timestamp) {
    wx.setStorageSync(REMEMBER_KEY, true);
    wx.setStorageSync(REMEMBER_TIME_KEY, Date.now());
    timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
  }

  const now = Date.now();
  const diffDays = (now - Number(timestamp)) / (1000 * 60 * 60 * 24);
  if (!timestamp || diffDays > EXPIRY_DAYS) {
    clearToken();
    setUserInfo(null);
    return false;
  }
  setMemoryToken(persisted);
  return true;
}

function onLoginSuccess({
  token,
  accessToken,
  refreshToken,
  deviceId,
  user,
  remember = false,
}) {
  const nextAccessToken = accessToken || token || "";
  setToken(nextAccessToken, { persist: false });
  setUserInfo(user);
  if (deviceId) {
    setDeviceId(deviceId);
  }
  const nextRefreshToken = refreshToken || "";
  if (nextRefreshToken) {
    setRefreshToken(nextRefreshToken, { persist: remember });
  } else {
    setMemoryRefreshToken("");
    wx.removeStorageSync(REFRESH_TOKEN_KEY);
  }
  if (remember) {
    setRemember(true);
    setToken(nextAccessToken, { persist: true });
    return;
  }
  setRemember(false);
  wx.removeStorageSync(ACCESS_TOKEN_KEY);
  wx.removeStorageSync(REFRESH_TOKEN_KEY);
}

function isValidUser(user) {
  if (!user) return false;

  // 获取关键字段，兼容 snake_case 和 camelCase
  const nickname = user.nick_name || user.nickname || user.nickName || "";
  const realName = user.real_name || user.realName || "";
  const phone = user.phonenumber || user.phone || user.phoneNumber || "";
  const userName = user.user_name || user.username || user.userName || "";

  // 检查是否为后端自动注册的用户（特征：无真实姓名且昵称为掩码手机号）
  // 注意：如果用户明确有用户名或手机号，通常视为有效用户
  const isAutoGenerated = !realName && /^\d{3}\*\*\*\*\d{4}$/.test(nickname);

  // 额外校验：必须有有效标识（手机号或用户名）
  const hasIdentifier = phone || userName;

  return !isAutoGenerated && hasIdentifier;
}

async function logout() {
  await request({ url: "/auth/logout", method: "POST" }).catch(() => null);
  clearToken();
  setUserInfo(null);
  const app = getApp?.();
  if (app?.globalData) {
    app.globalData.userInfo = null;
    app.globalData.urgentShownMap = {};
  }
}

module.exports = {
  getToken,
  setToken,
  clearToken,
  getUserInfo,
  setUserInfo,
  isLoggedIn,
  ensureLogin,
  showLoginModal,
  fetchMe,
  onLoginSuccess,
  isValidUser,
  logout,
  setRemember,
  getRemember,
  isRememberExpired,
  getRefreshToken,
  restoreSession,
};
