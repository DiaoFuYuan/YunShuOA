const CryptoJS = require("../vendor/cryptoJs.js");

// 会话密钥挂在 App.globalData 上共享：
// 页面切换、子包模块重新实例化、逻辑层复用但模块缓存被回收时，
// 都不会丢掉当前 token 对应的密钥（只放模块变量会出现“切页面就取不到密钥”）。
const GLOBAL_SESSION_KEY = "__sessionCrypto";

// 无 App 实例（单元测试或启动极早期）时的兜底存储
let fallbackSession;

function getSharedStore() {
  if (typeof getApp !== "function") return null;

  let app = null;
  try {
    app = getApp();
  } catch (e) {
    return null;
  }
  if (!app) return null;

  if (!app.globalData) app.globalData = {};
  return app.globalData;
}

function readSession() {
  const store = getSharedStore();
  const shared = store ? store[GLOBAL_SESSION_KEY] : null;
  if (shared) {
    // 模块级变量只做本地缓存，真实来源始终是 globalData
    fallbackSession = shared;
    return shared;
  }
  return fallbackSession;
}

function writeSession(next) {
  fallbackSession = next;
  const store = getSharedStore();
  if (store) store[GLOBAL_SESSION_KEY] = next;
  return next;
}

function setSessionKey(hex, token, expiresIn = 900) {
  const key = typeof hex === "string" && /^[\da-f]{64}$/i.test(hex)
    ? CryptoJS.enc.Hex.parse(hex)
    : null;
  writeSession({
    token,
    expiresAt: Date.now() + (Number(expiresIn) || 900) * 1000,
    crypto: key && {
      encKey: CryptoJS.HmacSHA256("enc", key),
      macKey: CryptoJS.HmacSHA256("mac", key),
    },
  });
}

function clearSessionKey(token) {
  const current = readSession();
  if (token === undefined || current?.token === token) writeSession(undefined);
}

function getSessionCrypto(token) {
  const current = readSession();
  if (current?.token === token && current.expiresAt > Date.now()) return current.crypto;
  return null;
}

function toWordArray(bytes) {
  const words = [];
  for (let i = 0; i < bytes.length; i++) {
    words[i >>> 2] |= bytes[i] << (24 - (i % 4) * 8);
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}

function getRandomIv() {
  if (typeof wx === "undefined" || typeof wx.getRandomValues !== "function") {
    return Promise.resolve(CryptoJS.lib.WordArray.random(16));
  }
  return new Promise((resolve, reject) => {
    wx.getRandomValues({
      length: 16,
      success: ({ randomValues }) => {
        if (randomValues?.byteLength !== 16) {
          reject(new Error("无法生成加密随机数"));
          return;
        }
        resolve(toWordArray(new Uint8Array(randomValues)));
      },
      fail: reject,
    });
  });
}

function encodePayload(words) {
  return CryptoJS.enc.Base64.stringify(words).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function invalidEnvelope(code, message) {
  return Object.assign(new Error(message), { code });
}

async function encryptPayload(data, { encKey, macKey }) {
  const iv = await getRandomIv();
  const ciphertext = CryptoJS.AES.encrypt(JSON.stringify(data), encKey, { iv }).ciphertext;
  const message = iv.clone().concat(ciphertext);
  return encodePayload(message.concat(CryptoJS.HmacSHA256(message, macKey)));
}

function decryptPayload(payload, { encKey, macKey }) {
  const encoded = payload.replace(/=+$/, "");
  const paddingLength = payload.length - encoded.length;
  const expectedPadding = (4 - encoded.length % 4) % 4;
  if (!/^[\w-]+$/.test(encoded) || (paddingLength && paddingLength !== expectedPadding)) {
    throw invalidEnvelope("INVALID_ENCODING", "会话密文格式错误");
  }
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = CryptoJS.enc.Base64.parse(base64);
  if (decoded.sigBytes < 64 || decoded.sigBytes % 16 !== 0 || encodePayload(decoded) !== encoded) {
    throw invalidEnvelope("INVALID_ENCODING", "会话密文格式错误");
  }

  const tagStart = (decoded.sigBytes - 32) / 4;
  const message = CryptoJS.lib.WordArray.create(decoded.words.slice(0, tagStart));
  const expected = CryptoJS.HmacSHA256(message, macKey);
  let mismatch = 0;
  for (let i = 0; i < 8; i++) {
    mismatch |= expected.words[i] ^ decoded.words[tagStart + i];
  }
  if (mismatch !== 0) throw invalidEnvelope("INVALID_HMAC", "会话密文 HMAC 校验失败");

  const iv = CryptoJS.lib.WordArray.create(decoded.words.slice(0, 4));
  const ciphertext = CryptoJS.lib.WordArray.create(decoded.words.slice(4, tagStart));
  const plain = CryptoJS.AES.decrypt({ ciphertext }, encKey, { iv });
  return JSON.parse(plain.toString(CryptoJS.enc.Utf8));
}

module.exports = {
  setSessionKey,
  clearSessionKey,
  getSessionCrypto,
  encryptPayload,
  decryptPayload,
};
