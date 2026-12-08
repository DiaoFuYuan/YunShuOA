/* eslint-disable global-require, no-underscore-dangle */
const assert = require("node:assert");
const { test, beforeEach } = require("node:test");

const requestPath = require.resolve("../utils/network/request");
const sessionCryptoPath = require.resolve("../utils/session/sessionCrypto");

const storage = new Map();
let app;
let httpQueue = [];
let sent = [];
let relaunchCount = 0;
let toastTitles = [];

const ENC_KEY = "0123456789abcdef".repeat(4); // 64 位十六进制，与后端 enc_key 同形

function createApp() {
  app = {
    globalData: {},
    stopAuthGuard() {},
  };
  return app;
}

function respond(item, options) {
  if (item.fail) {
    const error = { errMsg: item.errMsg || "request:fail" };
    if (options.fail) options.fail(error);
    if (options.complete) options.complete(error);
    return;
  }
  const res = { statusCode: item.statusCode, data: item.data, header: item.header || {} };
  if (options.success) options.success(res);
  if (options.complete) options.complete(res);
}

global.getApp = () => app;

global.wx = {
  getStorageSync(key) {
    return storage.has(key) ? storage.get(key) : "";
  },
  setStorageSync(key, value) {
    storage.set(key, value);
  },
  removeStorageSync(key) {
    storage.delete(key);
  },
  getAccountInfoSync() {
    return { envVersion: "develop" };
  },
  getRandomValues({ success }) {
    success({ randomValues: new ArrayBuffer(16) });
  },
  showToast(options) {
    toastTitles.push(options && options.title);
  },
  reLaunch(options) {
    relaunchCount += 1;
    if (options && options.complete) options.complete();
  },
  request(options) {
    sent.push({
      url: options.url,
      method: options.method,
      header: { ...(options.header || {}) },
      data: options.data,
    });
    const item = httpQueue.shift();
    if (!item) {
      throw new Error(`未预期的请求: ${options.url}`);
    }
    setTimeout(() => respond(item, options), 0);
    return { abort() {} };
  },
};

function loadRequestLayer() {
  delete require.cache[requestPath];
  delete require.cache[sessionCryptoPath];
  return require("../utils/network/request");
}

function login({ token = "token-1", refreshToken = "refresh-1" } = {}) {
  storage.set("rememberLogin", true);
  storage.set("loginTimestamp", Date.now());
  storage.set("authToken", token);
  storage.set("refreshToken", refreshToken);
  app.globalData.authToken = token;
  app.globalData.refreshToken = refreshToken;
}

beforeEach(() => {
  storage.clear();
  httpQueue = [];
  sent = [];
  relaunchCount = 0;
  toastTitles = [];
  createApp();
});

test("未登录访问公共接口：明文、无 Authorization", async () => {
  const { request } = loadRequestLayer();
  httpQueue.push({ statusCode: 200, data: { categories: [], appsByCategory: {} } });

  const res = await request({ url: "/apps/list", allowUnauth: true });

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].header["X-Encryption-Mode"], "none");
  assert.strictEqual(sent[0].header.Authorization, undefined);
});

test("已登录但缺会话密钥：先明文刷新，再用 cbc-hmac 重发", async () => {
  const { request } = loadRequestLayer();
  login();
  httpQueue.push(
    {
      statusCode: 200,
      data: {
        access_token: "token-2",
        refresh_token: "refresh-2",
        enc_key: ENC_KEY,
        expires_in: 900,
      },
    },
    { statusCode: 200, data: { categories: [], appsByCategory: {} } },
  );

  const res = await request({ url: "/apps/list", allowUnauth: true });

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(sent.length, 2);

  const refreshCall = sent[0];
  assert.match(refreshCall.url, /\/auth\/refresh$/);
  assert.strictEqual(refreshCall.header["X-Encryption-Mode"], "none");
  assert.strictEqual(refreshCall.header.Authorization, undefined);

  const businessCall = sent[1];
  assert.strictEqual(businessCall.header.Authorization, "Bearer token-2");
  assert.strictEqual(businessCall.header["X-Encryption-Mode"], "cbc-hmac");
  assert.strictEqual(businessCall.header["X-Session-Encryption"], "true");
});

test("刷新被 429 限流：公共接口降级明文，不清登录态", async () => {
  const { request } = loadRequestLayer();
  login();
  httpQueue.push(
    { statusCode: 429, data: { detail: "too many requests" }, header: { "retry-after": "20" } },
    { statusCode: 200, data: { categories: [], appsByCategory: {} } },
  );

  const res = await request({ url: "/apps/list", allowUnauth: true });

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(relaunchCount, 0);
  assert.strictEqual(storage.get("authToken"), "token-1");
  assert.strictEqual(sent[1].header["X-Encryption-Mode"], "none");
});

test("受保护接口刷新被 403：清登录态并抛 401，不再抛会话密钥错误", async () => {
  const { request } = loadRequestLayer();
  login();
  httpQueue.push({ statusCode: 403, data: { detail: "invalid refresh token" } });

  await assert.rejects(
    () => request({ url: "/workorders/" }),
    (error) => {
      assert.strictEqual(error.statusCode, 401);
      assert.strictEqual(error.code, "SESSION_KEY_UNAVAILABLE");
      assert.ok(!/会话密钥/.test(error.message));
      return true;
    },
  );

  assert.strictEqual(storage.has("authToken"), false);
  await new Promise((resolve) => {
    setTimeout(resolve, 1100);
  });
  assert.strictEqual(relaunchCount, 1);
});

test("刷新遇网络故障：受保护接口抛 429 并保留登录态", async () => {
  const { request } = loadRequestLayer();
  login();
  httpQueue.push({ fail: true, errMsg: "request:fail timeout" });

  await assert.rejects(
    () => request({ url: "/workorders/" }),
    (error) => {
      assert.strictEqual(error.statusCode, 429);
      assert.ok(!/会话密钥/.test(error.message));
      return true;
    },
  );

  assert.strictEqual(relaunchCount, 0);
  assert.strictEqual(storage.get("authToken"), "token-1");
});

test("会话密钥存于 globalData：模块重新加载后仍可取回", async () => {
  const { request } = loadRequestLayer();
  login();
  httpQueue.push(
    {
      statusCode: 200,
      data: { access_token: "token-2", refresh_token: "refresh-2", enc_key: ENC_KEY },
    },
    { statusCode: 200, data: { categories: [], appsByCategory: {} } },
  );

  await request({ url: "/apps/list", allowUnauth: true });

  assert.ok(app.globalData.__sessionCrypto, "密钥应写入 globalData");

  delete require.cache[sessionCryptoPath];
  const freshCrypto = require("../utils/session/sessionCrypto");
  assert.ok(freshCrypto.getSessionCrypto("token-2"), "新模块实例应能取到同一密钥");
  assert.strictEqual(freshCrypto.getSessionCrypto("token-1"), null);
});
