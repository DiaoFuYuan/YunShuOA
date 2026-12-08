const auth = require("../../utils/session/auth");
const { request, buildUrl } = require("../../utils/network/request");
const themeBehavior = require("../../utils/ui/themeBehavior");
const { formatChinaDateTime } = require("../../utils/format/dateTime");
const {
  buildPasswordLoginPayload,
  buildPhoneCodeLoginPayload,
  buildSendCodePayload,
  isPublicKeyRefreshRequired,
  prefetchLoginSecurity,
} = require("./loginSecurity");

const CODE_TTL_SECONDS = 120;

// 静态图片优先绕过 API 中间层，使用带缓存头的静态资源地址。
// API 路径保留为一次降级重试，避免服务器发布方式切换时登录页无图。
const STATIC_ASSET_ORIGIN = "https://static.example.com";
const BG_IMAGE_URL = `${STATIC_ASSET_ORIGIN}/data/img/login_bg.png`;
const BG_IMAGE_FALLBACK_URL = buildUrl("/data/img/login_bg.png");
const LOGO_IMAGE_URL = `${STATIC_ASSET_ORIGIN}/data/img/logo.png`;

function shouldLogPerf() {
  try {
    return wx.getAccountInfoSync().envVersion !== "release";
  } catch (e) {
    return true;
  }
}

function logPerf(name, payload) {
  if (!shouldLogPerf()) return;
  console.log(`[Perf] ${name}`, payload);
}

function safeJsonStringify(value) {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return "";
  }
}

function extractErrorMessage(data) {
  if (!data) return "";
  if (typeof data === "string") return data.trim();

  const messageLike = data.message ?? data.detail ?? data.msg ?? "";
  if (typeof messageLike === "string") return messageLike.trim();

  if (Array.isArray(messageLike)) {
    const first = messageLike[0];
    if (typeof first === "string") return first.trim();
    if (first && typeof first === "object") {
      const msg = String(first.msg ?? first.message ?? "").trim();
      if (msg) return msg;
      return safeJsonStringify(first);
    }
    return safeJsonStringify(messageLike);
  }

  if (messageLike && typeof messageLike === "object") {
    return safeJsonStringify(messageLike);
  }

  return String(messageLike || "").trim();
}

function buildNormalizedErrorText(data) {
  const message = extractErrorMessage(data);
  const jsonText = data && typeof data === "object" ? safeJsonStringify(data) : "";
  return `${message}\n${jsonText}`.toLowerCase().replace(/\s+/g, "");
}

function resolveLoginFailureText({ statusCode, data, loginType }) {
  const normalized = buildNormalizedErrorText(data);
  const rawText = extractErrorMessage(data);

  const isAccountNotAuthorized =
    statusCode === 404 ||
    normalized.includes("notfound") ||
    normalized.includes("notexist") ||
    normalized.includes("nouser") ||
    normalized.includes("usernot") ||
    normalized.includes("unauthorized") ||
    normalized.includes("forbidden") ||
    normalized.includes("账号不存在") ||
    normalized.includes("用户不存在") ||
    normalized.includes("手机号未创建") ||
    normalized.includes("手机号不存在") ||
    normalized.includes("未授权") ||
    normalized.includes("未注册");

  if (isAccountNotAuthorized) return "当前账号未授权";

  if (
    statusCode === 401 ||
    statusCode === 400 ||
    statusCode === 403 ||
    statusCode === 422
  ) {
    const isPasswordLogin = loginType === "password";
    const isCodeLogin = loginType === "code";

    const isPasswordLike =
      normalized.includes("password") || normalized.includes("密码");
    const isCodeLike =
      normalized.includes("verify_code") ||
      normalized.includes("验证码") ||
      normalized.includes("verify") ||
      normalized.includes("smscode") ||
      normalized.includes("code");

    if (isPasswordLike || (isPasswordLogin && !isCodeLike)) {
      return "密码错误，请重新输入";
    }
    if (isCodeLike || (isCodeLogin && !isPasswordLike)) {
      return "验证码错误，请重新输入";
    }
    return "账号或密码错误";
  }

  if (!rawText && statusCode === 200) return "登录响应缺少 token";

  return rawText || "登录失败";
}

function showLoginSecuritySetupError(err) {
  wx.showModal({
    title: "登录安全接口异常",
    showCancel: false,
    content: `${err?.message || "后端登录安全接口不可用"}\n请确认后端已上线 /auth/publickey 和 /auth/challenge。`,
  });
}

Page({
  behaviors: [themeBehavior],
  data: {
    loginType: "wechat", // 'wechat' | 'code' | 'password' - 默认改为微信一键登录
    phone: "",
    password: "",
    code: "",
    isAgreed: false,
    rememberPassword: true,
    loading: false,
    codeCooldown: 0,
    codeSending: false,
    showPassword: false,
    logoUrl: LOGO_IMAGE_URL,
    bgImage: BG_IMAGE_URL,
    showRemoteBackground: true,
    welcomeChars: "你好，欢迎回来！".split(""),
    animationTrigger: false,
    showTermsModal: false,
    termsGateMode: false,
    showPasswordVerify: false,
    sliderProgress: 0,
    sliderThumbX: 0,
    sliderAnimating: true,
    sliderVerified: false,
    sliderHint: "按住滑块，拖动到最右侧完成验证",
  },

  onLoad() {
    auth.restoreSession();
    prefetchLoginSecurity();
    this.setData({ rememberPassword: true });
    if (auth.isLoggedIn()) {
      wx.switchTab({
        url: "/pages/home/index",
        fail: () => {
          wx.reLaunch({ url: "/pages/home/index" });
        },
      });
      return;
    }

    // 为什么未登录就强制展示条款：服务条款不能默认勾选，重新登录时必须由用户明确确认。
    // 这里统一收口到登录页处理，兼容主动进入与鉴权失效跳转两种场景，避免出现漏弹窗的入口。
    this.setData({
      isAgreed: false,
      showTermsModal: true,
      termsGateMode: true,
    });
  },

  onShow() {
    this.setData({ animationTrigger: false }, () => {
      setTimeout(() => {
        this.setData({ animationTrigger: true });
      }, 50);
    });
  },

  onUnload() {
    this.clearCodeTimer();
  },

  onBackgroundImageError(event) {
    const failedUrl = this.data.bgImage;
    const isProduction = wx.getAccountInfoSync().envVersion === "release";
    if (!isProduction) {
      console.warn("[Login] 背景图片加载失败", {
        url: failedUrl,
        errMsg: event?.detail?.errMsg || "",
      });
    }

    if (failedUrl !== BG_IMAGE_FALLBACK_URL) {
      this.setData({ bgImage: BG_IMAGE_FALLBACK_URL });
      return;
    }

    // 两个线上地址都失败时保留固定渐变，登录功能仍可使用。
    this.setData({ showRemoteBackground: false });
  },

  clearCodeTimer() {
    if (this.codeTimer) {
      clearInterval(this.codeTimer);
      this.codeTimer = null;
    }
  },

  startCodeCooldown(seconds = CODE_TTL_SECONDS) {
    const startSeconds = Number(seconds) || CODE_TTL_SECONDS;
    this.clearCodeTimer();
    this.setData({ codeCooldown: startSeconds });
    this.codeTimer = setInterval(() => {
      const next = (this.data.codeCooldown || 0) - 1;
      if (next <= 0) {
        this.clearCodeTimer();
        this.setData({ codeCooldown: 0 });
        return;
      }
      this.setData({ codeCooldown: next });
    }, 1000);
  },

  // 切换记住密码
  toggleRemember() {
    this.setData({ rememberPassword: true });
  },

  // 切换协议勾选
  toggleAgreement() {
    if (!this.data.isAgreed) {
      // 风险控制：未勾选时不允许直接变为已同意，必须先阅读弹窗并点击确认按钮。
      this.setData({
        showTermsModal: true,
        termsGateMode: true,
      });
      return;
    }
    this.setData({
      isAgreed: false,
    });
  },

  showTerms() {
    this.setData({
      showTermsModal: true,
      termsGateMode: false,
    });
  },

  handleTermsAgree() {
    this.setData({
      isAgreed: true,
      showTermsModal: false,
      termsGateMode: false,
    });
  },

  handleTermsDecline() {
    const next = {
      showTermsModal: false,
      termsGateMode: false,
    };
    if (this.data.termsGateMode) {
      next.isAgreed = false;
    }
    this.setData(next);
  },

  preventTouchMove() {
    // 阻止滚动穿透
  },

  // 切换登录方式
  switchLoginType() {
    this.setData({
      loginType: this.data.loginType === "code" ? "password" : "code",
    });
  },

  switchToPhoneLogin() {
    this.setData({ loginType: "password" });
  },

  switchToWechatLogin() {
    this.setData({ loginType: "wechat" });
  },

  togglePasswordVisible() {
    this.setData({
      showPassword: !this.data.showPassword,
    });
  },

  onPhoneInput(e) {
    const value = e.detail.value;
    this.setData({ 
      phone: value,
      code: "",
      password: "" 
    });
  },

  onPasswordInput(e) {
    const value = e.detail.value;
    this.setData({ password: value });
  },

  onCodeInput(e) {
    const value = e.detail.value;
    this.setData({ code: value });
  },

  async handleGetCode() {
    const { phone, codeCooldown, codeSending } = this.data;
    if (codeCooldown > 0 || codeSending) return;
    if (!phone) {
      wx.showToast({ title: "请先输入手机号", icon: "none" });
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      wx.showToast({ title: "手机号格式不正确", icon: "none" });
      return;
    }

    this.setData({ codeSending: true });

    const resolveErrorText = (res) => {
      let isRelease = false;
      try {
        isRelease = wx.getAccountInfoSync().envVersion === "release";
      } catch (e) {
        isRelease = false;
      }

      const rawText = String(
        res?.data?.message ||
          res?.data?.detail ||
          (typeof res?.data === "string" ? res.data : "") ||
          "",
      ).trim();
      const normalized = rawText.toLowerCase();

      if (normalized.includes("no module named") && normalized.includes("attr")) {
        return isRelease ? "服务异常，请联系管理员" : "服务异常：后端缺少依赖 attrs";
      }

      if ((res?.statusCode || 0) >= 500) {
        return isRelease ? "服务异常，请稍后再试" : rawText || "服务异常";
      }

      return rawText || "发送失败";
    };

    try {
      const payload = await buildSendCodePayload({ phone });
      const res = await request({
        url: "/auth/send-code",
        method: "POST",
        enableEncryption: false,
        allowUnauth: true,
        skipAuth: true,
        data: payload,
      });

      if (res.statusCode === 200) {
        this.startCodeCooldown(CODE_TTL_SECONDS);
        wx.showToast({ title: "验证码已发送", icon: "none" });
        return;
      }

      if (res.statusCode === 404) {
        wx.showToast({ title: "手机号未创建，请联系管理员", icon: "none" });
        return;
      }

      wx.showToast({ title: resolveErrorText(res), icon: "none" });
    } catch (err) {
      if (err?.isLoginSecuritySetupError) {
        showLoginSecuritySetupError(err);
      } else {
        wx.showToast({ title: "发送失败，请稍后再试", icon: "none" });
      }
    } finally {
      this.setData({ codeSending: false });
    }
  },

  handleDisabledMethod() {
    wx.showToast({
      title: "当前功能暂不可用",
      icon: "none",
      duration: 2000
    });
  },

  handleCancelLogin() {
    this.setData({ showTermsModal: false, termsGateMode: false });
    const pages = getCurrentPages();
    if (Array.isArray(pages) && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({
      url: "/pages/home/index",
      fail: () => {
        wx.reLaunch({ url: "/pages/home/index" });
      },
    });
  },

  async handlePhoneLogin() {
    const { phone, password, code, loginType, isAgreed, rememberPassword } =
      this.data;
    const perfStartAt = Date.now();

    if (!isAgreed) {
      wx.showToast({ title: "请先阅读并同意用户协议与隐私政策", icon: "none" });
      return;
    }

    if (!phone) {
      wx.showToast({ title: "请输入手机号", icon: "none" });
      return;
    }

    if (!/^1[3-9]\d{9}$/.test(phone)) {
      wx.showToast({ title: "手机号格式不正确", icon: "none" });
      return;
    }

    if (loginType === "code" && !code) {
      wx.showToast({ title: "请输入验证码", icon: "none" });
      return;
    }

    if (loginType === "password" && !password) {
      wx.showToast({ title: "请输入密码", icon: "none" });
      return;
    }

    this.setData({ loading: true });

    try {
      // 这里的逻辑根据后端实际支持情况调整
      // 目前保留原有的密码登录逻辑
      let res;
      if (loginType === "password") {
        const requestStartAt = Date.now();
        const loginPayloadInput = {
          phone,
          password,
          nickname: "",
          avatar_url: "",
        };
        let payload = await buildPasswordLoginPayload(loginPayloadInput);
        res = await request({
          url: "/auth/phone/login",
          method: "POST",
          allowUnauth: true,
          skipAuth: true,
          enableEncryption: false,
          data: payload,
        });
        logPerf("phone_login_request", {
          ms: Date.now() - requestStartAt,
          statusCode: res?.statusCode,
        });
        if (isPublicKeyRefreshRequired(res)) {
          const retryStartAt = Date.now();
          payload = await buildPasswordLoginPayload({
            ...loginPayloadInput,
            forcePublicKey: true,
          });
          res = await request({
            url: "/auth/phone/login",
            method: "POST",
            allowUnauth: true,
            skipAuth: true,
            enableEncryption: false,
            data: payload,
          });
          logPerf("phone_login_public_key_retry", {
            ms: Date.now() - retryStartAt,
            statusCode: res?.statusCode,
          });
        }
      } else {
        const requestStartAt = Date.now();
        const payload = await buildPhoneCodeLoginPayload({
          phone,
          code,
          nickname: "",
          avatar_url: "",
        });
        res = await request({
          url: "/auth/phone/code-login",
          method: "POST",
          allowUnauth: true,
          skipAuth: true,
          enableEncryption: false,
          data: payload,
        });
        logPerf("phone_code_login_request", {
          ms: Date.now() - requestStartAt,
          statusCode: res?.statusCode,
        });
      }

      const nextAccessToken = res.data?.access_token || res.data?.token || "";
      const nextRefreshToken =
        res.data?.refresh_token || res.data?.refreshToken || "";
      const nextDeviceId = res.data?.device_id || res.data?.deviceId || "";
      if (res.statusCode === 200 && res.data && nextAccessToken) {
        const issuedToken = nextAccessToken;

        auth.setToken(issuedToken, { encKey: res.data.enc_key, expiresIn: res.data.expires_in });
        let me = res.data?.user || null;
        if (!me) {
          const meStartAt = Date.now();
          const meRes = await request({
            url: "/auth/me",
            method: "GET",
            allowUnauth: true,
          });
          logPerf("auth_me_request_after_login", {
            ms: Date.now() - meStartAt,
            statusCode: meRes?.statusCode,
          });
          me = meRes.statusCode === 200 ? meRes.data : null;

          if (!me) {
            auth.clearToken();
            const detailText = extractErrorMessage(meRes.data);
            if (meRes.statusCode === 403 && detailText) {
              wx.showModal({
                title: "鉴权失败",
                showCancel: false,
                content: `GET /auth/me ${meRes.statusCode}\n${detailText}`.slice(
                  0,
                  1500,
                ),
              });
              this.setData({ loading: false });
              return;
            }
            throw new Error("获取用户信息失败");
          }
        }

        // 校验是否为有效用户
        if (!auth.isValidUser(me)) {
          auth.clearToken();
          auth.setUserInfo(null);
          getApp().globalData.userInfo = null;
          wx.showToast({ title: "非系统录入用户无法登录", icon: "none" });
          this.setData({ loading: false });
          return;
        }

        const loginPayload = {
          token: issuedToken,
          refreshToken: nextRefreshToken,
          deviceId: nextDeviceId,
          user: me,
          remember: rememberPassword,
        };

        logPerf("login_total", { ms: Date.now() - perfStartAt, loginType });

        if (loginType === "password") {
          // 注意：这里不需要 auth.clearToken()，因为 onLoginSuccess 会覆盖。
          // 滑块验证期间 UI 已阻塞，不会有其他请求发出。
          // 提前清除 token 会导致如果页面异常关闭，token 永久丢失。
          this.showPasswordSliderVerification(loginPayload);
          return;
        }

        this.completeLoginAfterVerification(loginPayload);
      } else {
        auth.clearToken();

        const errorText = resolveLoginFailureText({
          statusCode: res.statusCode,
          data: res.data,
          loginType,
        });

        wx.showToast({ title: errorText, icon: "none" });
        const accountInfo = wx.getAccountInfoSync();
        const isProduction = accountInfo.envVersion === "release";

        if (res.statusCode >= 500) {
          if (isProduction) {
            wx.showModal({
              title: "系统繁忙",
              showCancel: false,
              content: "服务器当前响应缓慢，请稍后再试",
            });
          } else {
            const detailTextRaw =
              typeof res.data === "string" ? res.data : JSON.stringify(res.data);
            const detailText =
              (detailTextRaw && detailTextRaw.trim()) || "(empty response body)";
            const requestId =
              res.header?.["x-request-id"] ||
              res.header?.["X-Request-Id"] ||
              res.header?.["X-REQUEST-ID"] ||
              "";
            wx.showModal({
              title: "服务器异常",
              showCancel: false,
              content: `${res.statusCode} ${res.errMsg || ""}${
                requestId ? `\nrequest-id: ${requestId}` : ""
              }\n${detailText}`.slice(0, 1500),
            });
          }
        }
      }
    } catch (err) {
      auth.clearToken();
      console.error("登录异常", err);
      if (err?.isLoginSecuritySetupError) {
        showLoginSecuritySetupError(err);
        return;
      }
      const statusCode = Number(err?.statusCode || 0);
      if (statusCode) {
        const errorText = resolveLoginFailureText({
          statusCode,
          data: err?.data,
          loginType: this.data.loginType,
        });
        wx.showToast({ title: errorText, icon: "none" });
      } else {
        wx.showToast({ title: "登录服务异常", icon: "none" });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  showPasswordSliderVerification(payload) {
    this.pendingPasswordLogin = payload;
    this.sliderTouchState = null;
    this.setData({
      showPasswordVerify: true,
      sliderProgress: 0,
      sliderThumbX: 0,
      sliderAnimating: true,
      sliderVerified: false,
      sliderHint: "按住滑块，拖动到最右侧完成验证",
      loading: false,
    }, () => {
      this.measureSliderTrack();
    });
  },

  closePasswordVerify() {
    this.pendingPasswordLogin = null;
    this.sliderTouchState = null;
    this.setData({
      showPasswordVerify: false,
      sliderProgress: 0,
      sliderThumbX: 0,
      sliderAnimating: true,
      sliderVerified: false,
      sliderHint: "按住滑块，拖动到最右侧完成验证",
    });
  },

  measureSliderTrack() {
    if (typeof wx.createSelectorQuery !== "function") {
      this.sliderMaxX = 260;
      return;
    }
    wx.createSelectorQuery()
      .select(".verify-track")
      .boundingClientRect()
      .select(".verify-thumb")
      .boundingClientRect()
      .exec((res) => {
        const track = res && res[0];
        const thumb = res && res[1];
        this.sliderMaxX = Math.max(1, Number(track?.width || 0) - Number(thumb?.width || 0));
      });
  },

  onSliderDragStart() {
    if (this.data.sliderVerified) return;
    this.currentSliderX = 0;
    this.currentSliderProgress = 0;
    this.lastSliderPaintAt = 0;
    this.setData({ sliderAnimating: false });
  },

  onSliderChange(e) {
    if (this.data.sliderVerified) return;
    const maxX = this.sliderMaxX || 1;
    const x = Math.max(0, Math.min(maxX, Number(e?.detail?.x || 0)));
    const nextProgress = Math.max(0, Math.min(100, (x / maxX) * 100));

    this.currentSliderX = x;
    this.currentSliderProgress = nextProgress;

    const now = Date.now();
    if (now - (this.lastSliderPaintAt || 0) < 64 && nextProgress < 92) return;
    this.lastSliderPaintAt = now;

    this.setData({
      sliderProgress: nextProgress,
      sliderHint: nextProgress >= 92 ? "松开完成安全验证" : "继续向右拖动",
    });
  },

  onSliderTouchEnd() {
    if (this.data.sliderVerified) return;
    const finalProgress = this.currentSliderProgress ?? this.data.sliderProgress ?? 0;
    if (finalProgress >= 92) {
      this.setData({
        sliderProgress: 100,
        sliderThumbX: this.sliderMaxX || 0,
        sliderAnimating: true,
        sliderVerified: true,
        sliderHint: "验证通过，正在进入系统",
      });
      this.completePasswordSliderVerification();
      return;
    }
    this.setData({
      sliderProgress: 0,
      sliderThumbX: 0,
      sliderAnimating: true,
      sliderHint: "验证未完成，请重新拖动到最右侧",
    });
  },

  onSliderTouchCancel() {
    if (this.data.sliderVerified) return;
    this.currentSliderX = 0;
    this.currentSliderProgress = 0;
    this.setData({
      sliderProgress: 0,
      sliderThumbX: 0,
      sliderAnimating: true,
      sliderHint: "验证未完成，请重新拖动到最右侧",
    });
  },

  completePasswordSliderVerification() {
    const payload = this.pendingPasswordLogin;
    if (!payload) {
      this.closePasswordVerify();
      wx.showToast({ title: "登录状态已过期，请重新登录", icon: "none" });
      return;
    }
    this.pendingPasswordLogin = null;
    setTimeout(() => {
      this.setData({ showPasswordVerify: false });
      this.completeLoginAfterVerification(payload);
    }, 180);
  },

  completeLoginAfterVerification({ token, refreshToken, deviceId, user, remember }) {
    const loginDate = formatChinaDateTime(new Date());
    const nextUser = {
      ...user,
      login_date: loginDate,
    };

    auth.onLoginSuccess({
      token,
      refreshToken,
      deviceId,
      user: nextUser,
      remember,
    });

    request({
      url: "/auth/update",
      method: "PUT",
      data: { login_date: loginDate },
    }).catch((err) => {
      console.error("更新登录时间失败", err);
    });

    getApp().globalData.userInfo = nextUser;
    if (getApp().startAuthGuard) {
      getApp().startAuthGuard();
    }

    wx.showToast({ title: "登录成功", icon: "success" });
    setTimeout(() => {
      wx.switchTab({ url: "/pages/home/index" });
    }, 200);
  },

  async handleWeChatGetPhoneNumber(e) {
    const { isAgreed } = this.data;
    const perfStartAt = Date.now();
    if (!isAgreed) {
      wx.showToast({ title: "请先阅读并同意用户协议与隐私政策", icon: "none" });
      return;
    }

    if (e.detail.errMsg !== "getPhoneNumber:ok") {
      if (e.detail.errMsg.includes("deny")) {
        wx.showToast({ title: "需要授权手机号才能登录", icon: "none" });
      }
      return;
    }

    const phoneCode = e.detail.code;
    this.setData({ loading: true });

    try {
      // 1. 获取登录 code
      const wxLoginStartAt = Date.now();
      const loginCode = await new Promise((resolve, reject) => {
        wx.login({
          success: (res) => (res.code ? resolve(res.code) : reject(new Error("login fail"))),
          fail: reject,
        });
      });
      logPerf("wx_login", { ms: Date.now() - wxLoginStartAt });

      // 2. 调用后端登录接口
      const requestStartAt = Date.now();
      const res = await request({
        url: "/auth/wechat/phone-login",
        method: "POST",
        allowUnauth: true,
        skipAuth: true,
        enableEncryption: false,
        data: {
          code: loginCode,
          phone_code: phoneCode,
          nickname: "",
          avatar_url: "",
        },
      });
      logPerf("wechat_phone_login_request", {
        ms: Date.now() - requestStartAt,
        statusCode: res?.statusCode,
      });

      if (res.statusCode === 200) {
        // 登录成功逻辑
        await this.handleLoginSuccess(res.data);
        logPerf("wechat_login_total", { ms: Date.now() - perfStartAt });
      } else if (res.statusCode === 403 || res.statusCode === 401) {
        // 关键：处理未授权/未注册逻辑
        const detail = String(res.data?.detail || "");
        const detailLower = detail.toLowerCase();
        if (detail.includes("40125") || detailLower.includes("invalid appsecret")) {
          wx.showToast({
            title: "微信登录配置异常，请联系管理员更新后端微信密钥",
            icon: "none",
          });
          return;
        }
        if (detail.includes("未授权") || detail.includes("未注册")) {
          wx.showModal({
            title: "登录受限",
            content: "您微信号绑定的电话号码未授权，请联系管理员授权后再试。",
            showCancel: false,
            confirmText: "我知道了",
          });
        } else {
          wx.showToast({ title: detail || "登录失败", icon: "none" });
        }
      } else {
        const detail = String(res.data?.detail || "");
        const detailLower = detail.toLowerCase();
        if (detail.includes("40125") || detailLower.includes("invalid appsecret")) {
          wx.showToast({
            title: "微信登录配置异常，请联系管理员更新后端微信密钥",
            icon: "none",
          });
          return;
        }
        wx.showToast({ title: detail || "服务器异常", icon: "none" });
      }
    } catch (err) {
      console.error("WeChat Login Error:", err);
      const statusCode = Number(err?.statusCode || 0);
      const detail = String(err?.data?.detail || "");
      const detailLower = detail.toLowerCase();
      if (detail.includes("40125") || detailLower.includes("invalid appsecret")) {
        wx.showToast({
          title: "微信登录配置异常，请联系管理员更新后端微信密钥",
          icon: "none",
        });
        return;
      }
      if (statusCode) {
        const errorText = resolveLoginFailureText({
          statusCode,
          data: err?.data,
          loginType: "code",
        });
        wx.showToast({ title: errorText, icon: "none" });
      } else {
        wx.showToast({ title: "登录服务异常", icon: "none" });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  // 提取公共的登录成功处理逻辑
  async handleLoginSuccess(data) {
    const nextAccessToken = data?.access_token || data?.token || "";
    const nextRefreshToken = data?.refresh_token || data?.refreshToken || "";
    const nextDeviceId = data?.device_id || data?.deviceId || "";

    try {
      if (!nextAccessToken) {
        wx.showToast({ title: "登录响应缺少 token", icon: "none" });
        return;
      }

      auth.setToken(nextAccessToken, { encKey: data.enc_key, expiresIn: data.expires_in });

      let me = data?.user || null;
      if (!me) {
        const meRes = await request({
          url: "/auth/me",
          method: "GET",
          allowUnauth: true,
        });
        me = meRes.statusCode === 200 ? meRes.data : null;

        if (!me) {
          auth.clearToken();
          const detailText = extractErrorMessage(meRes.data);
          const normalized = String(detailText || "").toLowerCase().replace(/\s+/g, "");
          if (
            meRes.statusCode === 403 ||
            meRes.statusCode === 404 ||
            normalized.includes("未授权") ||
            normalized.includes("未注册") ||
            normalized.includes("unauthorized") ||
            normalized.includes("forbidden")
          ) {
            wx.showToast({ title: "当前账号未授权", icon: "none" });
            return;
          }
          if (meRes.statusCode >= 500) {
            wx.showToast({ title: "服务器异常，请稍后再试", icon: "none" });
            return;
          }
          wx.showToast({ title: "获取用户信息失败", icon: "none" });
          return;
        }
      }

      if (!auth.isValidUser(me)) {
        auth.clearToken();
        wx.showToast({ title: "非系统录入用户无法登录", icon: "none" });
        return;
      }

      this.completeLoginAfterVerification({
        token: nextAccessToken,
        refreshToken: nextRefreshToken,
        deviceId: nextDeviceId,
        user: me,
        remember: this.data.rememberPassword,
      });
    } catch (err) {
      auth.clearToken();
      console.error("登录成功后处理失败", err);
      wx.showToast({ title: "登录服务异常", icon: "none" });
    }
  },

  async handleWeChatLogin() {
    // 此方法现在仅用于点击拦截逻辑，实际由 handleWeChatGetPhoneNumber 承载授权
    const { isAgreed } = this.data;
    if (!isAgreed) {
      wx.showToast({ title: "请先阅读并同意用户协议与隐私政策", icon: "none" });
    }
  },
});
