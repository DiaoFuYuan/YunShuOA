import { triggerAuthExpired } from "../LoginApi";
import { bytesToBase64 } from "./base64";
import { getSessionAesKey, hasSessionAesKey } from "./sessionAesKey";

type QueryValue = string | number | boolean | null | undefined;
type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

type MutationActivityListener = (active: boolean) => void;

let activeMutationCount = 0;
const mutationActivityListeners = new Set<MutationActivityListener>();

/** 订阅全局写请求状态，用于锁定界面并显示更新遮罩。 */
export function subscribeMutationActivity(listener: MutationActivityListener): () => void {
  mutationActivityListeners.add(listener);
  listener(activeMutationCount > 0);
  return () => mutationActivityListeners.delete(listener);
}

/** 手动包裹“提交后重新加载”的完整更新流程。 */
export function beginMutationActivity(): () => void {
  updateMutationActivity(1);
  return () => updateMutationActivity(-1);
}

function updateMutationActivity(delta: 1 | -1): void {
  activeMutationCount = Math.max(0, activeMutationCount + delta);
  const active = activeMutationCount > 0;
  mutationActivityListeners.forEach((listener) => listener(active));
}

const CSRF_COOKIE_NAME = "XSRF-TOKEN";
const CSRF_HEADER_NAME = "X-CSRF-Token";
const CSRF_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

type PageResponse<T> = {
  code: number;
  success?: boolean;
  msg?: string;
  message?: string;
  // 嵌套格式：{ data: { total, rows } }
  data?: {
    total?: number;
    rows?: T[];
  } | null;
  // 扁平格式（Ruoyi 常见）：{ total, rows }
  total?: number;
  rows?: T[];
};

export type PageRowsResult<T> = {
  total: number;
  rows: T[];
};

type PageRowsRequestOptions = {
  signal?: AbortSignal;
};

type ApiResponse<T = unknown> = {
  code: number;
  success?: boolean;
  msg?: string;
  message?: string;
  detail?: string;
  data?: T;
};

export function resolveApiBaseUrl(hostname: string): string {
  const isLocal =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    /^192\.168\./.test(hostname);
  return isLocal ? "/dev-api" : "/dash-api";
}

export function getApiBaseUrl(): string {
  return resolveApiBaseUrl(window.location.hostname);
}

export function buildApiUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}

export function buildQueryString(query: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  return params.toString();
}

export function authJsonHeaders(_options: { encrypted?: boolean } = {}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Dash-Center": "sc-center",
  };
}

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${encodeURIComponent(name)}=`;
  const item = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!item) return null;
  try {
    return decodeURIComponent(item.slice(prefix.length));
  } catch {
    return item.slice(prefix.length);
  }
}

function withCsrfHeader(init: RequestInit): RequestInit {
  const method = (init.method || "GET").toUpperCase();
  if (!CSRF_METHODS.has(method)) return init;

  const headers = init.headers instanceof Headers
    ? Object.fromEntries(init.headers.entries())
    : { ...(init.headers as Record<string, string> | undefined) };
  const hasCsrfHeader = Object.keys(headers).some(
    (name) => name.toLowerCase() === CSRF_HEADER_NAME.toLowerCase(),
  );
  if (!hasCsrfHeader) {
    const token = readCookie(CSRF_COOKIE_NAME);
    if (token) headers[CSRF_HEADER_NAME] = token;
  }
  return { ...init, headers };
}

export async function fetchPageRows<T>(
  path: string,
  query: Record<string, QueryValue>,
  fallbackMessage: string,
  options?: PageRowsRequestOptions,
): Promise<PageRowsResult<T>> {
  const queryString = buildQueryString(query);
  const url = queryString ? `${path}?${queryString}` : path;
  const data = await requestJson<PageResponse<T>>(url, "GET", undefined, options);
  if (data.code !== 200 || data.success === false) {
    throw new Error(getResponseMessage(data, fallbackMessage));
  }

  // 兼容两种后端响应格式：
  // 1. 嵌套格式：{ code, data: { total, rows } }
  // 2. 扁平格式：{ code, total, rows }
  const nested = data.data && typeof data.data === "object" ? data.data : null;
  const total = nested?.total ?? data.total ?? 0;
  const rows: T[] = nested?.rows ?? data.rows ?? [];

  return {
    total,
    rows,
  };
}

export async function fetchJsonData<T>(path: string, fallbackMessage: string): Promise<T> {
  const data = await requestJson<ApiResponse<T>>(path, "GET");
  if (data.code !== 200 || data.success === false) {
    throw new Error(getResponseMessage(data, fallbackMessage));
  }
  // 兼容嵌套格式 { code, data: T } 和扁平格式 { code, ...fields }
  return (data.data ?? data) as unknown as T;
}

/** GET 并返回完整解密响应，供需要兼容多种响应包装的接口使用。 */
export async function fetchJsonResponse<T>(
  path: string,
  options?: PageRowsRequestOptions,
): Promise<T> {
  return requestJson<T>(path, "GET", undefined, options);
}

export async function postJsonMessage<TPayload>(
  path: string,
  payload: TPayload,
  fallbackMessage: string,
): Promise<string> {
  return requestMutationMessage(path, "POST", payload, fallbackMessage);
}

/** POST JSON 并保留完整响应结构，供需要读取 data 统计结果的接口使用。 */
export async function postJsonResponse<TResponse, TPayload = unknown>(
  path: string,
  payload: TPayload,
): Promise<TResponse> {
  return requestJson<TResponse>(path, "POST", payload);
}

export async function putJsonMessage<TPayload>(
  path: string,
  payload: TPayload,
  fallbackMessage: string,
): Promise<string> {
  return requestMutationMessage(path, "PUT", payload, fallbackMessage);
}

/** PUT JSON 并返回成功响应中的 data；旧接口没有 data 时返回 undefined。 */
export async function putJsonData<TData, TPayload>(
  path: string,
  payload: TPayload,
  fallbackMessage: string,
): Promise<TData | undefined> {
  const response = await requestJson<ApiResponse<TData>>(path, "PUT", payload);
  if (response.code !== 200 || response.success === false) {
    throw new Error(getResponseMessage(response, fallbackMessage));
  }
  return response.data;
}

export async function deleteJsonMessage(path: string, fallbackMessage: string): Promise<string> {
  return requestMutationMessage(path, "DELETE", undefined, fallbackMessage);
}

async function requestMutationMessage<TPayload>(
  path: string,
  method: HttpMethod,
  payload: TPayload,
  fallbackMessage: string,
): Promise<string> {
  const data = await requestJson<ApiResponse<string>>(path, method, payload);
  if (data.code !== 200 || data.success === false) {
    throw new Error(getResponseMessage(data, fallbackMessage));
  }
  return getResponseMessage(data, "");
}

/**
 * 写请求并发去重表：同一「method + path + 明文 body」在飞行期间只发一次。
 *
 * WHY：全局更新遮罩改为非阻塞后，不再拦截点击。虽然各按钮都绑了自己的 busy
 * （formBusy / bulkBusy / deleteBusy ...），但 React 状态更新到 DOM 生效之间
 * 仍有几毫秒窗口，快速双击或触屏误触会发出第二个写请求，造成重复新增/重复重置。
 * 这里做最后一道兜底，对业务代码完全透明。
 *
 * 只去重「完全相同」的请求：body 不同（如给不同用户启用）不会互相影响。
 */
const inFlightMutations = new Map<string, Promise<unknown>>();

async function requestJson<TResponse>(
  path: string,
  method: HttpMethod,
  payload?: unknown,
  options?: Pick<RequestInit, "signal">,
): Promise<TResponse> {
  const plainBody = payload === undefined ? undefined : JSON.stringify(payload);

  // 带 signal 的请求（可取消）不参与去重，避免一方取消导致另一方也失败。
  if (method !== "GET" && !options?.signal) {
    const dedupeKey = `${method} ${path} ${plainBody ?? ""}`;
    const inFlight = inFlightMutations.get(dedupeKey);
    if (inFlight) return inFlight as Promise<TResponse>;

    const task = performRequest<TResponse>(path, method, plainBody);
    inFlightMutations.set(dedupeKey, task);
    try {
      return await task;
    } finally {
      inFlightMutations.delete(dedupeKey);
    }
  }

  return performRequest<TResponse>(path, method, plainBody, options);
}

async function performRequest<TResponse>(
  path: string,
  method: HttpMethod,
  plainBody: string | undefined,
  options?: Pick<RequestInit, "signal">,
): Promise<TResponse> {
  const requestStartedAt = performance.now();

  const { headers, body } = await buildEncryptedBody({
    method,
    body: plainBody,
    headers: authJsonHeaders(),
  });

  const response = await safeFetch(buildApiUrl(path), {
    method,
    headers,
    body,
    cache: method === "GET" ? "no-store" : undefined,
    signal: options?.signal,
  });
  const headersReceivedAt = performance.now();

  // 全局 401 拦截：任何接口返回 401 视为 token 过期，触发重新登录
  if (response.status === 401) {
    triggerAuthExpired();
  }

  let data: TResponse & { msg?: string; message?: string; detail?: string };
  try {
    data = await readJsonResponse<TResponse & { msg?: string; message?: string; detail?: string }>(response);
  } finally {
    logDevelopmentRequestTiming(
      path,
      method,
      response,
      requestStartedAt,
      headersReceivedAt,
      performance.now(),
    );
  }
  if (!response.ok) {
    const error = new Error(getResponseMessage(data, `请求失败 (HTTP ${response.status})`)) as Error & {
      status?: number;
    };
    error.status = response.status;
    throw error;
  }

  return data;
}

function logDevelopmentRequestTiming(
  path: string,
  method: HttpMethod,
  response: Response,
  requestStartedAt: number,
  headersReceivedAt: number,
  completedAt: number,
) {
  if (!import.meta.env.DEV || !path.includes("/sc_xcbj")) return;
  const serverTiming = response.headers.get("server-timing");
  const requestId = response.headers.get("x-request-id");
  if (!serverTiming && !requestId) return;

  console.info(`[API Timing] ${JSON.stringify({
    method,
    path,
    status: response.status,
    ttfbMs: Math.round(headersReceivedAt - requestStartedAt),
    bodyAndParseMs: Math.round(completedAt - headersReceivedAt),
    totalMs: Math.round(completedAt - requestStartedAt),
    serverTiming,
    requestId,
  })}`);
}

function getResponseMessage(
  response: { msg?: string; message?: string; detail?: string },
  fallback: string,
): string {
  return response.msg || response.message || response.detail || fallback;
}

// ---------------------------------------------------------------------------
// AES-256-GCM 传输层加解密（与后端 EncryptionMiddleware 配对）
// 密钥由后端在登录/MFA/getInfo 时下发，仅存内存（sessionAesKey），登出即废。
// ---------------------------------------------------------------------------

let _aesKey: CryptoKey | null = null;
let _aesKeyHexSource: string | null = null;

async function getAesKey(): Promise<CryptoKey> {
  const keyHex = getSessionAesKey();
  if (!keyHex) {
    throw new Error("会话加密密钥未初始化：请先登录（密钥随登录/getInfo 响应下发）");
  }
  if (_aesKey && _aesKeyHexSource === keyHex) return _aesKey;
  const keyBytes = new Uint8Array(keyHex.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
  _aesKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  _aesKeyHexSource = keyHex;
  return _aesKey;
}

/** AES-256-GCM 加密 → URL-safe base64(nonce + ciphertext+tag)，与后端 urlsafe_b64encode 一致 */
async function aesEncrypt(plaintext: string): Promise<string> {
  const key = await getAesKey();
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, encoded);
  const combined = new Uint8Array(nonce.length + ciphertext.byteLength);
  combined.set(nonce);
  combined.set(new Uint8Array(ciphertext), nonce.length);
  // 必须分块编码：批量导入单批明文可达数 MB，直接展开成实参会栈溢出
  let b64 = bytesToBase64(combined);
  b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return b64;
}

async function aesDecrypt(encryptedBase64: string): Promise<string> {
  const key = await getAesKey();
  let std = (encryptedBase64 || '').replace(/-/g, '+').replace(/_/g, '/');
  std += '='.repeat((4 - std.length % 4) % 4);
  const raw = Uint8Array.from(atob(std), (c) => c.charCodeAt(0));
  const nonce = raw.slice(0, 12);
  const ciphertext = raw.slice(12);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext);
  return new TextDecoder().decode(decrypted);
}

async function readJsonResponse<TResponse>(response: Response): Promise<TResponse> {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    let parsed = (await response.json()) as any;
    // AES-GCM 响应解密：后端返回 { encrypted: true, data: "base64..." }
    if (parsed && parsed.encrypted === true && typeof parsed.data === 'string') {
      try {
        const decrypted = await aesDecrypt(parsed.data);
        parsed = JSON.parse(decrypted);
      } catch (decryptErr: any) {
        console.error("[ApiBaseClient] AES decrypt failed:", decryptErr?.message);
      }
    }
    return parsed as TResponse;
  }

  await response.text();
  if (!response.ok) {
    throw new Error(`请求失败 (HTTP ${response.status})`);
  }
  throw new Error("响应不是有效 JSON");
}

/** 解密并解析已由自定义 multipart/blob 请求取得的 JSON 响应。 */
export async function readApiJsonResponse<T>(response: Response): Promise<T> {
  return readJsonResponse<T>(response);
}

// ---------------------------------------------------------------------------
// encryptedFetch — 兼容旧调用名的统一 fetch 包装
// ---------------------------------------------------------------------------
// WHY: 各 API 模块（WifiDataApi、TaskListApi 等）有独立的 fetch 调用，
// 不经过 requestJson，需要用此函数统一处理 Cookie、CSRF 和 401。

type EncryptedFetchInit = RequestInit & { method?: string };

function toHeaderRecord(headers: RequestInit["headers"] | undefined): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) {
    const record: Record<string, string> = {};
    headers.forEach((value, key) => { record[key] = value; });
    return record;
  }
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  return { ...headers };
}

/**
 * 持有会话密钥时升级请求：加 X-Session-Encryption 开关头，
 * JSON 字符串 body 用 AES-GCM 加密为 { encrypted: true, data }；
 * FormData/Blob（登录表单、上传）与无密钥场景保持原样。
 */
async function buildEncryptedBody(init: {
  method: string;
  body: RequestInit["body"];
  headers: RequestInit["headers"];
}): Promise<{ headers: Record<string, string>; body: RequestInit["body"] }> {
  const headers = toHeaderRecord(init.headers);
  if (!hasSessionAesKey()) {
    return { headers, body: init.body };
  }
  headers["X-Session-Encryption"] = "true";
  const method = init.method.toUpperCase();
  if (
    ["POST", "PUT", "PATCH", "DELETE"].includes(method)
    && typeof init.body === "string" && init.body.length > 0
  ) {
    const encrypted = await aesEncrypt(init.body);
    headers["X-Encrypted"] = "true";
    return { headers, body: JSON.stringify({ encrypted: true, data: encrypted }) };
  }
  return { headers, body: init.body };
}

/**
 * 统一携带 Cookie，为有副作用的请求自动补充 CSRF Token，
 * 并在持有会话密钥时对 JSON 请求做 AES-GCM 加密。
 *
 * 名称为兼容现有业务模块保留。
 */
export async function encryptedFetch(
  url: string,
  init: EncryptedFetchInit = {},
): Promise<Response> {
  const { headers, body } = await buildEncryptedBody({
    method: init.method || "GET",
    body: init.body,
    headers: init.headers,
  });
  const response = await safeFetch(url, { ...init, headers, body });

  // 401 拦截
  if (response.status === 401) {
    triggerAuthExpired();
  }

  return response;
}

async function safeFetch(url: string, init: RequestInit): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  const isMutation = method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
  if (isMutation) updateMutationActivity(1);
  try {
    return await fetch(url, withCsrfHeader({
      ...init,
      credentials: init.credentials ?? "include",
    }));
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("服务连接失败，请确认本地开发服务已启动且后端接口可访问");
    }
    throw error;
  } finally {
    if (isMutation) updateMutationActivity(-1);
  }
}
