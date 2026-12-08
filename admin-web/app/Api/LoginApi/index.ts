/**
 * Api/LoginApi — sc 管理台登录接口层
 *
 * 功能：
 * 1. RSA-OAEP 加密登录密码
 * 2. 自动注入 X-Dash-Center: sc-center 让后端路由到 sys_admin_user_sc
 * 3. 使用 HttpOnly Cookie 会话，JWT 仅作为后端对旧客户端的兼容返回值
 *
 * WHY:
 * - 这个接口层专门服务于市场部（sc）管理台登录，认证表为 sys_admin_user_sc
 * - 密码传输必须使用后端公钥 RSA-OAEP 加密，禁止提交明文 password 字段
 * - sc 前端通过 X-Dash-Center header 告诉后端登录来源，后端据此查 sys_admin_user_sc
 */

import { encryptedFetch } from "../shared/ApiBaseClient";
import { bytesToBase64 } from "../shared/base64";
import { rsaOaepSha256EncryptFallback } from "../shared/httpCryptoFallback";
import { setSessionAesKey, clearSessionAesKey } from "../shared/sessionAesKey";
import type { CaptchaPoint } from "../../Login/clickCaptcha";

// ---------------------------------------------------------------------------
// 加密常量（由 .env 注入，Vite 构建时替换）
// ---------------------------------------------------------------------------

const API_BASE_URL: string = (typeof (import.meta as any).env?.VITE_API_BASE_URL === 'string'
  ? (import.meta as any).env.VITE_API_BASE_URL
  : '') || '';
const DASH_CENTER: string = (typeof (import.meta as any).env?.VITE_CENTER_SLUG === 'string'
  ? (import.meta as any).env.VITE_CENTER_SLUG
  : '') || 'sc-center';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

// WHY: sc 和 jk 管理台各自独立存储 token，避免同源 localStorage 互相覆盖
// jk 用 dash_token，sc 用 dash_sc_token
const TOKEN_KEY = 'dash_sc_token';
const API_BASE_KEY = 'dash_sc_api_base';

// ---------------------------------------------------------------------------
// Auth 事件系统 —— 供 ApiBaseClient 等模块在 401 时通知 App 层
// ---------------------------------------------------------------------------

const AUTH_EXPIRED_EVENT = 'dash:auth-expired';

let onAuthExpiredCallback: (() => void) | null = null;

/** 注册全局 401 回调。App 层在挂载时调用一次。 */
export function onAuthExpired(cb: () => void): void {
  onAuthExpiredCallback = cb;
}

/** 触发重新登录。ApiBaseClient 在收到 401 时调用。 */
export function triggerAuthExpired(): void {
  // 清除本地 token，防止后续请求继续带过期 token
  setToken(null);
  // 会话加密密钥随会话废弃，立即清空内存
  clearSessionAesKey();
  if (onAuthExpiredCallback) {
    onAuthExpiredCallback();
  }
}

// ---------------------------------------------------------------------------
// 30分钟无操作自动失效
// ---------------------------------------------------------------------------

const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 分钟

let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

const ACTIVITY_EVENTS: Array<keyof WindowEventMap> = [
  'mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'click',
];

function resetInactivityTimer(): void {
  if (inactivityTimer !== null) {
    clearTimeout(inactivityTimer);
  }

  inactivityTimer = setTimeout(() => {
    inactivityTimer = null;
    triggerAuthExpired();
  }, INACTIVITY_TIMEOUT_MS);
}

/** 启动 30 分钟无操作自动失效计时器。登录成功后调用一次。 */
export function startInactivityTimer(): void {
  stopInactivityTimer();
  for (const event of ACTIVITY_EVENTS) {
    window.addEventListener(event, resetInactivityTimer);
  }
  resetInactivityTimer();
}

/** 停止计时器并解绑事件。登出时调用。 */
export function stopInactivityTimer(): void {
  if (inactivityTimer !== null) {
    clearTimeout(inactivityTimer);
    inactivityTimer = null;
  }
  for (const event of ACTIVITY_EVENTS) {
    window.removeEventListener(event, resetInactivityTimer);
  }
}

// ---------------------------------------------------------------------------
// Token / API Base 存取
// ---------------------------------------------------------------------------

export function getToken(): string | null {
  const sessionToken = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(TOKEN_KEY);
  return sessionToken || localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null, persistent = true): void {
  localStorage.removeItem(TOKEN_KEY);
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem(TOKEN_KEY);
  }
  if (!token) {
    stopInactivityTimer();
    return;
  }
  const storage = !persistent && typeof sessionStorage !== 'undefined' ? sessionStorage : localStorage;
  storage.setItem(TOKEN_KEY, token);
}

/**
 * 真实校验当前服务端会话。
 * HttpOnly Cookie 无法在浏览器侧读取，这里必须请求后端 getInfo，由后端确认会话是否有效。
 */
export async function validateCurrentSession(): Promise<CurrentUser | null> {
  try {
    return await getInfo();
  } catch {
    // getInfo 内部在 401 时已调用 setToken(null)
    return null;
  }
}

/**
 * 检查 token / HttpOnly Cookie 会话是否仍然有效。
 * 返回 true 表示后端认可当前会话，false 表示已过期需重新登录。
 */
export async function isTokenValid(): Promise<boolean> {
  return (await validateCurrentSession()) !== null;
}

function getApiBaseUrl(): string {
  const saved = localStorage.getItem(API_BASE_KEY);
  const normalizedSaved = saved?.trim().replace(/\/+$/, '');
  if (normalizedSaved) {
    if (normalizedSaved === '/api') {
      localStorage.removeItem(API_BASE_KEY);
    } else {
      return normalizedSaved;
    }
  }

  const envBase = API_BASE_URL.trim().replace(/\/+$/, '');
  if (envBase) return envBase;

  // 本地开发走 Vite proxy（/dev-api → 127.0.0.1:9099），生产走 /dash-api
  const hostname = window.location.hostname;
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1' || /^192\.168\./.test(hostname);
  return isLocal ? '/dev-api' : '/dash-api';
}

// ---------------------------------------------------------------------------
// 加密工具
// ---------------------------------------------------------------------------

export async function rsaEncrypt(plaintext: string, publicKeyPem: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle === "undefined") {
    return rsaOaepSha256EncryptFallback(plaintext, publicKeyPem);
  }

  const pemContent = publicKeyPem
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/\s/g, '');

  const binaryDer = Uint8Array.from(atob(pemContent), (c) => c.charCodeAt(0));
  const publicKey = await crypto.subtle.importKey(
    'spki',
    binaryDer,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  );

  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, encoded);
  return bytesToBase64(new Uint8Array(ciphertext));
}

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type LoginPayload = {
  username: string;
  password: string;
  captchaTicket: string;
};

export type LoginResult = {
  token: string;
};

export type MfaMethod = "totp" | "recovery" | "webauthn";

export type MfaChallenge = {
  transactionId: string;
  availableMethods: MfaMethod[];
  expiresIn: number;
};

export type LoginOutcome =
  | {
      status: "authenticated";
      token: string;
    }
  | {
      status: "mfa_required";
      challenge: MfaChallenge;
    };

export type ClickCaptchaResponse = {
  img: string;
  captcha_enabled?: boolean;
  forget_enabled?: boolean;
  captcha_type?: "click_order" | "slide_puzzle";
  challenge_id?: string;
  prompt?: string[];
  targets?: string[];
  /** 滑动拼图：拼图块 base64 */
  slider?: string;
  /** 滑动拼图：拼图块上边界（归一化） */
  slider_y?: number;
  /** 滑动拼图：拼图块边长 / 图片宽度 */
  slider_ratio?: number;
  expires_in?: number;
};

type ClickCaptchaVerifyResponse = {
  code: number;
  msg?: string;
  captcha_ticket?: string;
  data?: {
    captcha_ticket?: string;
    expires_in?: number;
  };
};

type LoginResponse = {
  code?: number;
  msg?: string;
  token?: string;
  data?: {
    token?: string;
    enc_key?: string;
  };
  mfa_required?: boolean;
  mfa_transaction_id?: string;
  available_methods?: string[];
  expires_in?: number;
};

type PublicKeyResponse = {
  public_key?: string;
  publicKey?: string;
  kid?: string;
  alg?: string;
  expires_at?: string;
  data?: {
    public_key?: string;
    publicKey?: string;
    kid?: string;
    alg?: string;
    expires_at?: string;
  };
  code?: number;
  msg?: string;
};

async function readLoginJson<T>(res: Response, fallbackMessage: string): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }

  await res.text();
  if (!res.ok) {
    throw new Error(`${fallbackMessage}：后端服务不可用 (HTTP ${res.status})`);
  }
  throw new Error(`${fallbackMessage}：后端响应不是有效 JSON`);
}

export type CurrentUser = {
  permissions: string[];
  roles: string[];
  user: {
    user_id: number;
    user_name: string;
    nick_name?: string | null;
    real_name?: string | null;
    avatar?: string | null;
    department?: string | null;
  };
};

// ---------------------------------------------------------------------------
// API 调用
// ---------------------------------------------------------------------------

/**
 * 获取服务端签发的人机验证挑战
 *
 * 响应中的 captcha_type 决定前端渲染滑动拼图还是顺序点击。
 */
export async function getCaptchaChallenge(): Promise<ClickCaptchaResponse & { code: number; msg: string }> {
  const base = getApiBaseUrl();
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 300));
    }

    try {
      const res = await fetch(`${base}/api/sys/captchaImage`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await readLoginJson<ClickCaptchaResponse & { code: number; msg: string }>(
        res,
        '安全验证获取失败',
      );
      if (!res.ok || data.code !== 200) {
        const error = new Error(data.msg || '安全验证获取失败');
        if (res.status >= 500 && attempt === 0) {
          lastError = error;
          continue;
        }
        throw error;
      }
      return data;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('安全验证获取失败');
}

/**
 * 兼容旧调用名
 */
export function getClickCaptchaChallenge() {
  return getCaptchaChallenge();
}

/**
 * 提交人机验证核验请求的公共实现。
 *
 * 前端不会收到正确答案，也不会自行判断结果。后端原子消费 challenge_id，
 * 校验通过后返回短时、单次使用并绑定当前登录上下文的 captcha_ticket。
 */
async function submitCaptchaVerifyRequest(
  body: Record<string, unknown>,
): Promise<string> {
  const base = getApiBaseUrl();
  const clientNonce = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  const res = await encryptedFetch(`${base}/api/sys/captcha/verify`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Dash-Center": DASH_CENTER,
    },
    body: JSON.stringify({
      client_nonce: clientNonce,
      ...body,
    }),
  });
  const data = await readLoginJson<ClickCaptchaVerifyResponse>(res, "安全验证失败");
  if (res.status === 429 || data.code === 429) {
    const retryAfter = res.headers.get("Retry-After");
    throw new Error(retryAfter ? `操作过于频繁，请在 ${retryAfter} 秒后重试` : "操作过于频繁，请稍后重试");
  }
  if (!res.ok || data.code !== 200) {
    throw new Error(data.msg || "安全验证失败，请重试");
  }

  const ticket = data.captcha_ticket || data.data?.captcha_ticket || "";
  if (!ticket) {
    throw new Error("安全验证响应缺少一次性票据");
  }
  return ticket;
}

/**
 * 顺序点击验证：把点击坐标交给后端核验。
 */
export async function verifyClickCaptcha(
  challengeId: string,
  points: CaptchaPoint[],
): Promise<string> {
  return submitCaptchaVerifyRequest({
    challenge_id: challengeId,
    points,
  });
}

/**
 * 滑动拼图验证：把拖动偏移量与轨迹交给后端核验。
 *
 * offset 归一化到图片宽度（0~1）；track 为采样点数组，不含正确答案。
 */
export async function verifySlideCaptcha(
  challengeId: string,
  offset: number,
  track: Array<{ x: number; y: number; t: number }>,
): Promise<string> {
  return submitCaptchaVerifyRequest({
    challenge_id: challengeId,
    offset,
    track,
  });
}

export async function getPublicKey(): Promise<{ publicKey: string; kid: string }> {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/sys/publicKey`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'X-Dash-Center': DASH_CENTER,
    },
  });
  const data = await readLoginJson<PublicKeyResponse>(res, '公钥获取失败');
  if (!res.ok || (typeof data.code === 'number' && data.code !== 200)) {
    throw new Error(data.msg || '公钥获取失败');
  }

  const payload = data.data || data;
  const publicKey = payload.public_key || payload.publicKey || '';
  const kid = payload.kid || '';
  if (!publicKey || !kid) {
    throw new Error('公钥响应缺少 public_key 或 kid');
  }
  if (payload.alg && payload.alg !== 'RSA-OAEP-256') {
    throw new Error(`服务端返回了不支持的密码加密算法：${payload.alg}`);
  }
  if (payload.expires_at) {
    const expiresAt = Date.parse(payload.expires_at);
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
      throw new Error('服务端 RSA 公钥已过期，请稍后重试');
    }
  }
  return { publicKey, kid };
}

/**
 * 登录
 *
 * WHY:
 * - 登录前获取后端 RSA 公钥并用 RSA-OAEP 加密密码
 * - 不在浏览器中保存任何登录共享密钥
 * - header 注入 X-Dash-Center: sc-center，后端据此查 sys_admin_user_sc 表
 * - 只提交 password_cipher，禁止提交明文 password 字段
 */
export async function login(payload: LoginPayload): Promise<LoginOutcome> {
  const captchaTicket = payload.captchaTicket.trim();
  if (!captchaTicket) {
    throw new Error('请先完成人机验证');
  }

  const base = getApiBaseUrl();
  const { publicKey, kid } = await getPublicKey();
  const passwordCipher = await rsaEncrypt(payload.password, publicKey);
  const requestPath = '/api/sys/login';

  const form = new FormData();
  form.append('username', payload.username);
  // 后端保留旧字段解析，但真实密码只允许通过 RSA 密文提交。
  form.append('password', '');
  form.append('password_cipher', passwordCipher);
  form.append('kid', kid);
  form.append('captcha_ticket', captchaTicket);

  const headers: Record<string, string> = {
    // 告诉后端这是 sc 管理台的登录请求，后端会路由到 sys_admin_user_sc 表
    'X-Dash-Center': DASH_CENTER,
  };

  const res = await encryptedFetch(`${base}${requestPath}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: form,
  });

  const data = await readLoginJson<LoginResponse>(
    res,
    '登录失败',
  );
  if (res.status === 429 || data.code === 429) {
    const retryAfterSeconds = Number.parseInt(res.headers.get('Retry-After') || '', 10);
    const retryHint = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? `，请在${Math.ceil(retryAfterSeconds / 60)}分钟后重试`
      : '，请稍后重试';
    throw new Error(data.msg || `登录尝试次数过多${retryHint}`);
  }
  if (res.status === 202 || data.code === 202 || data.mfa_required) {
    const transactionId = data.mfa_transaction_id || "";
    if (!transactionId) {
      throw new Error("MFA 响应缺少认证事务 ID");
    }
    const supportedMethods = new Set<MfaMethod>(["totp", "recovery", "webauthn"]);
    const availableMethods = (data.available_methods || []).filter(
      (method): method is MfaMethod => supportedMethods.has(method as MfaMethod),
    );
    if (availableMethods.length === 0) {
      throw new Error("服务端未提供受支持的 MFA 验证方式");
    }
    return {
      status: "mfa_required",
      challenge: {
        transactionId,
        availableMethods,
        expiresIn:
          typeof data.expires_in === "number" && data.expires_in > 0
            ? data.expires_in
            : 300,
      },
    };
  }
  if (!res.ok || data.code !== 200) {
    throw new Error(data.msg || '登录失败');
  }
  // 会话加密密钥随登录响应下发，仅存内存
  if (typeof data.data?.enc_key === 'string' && data.data.enc_key) {
    setSessionAesKey(data.data.enc_key);
  }
  return {
    status: "authenticated",
    token: data.token || data.data?.token || "",
  };
}

async function verifyMfa(
  path: "/api/sys/mfa/totp/verify" | "/api/sys/mfa/recovery/verify",
  payload: Record<string, string>,
): Promise<string> {
  const base = getApiBaseUrl();
  const res = await encryptedFetch(`${base}${path}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Dash-Center": DASH_CENTER,
    },
    body: JSON.stringify(payload),
  });
  const data = await readLoginJson<LoginResponse>(res, "多因素认证失败");
  if (res.status === 429 || data.code === 429) {
    const retryAfter = res.headers.get("Retry-After");
    throw new Error(
      retryAfter
        ? `尝试次数过多，请在 ${retryAfter} 秒后重试`
        : "尝试次数过多，请稍后重试",
    );
  }
  if (!res.ok || data.code !== 200) {
    throw new Error(data.msg || "多因素认证失败");
  }
  // MFA 验证建立会话后下发密钥，仅存内存
  if (typeof data.data?.enc_key === 'string' && data.data.enc_key) {
    setSessionAesKey(data.data.enc_key);
  }
  return data.token || data.data?.token || "";
}

export function verifyTotpMfa(transactionId: string, code: string): Promise<string> {
  return verifyMfa("/api/sys/mfa/totp/verify", {
    mfa_transaction_id: transactionId,
    code,
  });
}

export function verifyRecoveryMfa(
  transactionId: string,
  recoveryCode: string,
): Promise<string> {
  return verifyMfa("/api/sys/mfa/recovery/verify", {
    mfa_transaction_id: transactionId,
    recovery_code: recoveryCode,
  });
}


/**
 * 登出
 */
export async function logout(): Promise<void> {
  // 会话加密密钥随会话废弃，先清空内存
  clearSessionAesKey();
  const base = getApiBaseUrl();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Dash-Center': DASH_CENTER,
  };

  await encryptedFetch(`${base}/api/sys/logout`, {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  setToken(null);
}

/**
 * 获取当前用户信息
 */
export async function getInfo(): Promise<CurrentUser> {
  const base = getApiBaseUrl();
  const headers: Record<string, string> = {
    'X-Dash-Center': DASH_CENTER,
  };

  const res = await encryptedFetch(`${base}/api/sys/getInfo`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  const data = await res.json();
  if (!res.ok || data.code !== 200) {
    if (data.code === 401 || res.status === 401) {
      setToken(null);
      throw new Error('登录已过期，请重新登录');
    }
    throw new Error(data.msg || '获取用户信息失败');
  }
  // getInfo 是页面刷新后内存密钥的唯一恢复点，成功即注入
  if (typeof data.enc_key === 'string' && data.enc_key) {
    setSessionAesKey(data.enc_key);
  }
  return {
    permissions: data.permissions || [],
    roles: data.roles || [],
    user: data.user || null,
  };
}

/**
 * 获取当前用户路由（菜单）
 */
export async function getRouters(): Promise<any[]> {
  const base = getApiBaseUrl();
  const headers: Record<string, string> = {
    'X-Dash-Center': DASH_CENTER,
  };

  const res = await encryptedFetch(`${base}/api/sys/getRouters`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  const data = await res.json();
  if (!res.ok || data.code !== 200) {
    throw new Error(data.msg || '获取路由失败');
  }
  return data.data || [];
}
