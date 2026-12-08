import { installAmapMapEngine } from "./AmapMapEngine";

const AMAP_VERSION = "2.0";
const AMAP_PLUGINS = [
  "AMap.AutoComplete",
  "AMap.Geocoder",
  "AMap.DistrictSearch",
  "AMap.CustomLayer",
  "AMap.Geolocation",
  "AMap.Walking",
  "AMap.Driving",
];
const AMAP_DEFAULT_MAPS_URL = "https://webapi.amap.com/maps";
const AMAP_LOAD_ATTEMPT_TIMEOUT_MS = 10_000;
const AMAP_LOAD_MAX_ATTEMPTS = 3;
const AMAP_SCRIPT_ID = "amap-maps-sdk";

/** 通过 VITE_AMAP_API_URL 环境影响加载路径，默认为高德 CDN */
function resolveAmapMapsUrl(): string {
  const configured = import.meta.env.VITE_AMAP_API_URL?.trim();
  return configured || AMAP_DEFAULT_MAPS_URL;
}

function resolveAmapMapsUrls(): string[] {
  const fallback = import.meta.env.VITE_AMAP_API_FALLBACK_URL?.trim();
  return Array.from(new Set([
    resolveAmapMapsUrl(),
    fallback,
    AMAP_DEFAULT_MAPS_URL,
  ].filter((url): url is string => Boolean(url))));
}

export function buildAmapApiUrl(
  key: string,
  baseUrl = AMAP_DEFAULT_MAPS_URL,
): string {
  const separator = baseUrl.includes("?") ? "&" : "?";
  const params = new URLSearchParams({
    v: AMAP_VERSION,
    key,
    plugin: AMAP_PLUGINS.join(","),
  });
  return `${baseUrl}${separator}${params.toString()}`;
}

let amapSdkLoadPromise: Promise<void> | null = null;

export function getAmapGlobal(): Record<string, any> | undefined {
  return (globalThis as typeof globalThis & { AMap?: Record<string, any> }).AMap;
}

/**
 * 加载高德 JS API v2.0。
 * 不再使用官方 loader.js（它内部会硬编码 CDN 域名），
 * 而是直接通过 <script> 标签加载 maps 主文件。
 * 生产环境将 VITE_AMAP_API_URL 设为同源代理路径即可绕过客户端网络限制。
 */
export function loadAmapSdk(): Promise<void> {
  if (getAmapGlobal()) {
    installAmapMapEngine(getAmapGlobal()!);
    return Promise.resolve();
  }
  if (amapSdkLoadPromise) return amapSdkLoadPromise;

  const key = import.meta.env.VITE_AMAP_KEY?.trim();
  if (!key) {
    return Promise.reject(new Error("缺少 VITE_AMAP_KEY"));
  }

  configureAmapSecurity();

  amapSdkLoadPromise = loadAmapSdkWithRecovery(key).catch((error) => {
    amapSdkLoadPromise = null;
    throw error;
  });

  return amapSdkLoadPromise;
}

async function loadAmapSdkWithRecovery(key: string): Promise<void> {
  const candidates = resolveAmapMapsUrls();
  const attempts = Array.from(
    { length: AMAP_LOAD_MAX_ATTEMPTS },
    (_, index) => candidates[index % candidates.length],
  );
  let lastError: unknown;

  for (let index = 0; index < attempts.length; index += 1) {
    const amap = getAmapGlobal();
    if (amap) {
      installAmapMapEngine(amap);
      return;
    }

    try {
      await loadAmapScript(buildAmapApiUrl(key, attempts[index]));
      return;
    } catch (error) {
      lastError = error;
      if (index < attempts.length - 1) {
        console.warn(`高德 JS API 第 ${index + 1} 次加载失败，正在自动重试`, error);
      }
    }
  }

  const reason = lastError instanceof Error ? lastError.message : "未知网络错误";
  throw new Error(`高德地图初始化超过 30 秒，已自动重试仍未恢复：${reason}`);
}

function loadAmapScript(src: string): Promise<void> {
  const staleScript = document.getElementById(AMAP_SCRIPT_ID) as HTMLScriptElement | null;
  if (staleScript && !getAmapGlobal()) staleScript.remove();

  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      script.onload = null;
      script.onerror = null;
      if (error) {
        script.remove();
        reject(error);
        return;
      }

      const amap = getAmapGlobal();
      if (!amap) {
        script.remove();
        reject(new Error("高德 JS API 已加载但 AMap 全局变量未就绪"));
        return;
      }
      installAmapMapEngine(amap);
      resolve();
    };

    const timeoutId = setTimeout(() => {
      finish(new Error("单次加载 10 秒无响应"));
    }, AMAP_LOAD_ATTEMPT_TIMEOUT_MS);

    script.id = AMAP_SCRIPT_ID;
    script.src = src;
    script.async = true;
    script.onload = () => finish();
    script.onerror = () => finish(new Error("高德 JS API 网络请求失败"));
    document.head.appendChild(script);
  });
}

function configureAmapSecurity(): void {
  const securityJsCode = import.meta.env.VITE_AMAP_SECURITY_JSCODE?.trim();
  const serviceHost = import.meta.env.VITE_AMAP_SERVICE_HOST?.trim();
  if (!securityJsCode && !serviceHost) {
    throw new Error("缺少高德安全配置，请设置 VITE_AMAP_SECURITY_JSCODE 或 VITE_AMAP_SERVICE_HOST");
  }

  const config = serviceHost ? { serviceHost } : { securityJsCode };
  (globalThis as typeof globalThis & { _AMapSecurityConfig?: typeof config })._AMapSecurityConfig = config;
}

export function resetAmapSdkLoaderForTests(): void {
  amapSdkLoadPromise = null;
}
