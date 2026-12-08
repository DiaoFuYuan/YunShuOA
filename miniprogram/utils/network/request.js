const {
  setSessionKey, clearSessionKey, getSessionCrypto, encryptPayload, decryptPayload,
} = require("../session/sessionCrypto");

// 部署前请替换为你的后端地址；此处为开源占位域名。
const DEFAULT_BASE_URL = "https://api.example.com/api";
const ENABLE_ENCRYPTION = true; // 开关：是否启用全文加密（后端已就绪）

let isLoggingOut = false;
let refreshPromise = null;
let lastRefresh = null;
let refreshRetryAt = 0;
// 最近一次刷新的失败性质：hard=true 表示服务端明确拒绝（只能重新登录），
// hard=false 表示限流/网络等临时故障（保留登录态，稍后重试）。
let lastRefreshFailure = null;

const AUTH_BOOTSTRAP_PATH = /^\/auth\/(?:publickey|challenge|send-code|refresh|phone\/(?:login|code-login)|wechat(?:\/.*)?)\/?$/;

const TOKEN_PREFIX = "enc:";
const ACCESS_TOKEN_KEY = "authToken";
const REFRESH_TOKEN_KEY = "refreshToken";
const REMEMBER_KEY = "rememberLogin";
const REMEMBER_TIME_KEY = "loginTimestamp";
const DEVICE_ID_KEY = "authDeviceId";
const EXPIRY_DAYS = 7; // 与 utils/session/auth.js 保持一致(7 天免登录窗口)

function getGlobalData() {
  const app = getApp?.();
  return app?.globalData || null;
}

function shouldPersistSession() {
  try {
    return wx.getStorageSync(REMEMBER_KEY) !== false;
  } catch (e) {
    return true;
  }
}

function normalizeBaseUrl(raw) {
  const value = String(raw || "").trim().replace(/\/+$/g, "");
  if (!value) return "";

  if (/^https?:\/\/(?:www\.)?api\.example\.com(?:\/api)?$/i.test(value)) {
    return DEFAULT_BASE_URL;
  }

  return value;
}

function isReleaseEnv() {
  try {
    return wx.getAccountInfoSync().envVersion === "release";
  } catch (e) {
    return false;
  }
}

function readStoredToken(key) {
  const token = wx.getStorageSync(key);
  return typeof token === "string" && !token.startsWith(TOKEN_PREFIX) ? token : "";
}

function getRefreshToken() {
  const memoryToken = String(getGlobalData()?.refreshToken || "");
  if (memoryToken) return memoryToken;
  return readStoredToken(REFRESH_TOKEN_KEY);
}

function setMemoryRefreshToken(token) {
  const globalData = getGlobalData();
  if (!globalData) return;
  globalData.refreshToken = String(token || "");
}

function getDeviceId() {
  const memoryDeviceId = String(getGlobalData()?.deviceId || "").trim();
  if (memoryDeviceId) return memoryDeviceId;
  try {
    return String(wx.getStorageSync(DEVICE_ID_KEY) || "").trim();
  } catch (e) {
    return "";
  }
}

function setDeviceId(deviceId) {
  const text = String(deviceId || "").trim();
  if (!text) return;
  const globalData = getGlobalData();
  if (globalData) globalData.deviceId = text;
  try {
    wx.setStorageSync(DEVICE_ID_KEY, text);
  } catch (e) {
    // Device binding is optional for refresh; storage failures should not break login.
  }
}

function buildRefreshPayload(refreshToken) {
  const payload = { refresh_token: refreshToken };
  const deviceId = getDeviceId();
  if (deviceId) payload.device_id = deviceId;
  return payload;
}

function normalizeAuthText(data) {
  if (!data) return "";
  if (typeof data === "string") return data.trim();
  return String(data.detail || data.message || data.msg || "").trim();
}

function redactSensitiveLogData(value) {
  if (Array.isArray(value)) return value.map(redactSensitiveLogData);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).reduce((safe, key) => {
    safe[key] = /^(?:key|enc_key|token|access_token|refresh_token|refreshToken|amap_key|amap_web_service_key|tencent_map_key|securityjscode|sec_code_debug)$/i.test(key)
      ? "***"
      : redactSensitiveLogData(value[key]);
    return safe;
  }, {});
}

function parseResponseJson(data) {
  if (typeof data !== "string") return data;
  try {
    return JSON.parse(data);
  } catch (e) {
    return data;
  }
}

function isSessionRevoked(text) {
  const normalized = String(text || "").toLowerCase();
  return normalized.includes("session revoked");
}

function isAccessTokenExpired(text) {
  const normalized = String(text || "").toLowerCase();
  return (
    normalized.includes("token expired") ||
    normalized.includes("expired access token") ||
    normalized.includes("invalid or expired access token") ||
    normalized.includes("invalid access token")
  );
}

function ensureRememberTimestamp() {
  const storedRemember = wx.getStorageSync(REMEMBER_KEY);
  if (storedRemember === false) return;
  let timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
  if (!timestamp) {
    wx.setStorageSync(REMEMBER_KEY, true);
    wx.setStorageSync(REMEMBER_TIME_KEY, Date.now());
  }
}

function setAccessToken(token) {
  const text = String(token || "");
  if (!text) return;
  const app = getApp?.();
  if (app?.globalData) {
    app.globalData.authToken = text;
  }
  if (!shouldPersistSession()) {
    wx.removeStorageSync(ACCESS_TOKEN_KEY);
    return;
  }
  ensureRememberTimestamp();
  wx.setStorageSync(ACCESS_TOKEN_KEY, text);
}

function setRefreshToken(token) {
  const text = String(token || "");
  if (!text) return;
  setMemoryRefreshToken(text);
  if (!shouldPersistSession()) {
    wx.removeStorageSync(REFRESH_TOKEN_KEY);
    return;
  }
  ensureRememberTimestamp();
  wx.setStorageSync(REFRESH_TOKEN_KEY, text);
}

function recordRefreshFailure(failure) {
  lastRefreshFailure = failure ? { ...failure, at: Date.now() } : null;
}

function refreshAccessToken(token = getAuthToken()) {
  const currentToken = getAuthToken();
  if (token !== currentToken) {
    const alreadyRefreshed = lastRefresh?.previous === token && lastRefresh.next === currentToken;
    if (alreadyRefreshed) return Promise.resolve(currentToken);
    // 登录态已被别的请求换新（例如刚重新登录），调用方重读当前会话即可
    recordRefreshFailure(null);
    return Promise.resolve("");
  }
  if (refreshPromise?.token === token) return refreshPromise.promise;
  if (Date.now() < refreshRetryAt) {
    recordRefreshFailure({ statusCode: 429, hard: false, retryAt: refreshRetryAt });
    return Promise.resolve("");
  }
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    recordRefreshFailure({ statusCode: 401, hard: true, reason: "NO_REFRESH_TOKEN" });
    return Promise.resolve("");
  }

  const pending = { token };
  pending.promise = request({
    url: "/auth/refresh",
    method: "POST",
    data: buildRefreshPayload(refreshToken),
    timeout: 15000,
    allowUnauth: true,
  })
    .then(({ statusCode, data, header }) => {
      if (statusCode === 429) {
        const retryAfter = String(getResponseHeader(header, "retry-after") ?? "").trim();
        const now = Date.now();
        const deadline = /^\d+$/.test(retryAfter)
          ? now + Number(retryAfter) * 1000
          : Date.parse(retryAfter);
        refreshRetryAt = Number.isFinite(deadline) ? Math.max(now + 1000, deadline) : now + 60000;
        recordRefreshFailure({ statusCode: 429, hard: false, retryAt: refreshRetryAt });
        return "";
      }
      if (getAuthToken() !== token || getRefreshToken() !== refreshToken) {
        recordRefreshFailure(null);
        return "";
      }
      if (statusCode === 401 || statusCode === 403) {
        recordRefreshFailure({ statusCode, hard: true });
        handleAuthInvalid();
        return "";
      }
      if (statusCode !== 200) {
        // 5xx 等临时故障：保留登录态，稍后再试
        recordRefreshFailure({ statusCode, hard: false });
        return "";
      }

      const nextAccessToken = String(data?.access_token || data?.token || "");
      if (!nextAccessToken) {
        recordRefreshFailure({ statusCode, hard: true, reason: "EMPTY_ACCESS_TOKEN" });
        return "";
      }
      setDeviceId(data.device_id || data.deviceId);
      setSessionKey(data.enc_key, nextAccessToken, data.expires_in);
      setAccessToken(nextAccessToken);
      lastRefresh = { previous: token, next: nextAccessToken };
      const nextRefreshToken = data.refresh_token || data.refreshToken;
      if (nextRefreshToken) {
        // 服务端未轮换 refresh token 时保留原值，否则下一次刷新会直接失效
        setRefreshToken(nextRefreshToken);
      }
      refreshRetryAt = 0;
      recordRefreshFailure(null);
      return nextAccessToken;
    })
    .catch(() => {
      // 网络异常：保留登录态，3 秒后允许再次刷新
      refreshRetryAt = Date.now() + 3000;
      recordRefreshFailure({ statusCode: 0, hard: false, retryAt: refreshRetryAt });
      return "";
    })
    .finally(() => {
      if (refreshPromise === pending) refreshPromise = null;
    });

  refreshPromise = pending;
  return pending.promise;
}

function buildSessionKeyError(statusCode, message) {
  const error = new Error(message);
  error.code = "SESSION_KEY_UNAVAILABLE";
  error.statusCode = statusCode;
  error.data = { code: "SESSION_KEY_UNAVAILABLE", detail: message };
  return error;
}

function isRecoverableRefreshFailure() {
  if (refreshPromise) return true;
  if (Date.now() < refreshRetryAt) return true;
  return Boolean(lastRefreshFailure && !lastRefreshFailure.hard);
}

async function refreshRequiredSessionKey(token) {
  const nextToken = await refreshAccessToken(token);
  const currentToken = getAuthToken();
  if (nextToken && currentToken === nextToken && getSessionCrypto(nextToken)) return nextToken;
  if (currentToken && currentToken === (nextToken || token) && !isRecoverableRefreshFailure()) {
    handleAuthInvalid();
  }
  return "";
}

/**
 * 为本次请求解析出可用会话。
 * 密钥缺失时先刷新；刷新仍拿不到密钥时按接口性质处理，不再直接抛
 * “暂时无法获取会话密钥”把整页打空：
 * - 公共接口（allowUnauth）→ 退化为明文访客请求；
 * - 受保护接口 + 临时故障 → 抛 429，保留登录态；
 * - 受保护接口 + 刷新被拒 → 清登录态并抛 401。
 */
async function acquireSession({ token, allowUnauth = false, retried = false } = {}) {
  const hadToken = Boolean(String(token || ""));
  let nextToken = String(token || "");
  let sessionCrypto = nextToken ? getSessionCrypto(nextToken) : null;

  if (nextToken && !sessionCrypto && !retried) {
    await refreshAccessToken(nextToken);
    // 并发刷新时 token 可能已被别的请求换新，一律以当前登录态为准
    nextToken = getAuthToken();
    sessionCrypto = nextToken ? getSessionCrypto(nextToken) : null;
  }

  if (sessionCrypto) return { token: nextToken, sessionCrypto };
  // 公共接口与重试请求：拿不到密钥就按明文发，交给服务端与访客重试分支处理
  if (allowUnauth || retried) return { token: nextToken, sessionCrypto: null };
  // 本来就没有登录态：保持原来的“访客请求 → 401 → 提示登录”路径
  if (!hadToken) return { token: nextToken, sessionCrypto: null };

  // 原本有登录态却拿不到可用的会话密钥
  const lostSession = !nextToken;
  if (!lostSession && isRecoverableRefreshFailure()) {
    throw buildSessionKeyError(429, "网络繁忙，请稍后重试");
  }
  if (!lostSession) handleAuthInvalid();
  throw buildSessionKeyError(401, "登录已失效，请重新登录");
}

function getProtocolErrorCode(data) {
  return data?.code || data?.error_code || data?.detail?.code || data?.detail?.error_code;
}

function notifyOutdatedEncryptionClient(statusCode, code) {
  if (statusCode !== 400 || code !== "CLIENT_ENCRYPTION_OUTDATED") return false;
  wx.showToast({ title: "小程序版本过旧，请更新后重试", icon: "none", duration: 3000 });
  return true;
}

function unwrapEncryptedResponse(data, sessionCrypto) {
  if (typeof data?.payload !== "string") return data;
  if (!sessionCrypto) throw new Error("收到加密响应，但当前没有会话密钥");
  return decryptPayload(data.payload, sessionCrypto);
}

function getResponseHeader(headers = {}, name) {
  const key = Object.keys(headers || {}).find((field) => field.toLowerCase() === name);
  return headers?.[key];
}

function buildResponseCryptoError(res, requestMode, sessionCrypto, cause) {
  const responseMode = getResponseHeader(res.header, "x-encryption-mode");
  const payload = res.data?.payload;
  const encodingDetails = cause.code === "INVALID_ENCODING" && typeof payload === "string"
    ? { payloadLength: payload.length, usesStandardBase64: /[+/]/.test(payload) }
    : {};
  return {
    statusCode: res.statusCode,
    data: { detail: "响应解密失败" },
    crypto: {
      requestMode,
      responseMode: ["none", "cbc-hmac", "gcm"].includes(responseMode) ? responseMode : undefined,
      reason: !sessionCrypto ? "MISSING_SESSION_KEY" : cause.code || "INVALID_RESPONSE_BODY",
      ...encodingDetails,
    },
  };
}

function buildTransportHeaders(header, token, mode) {
  const headers = { ...header };
  Object.keys(headers).forEach((key) => {
    if (/^(?:authorization|x-session-encryption|x-encryption-mode|x-content-encrypted)$/i.test(key)) {
      delete headers[key];
    }
  });
  if (token) headers.Authorization = `Bearer ${token}`;
  if (mode) headers["X-Encryption-Mode"] = mode;
  if (mode === "cbc-hmac") {
    headers["X-Session-Encryption"] = "true";
    headers["X-Content-Encrypted"] = "true";
  }
  return headers;
}

function getAuthToken() {
  const storedRemember = wx.getStorageSync(REMEMBER_KEY);
  const rememberEnabled = storedRemember !== false;
  if (rememberEnabled) {
    const persisted = readStoredToken(ACCESS_TOKEN_KEY);
    if (persisted) {
      let timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
      if (!timestamp) {
        wx.setStorageSync(REMEMBER_KEY, true);
        wx.setStorageSync(REMEMBER_TIME_KEY, Date.now());
        timestamp = wx.getStorageSync(REMEMBER_TIME_KEY);
      }

      const expired =
        !timestamp ||
        (Date.now() - Number(timestamp)) / (1000 * 60 * 60 * 24) > EXPIRY_DAYS;
      if (expired) {
        handleAuthInvalid();
        return "";
      }
    }
  }

  const globalData = getApp?.()?.globalData || {};
  const memoryToken = String(globalData.authToken || "");
  if (memoryToken) return memoryToken;

  if (!rememberEnabled) return "";

  return readStoredToken(ACCESS_TOKEN_KEY);
}

function handleAuthInvalid() {
  clearSessionKey();
  lastRefresh = null;
  const app = getApp?.();
  const globalData = app?.globalData || {};
  const hasSession = Boolean(
    globalData.authToken ||
      wx.getStorageSync("authToken") ||
      wx.getStorageSync("refreshToken") ||
      wx.getStorageSync("userInfo"),
  );
  if (!hasSession) return;
  if (isLoggingOut) return;
  isLoggingOut = true;

  try {
    getApp?.()?.stopAuthGuard?.();
  } catch (e) {
    console.error("Stop auth guard failed:", e);
  }

  // 清理登录态
  try {
    wx.removeStorageSync("authToken");
    wx.removeStorageSync("refreshToken");
    wx.removeStorageSync("userInfo");
    wx.removeStorageSync("rememberLogin");
    wx.removeStorageSync("loginTimestamp");
    if (app && app.globalData) {
      app.globalData.authToken = "";
      app.globalData.refreshToken = "";
      app.globalData.userInfo = null;
      app.globalData.urgentShownMap = {};
    }
  } catch (e) {
    console.error("Clear login state failed:", e);
  }

  wx.showToast({
    title: "登录已失效，请重新登录",
    icon: "none",
    duration: 2000,
  });

  // 延迟跳转，确保提示能被看到
  setTimeout(() => {
    wx.reLaunch({
      url: "/pages/login/index?forceTerms=1",
      complete: () => {
        isLoggingOut = false;
      },
    });
  }, 1000);
}

function getBaseUrl() {
  if (isReleaseEnv()) {
    try {
      wx.removeStorageSync("apiBaseUrl");
      const globalData = getApp()?.globalData || {};
      if (globalData.apiBaseUrl) globalData.apiBaseUrl = DEFAULT_BASE_URL;
    } catch (e) {
      // Ignore cleanup failures; release requests must still use the fixed origin.
    }
    return DEFAULT_BASE_URL;
  }

  const stored = String(wx.getStorageSync("apiBaseUrl") || "").trim();
  const normalizedStored = normalizeBaseUrl(stored);
  if (normalizedStored) {
    if (stored !== normalizedStored) {
      wx.setStorageSync("apiBaseUrl", normalizedStored);
    }
    return normalizedStored;
  }

  const globalData = getApp()?.globalData || {};
  const globalBaseUrl = String(globalData.apiBaseUrl || "").trim();
  const normalizedGlobalBaseUrl = normalizeBaseUrl(globalBaseUrl);
  if (normalizedGlobalBaseUrl) {
    if (globalBaseUrl !== normalizedGlobalBaseUrl) {
      globalData.apiBaseUrl = normalizedGlobalBaseUrl;
    }
    return normalizedGlobalBaseUrl;
  }

  return DEFAULT_BASE_URL;
}

function buildUrl(url) {
  const baseUrl = getBaseUrl();
  if (!url) return baseUrl;
  if (/^https?:\/\//.test(url)) return url;
  if (url.startsWith("/")) return `${baseUrl}${url}`;
  return `${baseUrl}/${url}`;
}

function extractHttpOrigin(url) {
  const match = /^https?:\/\/[^/]+/i.exec(String(url || "").trim());
  return match ? match[0].toLowerCase() : "";
}

function buildTrustedFileUrl(fileUrl) {
  const finalUrl = buildUrl(fileUrl);
  const finalOrigin = extractHttpOrigin(finalUrl);
  const trustedOrigins = [
    extractHttpOrigin(DEFAULT_BASE_URL),
    extractHttpOrigin(getBaseUrl()),
  ].filter(Boolean);

  if (!/^https:\/\//i.test(finalUrl) || !trustedOrigins.includes(finalOrigin)) {
    throw new Error("不允许访问外部文件地址");
  }

  return finalUrl;
}

async function request({
  url,
  method = "GET",
  data,
  header,
  enableChunked = false,
  timeout,
  enableEncryption,
  allowUnauth = false,
  skipAuth = false,
  _retried,
  success,
  fail,
  complete,
} = {}) {
  let finalUrl = buildUrl(url);
  const path = finalUrl.replace(/^https?:\/\/[^/]+(?:\/api(?=\/|$))?/i, "").split(/[?#]/)[0];
  const bootstrap = AUTH_BOOTSTRAP_PATH.test(path);
  const encryptionEnabledForThisRequest =
    (typeof enableEncryption === "boolean"
      ? enableEncryption
      : ENABLE_ENCRYPTION) && !enableChunked && !bootstrap && !/^\/(?:data|map)(?:\/|$)/.test(path);
  const skipBearer = skipAuth || bootstrap;
  let token = skipBearer ? "" : getAuthToken();
  let sessionCrypto = null;
  if (encryptionEnabledForThisRequest) {
    ({ token, sessionCrypto } = await acquireSession({
      token,
      allowUnauth,
      retried: Boolean(_retried),
    }));
  }
  const mode = sessionCrypto ? "cbc-hmac" : (bootstrap || encryptionEnabledForThisRequest ? "none" : "");
  const finalHeader = buildTransportHeaders(header, token, mode);
  const hasContentType = Object.keys(finalHeader).some(
    (key) => key.toLowerCase() === "content-type",
  );
  if (
    !hasContentType &&
    (bootstrap || method === "POST" || method === "PUT" || method === "PATCH")
  ) {
    finalHeader["content-type"] = "application/json";
  }

  let requestData = data;

  if (sessionCrypto) {
    if (method === "GET") {
      if (data && Object.keys(data).length) {
        const payload = await encryptPayload(data, sessionCrypto);
        const separator = finalUrl.includes("?") ? "&" : "?";
        finalUrl += `${separator}payload=${encodeURIComponent(payload)}`;
      }
      requestData = undefined;
    } else if (method !== "HEAD" && method !== "OPTIONS") {
      Object.keys(finalHeader).forEach((key) => {
        if (key.toLowerCase() === "content-type") delete finalHeader[key];
      });
      finalHeader["content-type"] = "application/json";
      requestData = { payload: await encryptPayload(data ?? {}, sessionCrypto) };
    }
  }

  if (sessionCrypto && (getAuthToken() !== token || getSessionCrypto(token) !== sessionCrypto)) {
    throw new Error("登录状态已变更");
  }

  return new Promise((resolve, reject) => {
    const accountInfo = wx.getAccountInfoSync();
    const isProduction = accountInfo.envVersion === "release";

    if (!isProduction) {
      const safeHeader = { ...(finalHeader || {}) };
      const authStatus = safeHeader.Authorization ? "已携带" : "未携带";
      if (safeHeader.Authorization) safeHeader.Authorization = "Bearer ***";
      console.log(`[Request] ${method} ${finalUrl}`, {
        auth: authStatus,
        header: safeHeader,
        ...(bootstrap ? {} : { data: redactSensitiveLogData(requestData) }),
      });
    }

    // 先解密响应体，确保后续 401/403 检查能读取到真实的错误信息
    const handleSuccess = (res) => {
      const authError = res.statusCode === 401 || res.statusCode === 403;
      let responseData;
      try {
        responseData = encryptionEnabledForThisRequest
          ? unwrapEncryptedResponse(res.data, sessionCrypto)
          : res.data;
      } catch (e) {
        const error = buildResponseCryptoError(res, mode, sessionCrypto, e);
        responseData = error.data;
        if (!authError) {
          if (sessionCrypto && e.code === "INVALID_HMAC" && method === "GET" && !_retried &&
              res.statusCode >= 200 && res.statusCode < 300) {
            refreshAccessToken(token)
              .then((nextToken) => {
                if (!nextToken || getAuthToken() !== nextToken || !getSessionCrypto(nextToken)) {
                  if (fail) fail(error);
                  throw error;
                }
                return request({
                  url, method, data, header, enableChunked, timeout, enableEncryption, allowUnauth, skipAuth,
                  success, fail, _retried: true,
                });
              })
              .then(resolve, reject);
            return;
          }
          if (fail) fail(error);
          reject(error);
          return;
        }
      }

      const currentToken = token && getAuthToken() === token;
      if (authError && currentToken) clearSessionKey(token);

      const protocolCode = getProtocolErrorCode(responseData);
      if (notifyOutdatedEncryptionClient(res.statusCode, protocolCode)) {
        const error = { ...res, data: responseData };
        if (fail) fail(error);
        reject(error);
        return;
      }

      const missingSessionKey = res.statusCode === 401 && protocolCode === "SESSION_KEY_MISSING";
      if (authError && (!allowUnauth || missingSessionKey)) {
        const authText = normalizeAuthText(responseData);
        if (!isProduction) {
          console.warn(`[Request] 收到 ${res.statusCode}，认证错误信息:`, authText || "(加密响应无法解析)");
        }
        if (res.statusCode === 401 && isSessionRevoked(authText)) {
          const finalRes = { ...res, data: responseData };
          if (currentToken) handleAuthInvalid();
          reject(finalRes);
          return;
        }

        if (res.statusCode === 403) {
          const finalRes = { ...res, data: responseData };
          if (currentToken && isSessionRevoked(authText)) handleAuthInvalid();
          reject(finalRes);
          return;
        }

        const canTryRefresh = !_retried && !skipBearer && res.statusCode === 401;
        if (canTryRefresh) {
          if (!isProduction) {
            console.warn(`[Request] 尝试刷新 Token 后重试: ${finalUrl}`);
          }
          const refreshed = missingSessionKey ? refreshRequiredSessionKey(token) : refreshAccessToken(token);
          refreshed
            .then((nextToken) => {
              if (!nextToken || getAuthToken() !== nextToken) {
                const finalRes = { ...res, data: responseData };
                reject(finalRes);
                return;
              }
              request({
                url,
                method,
                data,
                header,
                enableChunked,
                timeout,
                enableEncryption,
                allowUnauth,
                skipAuth,
                success,
                fail,
                _retried: true,
              })
                .then(resolve)
                .catch(reject);
            })
            .catch(() => {
              const finalRes = { ...res, data: responseData };
              reject(finalRes);
            });
          return;
        }

        const finalRes = { ...res, data: responseData };
        if (currentToken) handleAuthInvalid();
        reject(finalRes);
        return;
      }

      if (allowUnauth && res.statusCode === 401 && token) {
        const authText = normalizeAuthText(responseData);
        const revoked = isSessionRevoked(authText);
        if (revoked && currentToken) handleAuthInvalid();
        const refreshed = revoked || _retried ? Promise.resolve("") : refreshAccessToken(token);
        refreshed.then((nextToken) => request({
          url,
          method,
          data,
          header,
          enableChunked,
          timeout,
          enableEncryption,
          allowUnauth,
          skipAuth: !nextToken || nextToken !== getAuthToken(),
          _retried: true,
        }))
          .then(resolve)
          .catch(reject);
        return;
      }

      // 已登录的认证接口也可能签发新会话，例如换绑手机号。
      if (currentToken && res.statusCode >= 200 && res.statusCode < 300 && path.startsWith("/auth/")) {
        const nextToken = responseData?.access_token || responseData?.token;
        if (nextToken && Object.prototype.hasOwnProperty.call(responseData, "enc_key")) {
          setSessionKey(responseData.enc_key, nextToken, responseData.expires_in);
          setAccessToken(nextToken);
          if (responseData.refresh_token) setRefreshToken(responseData.refresh_token);
          if (responseData.device_id) setDeviceId(responseData.device_id);
        }
      }

      if (!isProduction) {
        console.log(
          `[Response] ${finalUrl} Status: ${res.statusCode}`,
          bootstrap ? undefined : redactSensitiveLogData(responseData),
        );
      }

      const finalRes = { ...res, data: responseData };
      if (success) success(finalRes);
      resolve(finalRes);
    };

    const handleFail = (err) => {
      if (!isProduction) {
        console.error(`[Request Failed] ${finalUrl}`, err);
      }
      const message = err?.errMsg || "";
      if (
        /ERR_CONNECTION_REFUSED|ECONNREFUSED|Failed to connect|request:fail/.test(
          message,
        )
      ) {
        wx.showToast({
          title: "无法连接到后端服务，请确认后端已启动",
          icon: "none",
        });
      }
      if (fail) fail(err);
      reject(err);
    };

    const requestTask = wx.request({
      url: finalUrl,
      method,
      data: requestData,
      header: finalHeader,
      enableChunked,
      ...(timeout ? { timeout } : {}),
      success: handleSuccess,
      fail: handleFail,
      complete: (res) => {
        if (complete) complete(res);
      },
    });
    if (requestTask && typeof requestTask.catch === "function") {
      requestTask.catch(() => {});
    }

    if (enableChunked) {
      resolve(requestTask);
    }
  });
}

function requestStream({
  url,
  method = "GET",
  data,
  header,
  enableChunked = true,
  allowUnauth = false,
  skipAuth = false,
  _retried,
  timeout,
  responseType,
  success,
  fail,
  complete,
} = {}) {
  const headerListeners = [];
  const chunkListeners = [];
  let currentTask = null;
  let aborted = false;
  let suppressComplete = false;

  const proxyTask = {
    abort() {
      aborted = true;
      if (currentTask && typeof currentTask.abort === "function") {
        currentTask.abort();
      }
    },
    onChunkReceived(listener) {
      if (typeof listener === "function") {
        chunkListeners.push(listener);
      }
      return proxyTask;
    },
    onHeadersReceived(listener) {
      if (typeof listener === "function") {
        headerListeners.push(listener);
      }
      return proxyTask;
    },
  };

  const emitHeaders = (response) => {
    headerListeners.forEach((listener) => {
      listener(response);
    });
  };

  const emitChunk = (chunk) => {
    chunkListeners.forEach((listener) => {
      listener(chunk);
    });
  };

  const startRequest = (retried = false) => {
    const token = skipAuth ? "" : getAuthToken();
    const finalHeader = buildTransportHeaders(header, token);
    const hasContentType = Object.keys(finalHeader).some(
      (key) => key.toLowerCase() === "content-type",
    );
    if (
      !hasContentType &&
      (method === "POST" || method === "PUT" || method === "PATCH")
    ) {
      finalHeader["content-type"] = "application/json";
    }

    const finalUrl = buildUrl(url);

    const accountInfo = wx.getAccountInfoSync();
    const isProduction = accountInfo.envVersion === "release";
    if (!isProduction) {
      const authStatus = finalHeader.Authorization ? "已携带" : "未携带";
      console.log(`[Request Stream] ${method} ${finalUrl}`, {
        auth: authStatus,
        data: redactSensitiveLogData(data),
      });
    }

    const finalResponseType =
      responseType || (enableChunked ? "arraybuffer" : "text");

    suppressComplete = false;
    const requestTask = wx.request({
      url: finalUrl,
      method,
      data,
      header: finalHeader,
      enableChunked,
      timeout,
      responseType: finalResponseType,
      success: (res) => {
        const responseData = res.statusCode >= 400 ? parseResponseJson(res.data) : res.data;
        const finalRes = { ...res, data: responseData };
        const protocolCode = getProtocolErrorCode(responseData);
        if (notifyOutdatedEncryptionClient(res.statusCode, protocolCode)) {
          if (fail) fail(finalRes);
          return;
        }

        const authError = res.statusCode === 401 || res.statusCode === 403;
        const currentToken = token && !skipAuth && getAuthToken() === token;
        if (authError && currentToken) clearSessionKey(token);
        if (!allowUnauth && authError) {
          const authText = normalizeAuthText(responseData);
          if (res.statusCode === 401 && isSessionRevoked(authText)) {
            if (currentToken) handleAuthInvalid();
            if (fail) fail(finalRes);
            return;
          }

          const canTryRefresh = !retried && !skipAuth && res.statusCode === 401;

          if (canTryRefresh) {
            suppressComplete = true;
            refreshAccessToken(token)
              .then((nextToken) => {
                if (aborted) return;
                if (!nextToken || getAuthToken() !== nextToken) {
                  suppressComplete = false;
                  if (fail) fail(finalRes);
                  if (complete) complete(finalRes);
                  return;
                }
                startRequest(true);
              })
              .catch(() => {
                suppressComplete = false;
                if (fail) fail(finalRes);
                if (complete) complete(finalRes);
              });
            return;
          }

          if (currentToken) handleAuthInvalid();
          if (fail) fail(finalRes);
          return;
        }

        if (success) success(finalRes);
      },
      fail: (err) => {
        if (fail) fail(err);
      },
      complete: (res) => {
        if (!suppressComplete && complete) {
          complete(res);
        }
      },
    });

    currentTask = requestTask;

    if (requestTask && typeof requestTask.onChunkReceived === "function") {
      requestTask.onChunkReceived((chunk) => {
        if (!aborted) emitChunk(chunk);
      });
    }

    if (requestTask && typeof requestTask.onHeadersReceived === "function") {
      requestTask.onHeadersReceived((response) => {
        if (aborted) return;
        if (!allowUnauth && (response?.statusCode === 401 || response?.statusCode === 403)) {
          return;
        }
        emitHeaders(response);
      });
    }

    if (requestTask && typeof requestTask.catch === "function") {
      requestTask.catch(() => {});
    }
  };

  startRequest(!!_retried);
  return proxyTask;
}

async function uploadFile({
  url,
  filePath,
  name = "file",
  formData,
  header,
  enableEncryption = ENABLE_ENCRYPTION,
  allowUnauth = false,
  skipAuth = false,
  onProgress,
  timeout,
  idleTimeout,
  _retried = false,
  success,
  fail,
  complete,
} = {}) {
  const { token, sessionCrypto } = enableEncryption
    ? await acquireSession({
      token: skipAuth ? "" : getAuthToken(),
      allowUnauth,
      retried: _retried,
    })
    : { token: skipAuth ? "" : getAuthToken(), sessionCrypto: null };
  const mode = sessionCrypto ? "cbc-hmac" : (enableEncryption ? "none" : "");
  const finalHeader = buildTransportHeaders(header, token, mode);

  const finalUrl = buildUrl(url);

  return new Promise((resolve, reject) => {
    let retryingUpload = false;
    let nativeFinished = false;
    let completeReported = false;
    let uploadTimer;
    let idleTimer;

    const finishNativeUpload = () => {
      if (nativeFinished) return false;
      nativeFinished = true;
      clearTimeout(uploadTimer);
      clearTimeout(idleTimer);
      return true;
    };

    const reportComplete = (res) => {
      if (retryingUpload || completeReported) return;
      completeReported = true;
      if (complete) complete(res);
    };

    // 解密响应体（uploadFile 返回的可能为字符串）
    const handleSuccess = (res) => {
      if (!finishNativeUpload()) return;
      const authError = res.statusCode === 401 || res.statusCode === 403;
      const rawData = parseResponseJson(res.data);
      let responseData;
      try {
        responseData = enableEncryption ? unwrapEncryptedResponse(rawData, sessionCrypto) : rawData;
      } catch (e) {
        const error = buildResponseCryptoError(res, mode, sessionCrypto, e);
        responseData = error.data;
        if (!authError) {
          if (fail) fail(error);
          reject(error);
          return;
        }
      }
      const currentToken = token && getAuthToken() === token;
      if (authError && currentToken) clearSessionKey(token);

      const protocolCode = getProtocolErrorCode(responseData);
      if (notifyOutdatedEncryptionClient(res.statusCode, protocolCode)) {
        const error = { ...res, data: responseData };
        if (fail) fail(error);
        reject(error);
        return;
      }

      const missingSessionKey = res.statusCode === 401 && protocolCode === "SESSION_KEY_MISSING";
      if (authError && (!allowUnauth || missingSessionKey)) {
        const authText = normalizeAuthText(responseData);
        if (isSessionRevoked(authText)) {
          if (currentToken) handleAuthInvalid();
        } else if (res.statusCode === 401 && !_retried && !skipAuth) {
          retryingUpload = true;
          const refreshed = missingSessionKey ? refreshRequiredSessionKey(token) : refreshAccessToken(token);
          refreshed.then((nextToken) => {
            if (!nextToken || getAuthToken() !== nextToken) {
              const finalRes = { ...res, data: responseData };
              if (fail) fail(finalRes);
              if (complete) complete(finalRes);
              reject(finalRes);
              return;
            }
            uploadFile({
              url, filePath, name, formData, header, enableEncryption, allowUnauth,
              skipAuth, onProgress, timeout, idleTimeout, success, fail, complete, _retried: true,
            }).then(resolve).catch(reject);
          }).catch((error) => {
            if (fail) fail(error);
            if (complete) complete(error);
            reject(error);
          });
          return;
        } else if (res.statusCode === 401 && currentToken) {
          handleAuthInvalid();
        }
        const finalRes = { ...res, data: responseData };
        reject(finalRes);
        return;
      }

      const finalRes = { ...res, data: responseData };
      if (success) success(finalRes);
      resolve(finalRes);
    };

    const handleFail = (err) => {
      if (!finishNativeUpload()) return;
      const error = /timeout|timed out/i.test(err?.errMsg || "")
        ? Object.assign(new Error("文件上传超时，请重试"), err)
        : err;
      reject(error);
      if (fail) fail(error);
    };

    const requestTask = wx.uploadFile({
      url: finalUrl,
      filePath,
      name,
      formData,
      header: finalHeader,
      ...(timeout ? { timeout } : {}),
      success: handleSuccess,
      fail: handleFail,
      complete: reportComplete,
    });

    const abortTimedOutUpload = () => {
      const error = { errMsg: "uploadFile:fail timeout" };
      try {
        handleFail(error);
      } finally {
        try {
          requestTask?.abort?.();
        } finally {
          reportComplete(error);
        }
      }
    };

    const resetIdleTimer = () => {
      clearTimeout(idleTimer);
      if (idleTimeout > 0) idleTimer = setTimeout(abortTimedOutUpload, idleTimeout);
    };
    if (!nativeFinished) {
      if (timeout > 0) uploadTimer = setTimeout(abortTimedOutUpload, timeout);
      resetIdleTimer();
    }

    if ((onProgress || idleTimeout > 0) && requestTask?.onProgressUpdate) {
      let transferred = 0;
      requestTask.onProgressUpdate((event) => {
        if (nativeFinished) return;
        const current = event.totalBytesSent ?? event.progress;
        if (current > transferred && idleTimeout > 0) {
          transferred = current;
          resetIdleTimer();
        }
        onProgress?.(event.progress);
      });
    }
    if (requestTask && typeof requestTask.catch === "function") {
      requestTask.catch(() => {});
    }
  });
}

module.exports = {
  request,
  requestStream,
  uploadFile,
  getBaseUrl,
  buildUrl,
  buildTrustedFileUrl,
  readStoredToken,
};
