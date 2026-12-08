const SDK_URL = "https://res.wx.qq.com/open/js/jweixin-1.6.0.js";
const MAP_PAGE = "/pages/app/sc/XTZZ/index";
type MiniProgramBridge = {
  getEnv(callback: (environment: { miniprogram?: boolean }) => void): void;
  redirectTo(options: { url: string; success(): void; fail(): void }): void;
  navigateTo?(options: { url: string; success(): void; fail(): void }): void;
  switchTab?(options: { url: string; success(): void; fail(): void }): void;
};
type WechatWindow = Window & { wx?: { miniProgram?: MiniProgramBridge }; __wxjs_environment?: string };
let sdkPromise: Promise<MiniProgramBridge> | null = null;

export function isWechatBrowser(): boolean {
  return typeof window !== "undefined" && ((window as WechatWindow).__wxjs_environment === "miniprogram"
    || /MicroMessenger|miniProgram/i.test(window.navigator.userAgent));
}

/** 交由原生小程序调用 openLocation，不使用 H5 签名接口或三方 App Scheme。 */
export async function openPointInMiniProgram(url: string, bridge?: MiniProgramBridge, signal?: AbortSignal): Promise<void> {
  if (!url.startsWith("/pages/app/sc/XTZZ/navigation/index?")) throw new Error("导航页面地址无效");
  if (!bridge && !isWechatBrowser()) throw new Error("请在微信小程序中使用点位导航");
  if (signal?.aborted) throw new Error("已取消打开导航");
  const api = bridge ?? await loadBridge();
  if (signal?.aborted) throw new Error("已取消打开导航");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (message?: string) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort);
      if (message) reject(new Error(message)); else resolve();
    };
    const timer = setTimeout(() => finish("打开导航超时，请重试"), 6000);
    const onAbort = () => finish("已取消打开导航");
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      api.getEnv(environment => {
        if (settled) return;
        if (!environment.miniprogram || !api.navigateTo) { finish("请在微信小程序中使用点位导航"); return; }
        try { api.navigateTo({ url, success: () => finish(), fail: () => finish("无法打开导航，请更新小程序后重试") }); }
        catch { finish("无法打开导航，请更新小程序后重试"); }
      });
    } catch { finish("无法连接小程序，请重试"); }
  });
}


export async function openWorkordersInMiniProgram(bridge?: MiniProgramBridge): Promise<void> {
  if (!bridge && !isWechatBrowser()) throw new Error("请在微信小程序中打开我的工单");
  const api = bridge ?? await loadBridge();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (message?: string) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (message) reject(new Error(message)); else resolve();
    };
    const timer = setTimeout(() => finish("打开工单超时，请重试"), 6000);
    try {
      api.getEnv(environment => {
        if (settled) return;
        if (!environment.miniprogram || !api.switchTab) { finish("请在微信小程序中打开我的工单"); return; }
        try {
          api.switchTab({ url: "/pages/workorder/index", success: () => finish(), fail: () => finish("无法打开工单页，请重试") });
        } catch { finish("无法打开工单页，请重试"); }
      });
    } catch { finish("无法连接小程序，请重试"); }
  });
}

/** 从 H5 地图直接返回小程序应用 Tab。 */
export async function openAppsInMiniProgram(bridge?: MiniProgramBridge): Promise<void> {
  if (!bridge && !isWechatBrowser()) throw new Error("请在微信小程序中返回应用页");
  const api = bridge ?? await loadBridge();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (message?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (message) reject(new Error(message)); else resolve();
    };
    const timer = setTimeout(() => finish("返回应用页超时，请重试"), 6000);
    try {
      api.getEnv(environment => {
        if (settled) return;
        if (!environment.miniprogram || !api.switchTab) {
          finish("请在微信小程序中返回应用页");
          return;
        }
        try {
          api.switchTab({
            url: "/pages/app/index",
            success: () => finish(),
            fail: () => finish("返回应用页失败，请重试"),
          });
        } catch {
          finish("返回应用页失败，请重试");
        }
      });
    } catch {
      finish("无法连接小程序，请重试");
    }
  });
}

function loadBridge(): Promise<MiniProgramBridge> {
  const current = (window as WechatWindow).wx?.miniProgram;
  if (current) return Promise.resolve(current);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<MiniProgramBridge>((resolve, reject) => {
    const script = document.createElement("script");
    const timeout = window.setTimeout(() => finish(), 8000);
    const finish = (bridge?: MiniProgramBridge) => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (bridge) resolve(bridge);
      else { script.remove(); reject(new Error("暂时无法连接小程序，请返回后重新进入")); }
    };
    script.src = SDK_URL;
    script.onload = () => finish((window as WechatWindow).wx?.miniProgram);
    script.onerror = () => finish();
    document.head.appendChild(script);
  }).catch((error) => { sdkPromise = null; throw error; });
  return sdkPromise;
}

/** 切回常驻的原生地图 Tab；不替换页面，也不重建 WebView。 */
export async function returnToMiniProgram(bridge?: MiniProgramBridge, _requestLocation = false): Promise<void> {
  const api = bridge ?? await loadBridge();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (message?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (message) reject(new Error(message)); else resolve();
    };
    const timeout = setTimeout(() => finish("请返回小程序，重新打开高德小程序"), 6000);
    api.getEnv((environment) => {
      if (settled) return;
      if (!environment.miniprogram) { finish("请在微信小程序中打开高德小程序"); return; }
      if (!api.switchTab) { finish("当前小程序版本无法返回地图，请更新后重试"); return; }
      api.switchTab({ url: MAP_PAGE, success: () => finish(), fail: () => finish("返回失败，请关闭当前页面后重新进入") });
    });
  });
}
