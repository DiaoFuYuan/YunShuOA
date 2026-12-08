const JSEncryptModule = require("./vendor/jsencrypt");

const { request } = require("../../utils/network/request");

const PUBLIC_KEY_CACHE_KEY = "authPublicKey";
const PUBLIC_KEY_TTL_MS = 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 2 * 60 * 1000;
const EXPIRY_SKEW_MS = 10 * 1000;

function getJSEncrypt() {
  const mod = JSEncryptModule;
  return mod.JSEncrypt || mod.default || mod;
}

function getNow() {
  return Date.now();
}

function unwrapData(response) {
  const payload = response && response.data ? response.data : response || {};
  if (payload && typeof payload === "object") {
    if (payload.data && typeof payload.data === "object") return payload.data;
    if (payload.result && typeof payload.result === "object") return payload.result;
  }
  return payload;
}

function createSecuritySetupError(message, response) {
  const statusCode = Number(response?.statusCode || 0);
  const err = new Error(
    statusCode === 404
      ? `${message}：后端接口未部署或路径不一致`
      : message,
  );
  err.statusCode = statusCode;
  err.data = response?.data;
  err.isLoginSecuritySetupError = true;
  return err;
}

function normalizeExpiresAt(value, fallbackTtlMs, now = getNow()) {
  if (value !== undefined && value !== null && value !== "") {
    if (typeof value === "number") {
      return value > 100000000000 ? value : value * 1000;
    }

    const text = String(value).trim();
    if (/^\d+$/.test(text)) {
      const numeric = Number(text);
      return numeric > 100000000000 ? numeric : numeric * 1000;
    }

    const parsed = new Date(text).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }

  return now + fallbackTtlMs;
}

function isFresh(entry, now = getNow()) {
  return Boolean(entry && Number(entry.expiresAt || 0) - EXPIRY_SKEW_MS > now);
}

function readStorage(key) {
  try {
    if (typeof wx === "undefined" || typeof wx.getStorageSync !== "function") return null;
    return wx.getStorageSync(key) || null;
  } catch (e) {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (typeof wx !== "undefined" && typeof wx.setStorageSync === "function") {
      wx.setStorageSync(key, value);
    }
  } catch (e) {
    // Cache writes are opportunistic; login can continue with in-memory values.
  }
}

function removeStorage(key) {
  try {
    if (typeof wx !== "undefined" && typeof wx.removeStorageSync === "function") {
      wx.removeStorageSync(key);
    }
  } catch (e) {
    // Cache cleanup is best-effort; forced fetch still bypasses cached entries.
  }
}

function clearPublicKeyCache() {
  removeStorage(PUBLIC_KEY_CACHE_KEY);
}

function stringifyErrorData(data) {
  if (!data) return "";
  if (typeof data === "string") return data;
  if (typeof data === "object") {
    return [
      data.detail,
      data.message,
      data.msg,
      data.error,
      JSON.stringify(data),
    ].filter(Boolean).join(" ");
  }
  return String(data);
}

function isPublicKeyRefreshRequired(responseOrData) {
  const data = responseOrData && responseOrData.data !== undefined
    ? responseOrData.data
    : responseOrData;
  const text = stringifyErrorData(data).toLowerCase();
  if (text.includes("password decryption failed")) return true;
  return (
    text.includes("public key") &&
    (text.includes("expired") ||
      text.includes("rotated") ||
      text.includes("refresh public-key") ||
      text.includes("refresh publickey"))
  );
}

function normalizePublicKeyText(value) {
  let text = String(value || "").trim();
  if (!text) return "";

  text = text
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  if (/-----BEGIN [A-Z ]*PUBLIC KEY-----/.test(text)) return text;

  const compact = text.replace(/\s+/g, "");
  if (/^[A-Za-z0-9+/=]+$/.test(compact)) {
    const lines = compact.match(/.{1,64}/g) || [];
    return [
      "-----BEGIN PUBLIC KEY-----",
      ...lines,
      "-----END PUBLIC KEY-----",
    ].join("\n");
  }

  return text;
}

function normalizePublicKey(response, now = getNow()) {
  const data = unwrapData(response);
  const publicKey = normalizePublicKeyText(
    data.public_key || data.publicKey || data.publickey || data.pem || data.key || "",
  );
  if (!publicKey) {
    throw new Error("登录公钥缺失");
  }

  return {
    kid: String(data.kid || data.key_id || data.keyId || data.id || "").trim(),
    publicKey,
    alg: String(data.alg || data.algorithm || "RSA").trim(),
    expiresAt: normalizeExpiresAt(data.expires_at || data.expiresAt, PUBLIC_KEY_TTL_MS, now),
  };
}

function normalizeChallenge(response, now = getNow()) {
  const data = unwrapData(response);
  const challengeId = String(
    data.challenge_id || data.challengeId || data.id || data.challenge || "",
  ).trim();
  const nonce = String(data.nonce || data.challenge_nonce || data.challengeNonce || "").trim();

  if (!challengeId || !nonce) {
    throw new Error("登录安全挑战参数缺失");
  }

  return {
    challengeId,
    nonce,
    expiresAt: normalizeExpiresAt(data.expires_at || data.expiresAt, CHALLENGE_TTL_MS, now),
  };
}

async function getPublicKey({ force = false } = {}) {
  if (force) clearPublicKeyCache();
  const cached = readStorage(PUBLIC_KEY_CACHE_KEY);
  if (!force && isFresh(cached)) return cached;

  const res = await request({
    url: "/auth/publickey",
    method: "GET",
    allowUnauth: true,
    skipAuth: true,
    enableEncryption: false,
  });

  if (!res || res.statusCode !== 200) {
    throw createSecuritySetupError("获取登录公钥失败", res);
  }

  const key = normalizePublicKey(res);
  writeStorage(PUBLIC_KEY_CACHE_KEY, key);
  return key;
}

async function getChallenge() {
  const res = await request({
    url: "/auth/challenge",
    method: "POST",
    allowUnauth: true,
    skipAuth: true,
    enableEncryption: false,
  });

  if (!res || res.statusCode !== 200) {
    throw createSecuritySetupError("获取登录安全挑战失败", res);
  }

  return normalizeChallenge(res);
}

function encryptPassword(password, publicKey) {
  const text = String(password || "");
  const keyText = String(publicKey || "").trim();
  if (!text || !keyText) {
    throw new Error("登录加密参数缺失");
  }

  const JSEncrypt = getJSEncrypt();
  const encryptor = new JSEncrypt();
  encryptor.setPublicKey(keyText);
  const encrypted = encryptor.encrypt(text);
  if (!encrypted) {
    throw new Error("密码加密失败，请刷新页面重试");
  }
  return encrypted;
}

function buildChallengeFields(challenge, now = getNow()) {
  if (!isFresh(challenge, now)) {
    throw new Error("登录安全挑战已过期");
  }
  return {
    challenge_id: challenge.challengeId,
    nonce: challenge.nonce,
  };
}

async function buildPasswordLoginPayload({
  phone,
  password,
  nickname = "",
  avatar_url = "",
  forcePublicKey = false,
} = {}) {
  const [publicKey, challenge] = await Promise.all([
    getPublicKey({ force: forcePublicKey }),
    getChallenge(),
  ]);

  return {
    phone,
    password_cipher: encryptPassword(password, publicKey.publicKey),
    kid: publicKey.kid,
    ...buildChallengeFields(challenge),
    nickname,
    avatar_url,
  };
}

async function buildSendCodePayload({ phone } = {}) {
  const challenge = await getChallenge();
  return {
    phone,
    ...buildChallengeFields(challenge),
  };
}

async function buildPhoneCodeLoginPayload({
  phone,
  code,
  nickname = "",
  avatar_url = "",
} = {}) {
  const challenge = await getChallenge();
  return {
    phone,
    verify_code: code,
    ...buildChallengeFields(challenge),
    nickname,
    avatar_url,
  };
}

function prefetchLoginSecurity() {
  return getPublicKey().catch(() => null);
}

module.exports = {
  buildPasswordLoginPayload,
  buildSendCodePayload,
  buildPhoneCodeLoginPayload,
  prefetchLoginSecurity,
  getPublicKey,
  getChallenge,
  clearPublicKeyCache,
  isPublicKeyRefreshRequired,
  encryptPassword,
  normalizeExpiresAt,
  normalizePublicKey,
  normalizeChallenge,
  buildChallengeFields,
  isFresh,
  createSecuritySetupError,
};
