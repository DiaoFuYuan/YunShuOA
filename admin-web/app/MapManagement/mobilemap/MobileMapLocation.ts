import { toRouteCoordinate, type RouteCoordinate } from "./MobileMapRoute";
import { getLocationMarkerOptions } from "./MobileMapLocationMarker";
import type { GuideFix } from "./MobileMapGuideGeometry";
import { attachNativeLocation, usesNativeLocation, getNativeLocationFix, getNativeLocationDiagnostic } from "./MobileMapNativeLocation";
import { requestPlanningPosition } from "./MobileMapPositionRequest";

/** 官方定位控件和默认定位图标独立于工单标记，刷新工单不会删除当前位置。 */
export function attachMobileMapLocation(
  amap: Record<string, any>, map: any, onMessage: (message: string) => void,
) {
  let native: ReturnType<typeof attachNativeLocation> | null = null;
  let control: any;
  let disposed = false;
  const requests = new Set<AbortController>();
  const fallback = () => {
    if (!native && usesNativeLocation() && !disposed) {
      if (control) map.removeControl(control);
      native = attachNativeLocation(amap, map, onMessage, false);
    }
    return native;
  };
  const primary = attachAmapLocation(amap, {
    addControl(value: any) { control = value; if (!native) map.addControl(value); },
    removeControl(value: any) { map.removeControl(value); },
    getZoom: () => map.getZoom(),
    setZoomAndCenter: (...args: any[]) => map.setZoomAndCenter(...args),
  }, message => {
    if (message) { if (!fallback()) onMessage(message); }
    else if (!native) onMessage("");
  }, () => {
    if (native) { native.dispose(); native = null; if (control) map.addControl(control); }
    onMessage("");
  });
  // 前台每 10 秒获取一次新高德坐标；失败期间原生连续位置负责更新。
  const refresh = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    void primary.getPosition(new AbortController().signal).catch(() => { fallback(); });
  }, 10000);
  return {
    get source() { return native ? 'native' as const : 'browser' as const; },
    getFix: () => native ? native.getFix() : primary.getFix(),
    locate() { if (native) native.locate(); else primary.locate(); },
    getPosition(signal: AbortSignal, onProgress?: (message: string) => void) {
      if (disposed) return Promise.reject(new DOMException('地图已关闭', 'AbortError'));
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (signal.aborted) controller.abort();
      signal.addEventListener('abort', abort, { once: true }); requests.add(controller);
      return requestPlanningPosition(primary, { getFix: getNativeLocationFix, getDiagnostic: getNativeLocationDiagnostic, activate: () => { fallback(); } }, controller.signal, onProgress)
        .finally(() => { requests.delete(controller); signal.removeEventListener('abort', abort); });
    },
    dispose() { disposed = true; requests.forEach(controller => controller.abort()); requests.clear(); clearInterval(refresh); primary.dispose(); native?.dispose(); native = null; },
  };
}

export function attachAmapLocation(
  amap: Record<string, any>,
  map: any,
  onMessage: (message: string) => void,
  onFix: () => void = () => {},
): { source: "native" | "browser"; getFix(): GuideFix | null; getDiagnostic(): string; locate(): void; getPosition(signal: AbortSignal): Promise<RouteCoordinate>; dispose(): void } {
  // 微信 WebView 与普通浏览器统一使用高德网页定位，不等待原生同步。
  let disposed = false;
  let control: any;
  let locating = false;
  let recenter = false;
  let fix: GuideFix | null = null;
  let lastSuccess = 0;
  let lastError = '';
  let requestTimer: ReturnType<typeof setTimeout> | undefined;
  let requestVersion = 0;
  const waiters = new Set<(position: RouteCoordinate | null, error?: Error) => void>();
  const settle = (position: RouteCoordinate | null, error?: Error) => {
    for (const finish of [...waiters]) finish(position, error);
  };
  const onComplete = (result: any) => {
    if (disposed) return;
    clearTimeout(requestTimer);
    locating = false;
    onMessage("");
    if (recenter && result?.position) {
      map.setZoomAndCenter(Math.max(map.getZoom(), 16), result.position, false);
    }
    recenter = false;
    const position = toRouteCoordinate(result?.position);
    fix = position ? { position, updatedAt: Date.now() } : null;
    if (fix) { lastSuccess = fix.updatedAt; lastError = ''; }
    if (position) onFix();
    settle(position);
  };
  const onError = (result?: any) => {
    clearTimeout(requestTimer);
    // 刷新失败不清空本次会话最后一次成功的位置，也不重写成功时间。
    locating = false;
    recenter = false;
    if (!disposed) {
      lastError = String(result?.message || result?.info || result?.errMsg || '定位服务未返回有效坐标').slice(0, 180);
      const error = new Error(`高德定位失败：${lastError}`);
      if (!waiters.size) onMessage(error.message);
      settle(null, error);
    }
  };
  const requestLocation = (moveToPosition: boolean) => {
    if (disposed) return;
    recenter ||= moveToPosition;
    if (!control || locating) return;
    locating = true;
    const version = ++requestVersion;
    onMessage("");
    requestTimer = setTimeout(() => { if (!disposed && version === requestVersion) { requestVersion++; onError({ message: '请求超过 12 秒未回调' }); } }, 12_000);
    try { control.getCurrentPosition((status: string, result: any) => {
      if (disposed || version !== requestVersion) return;
      requestVersion++;
      if (status === "complete" && toRouteCoordinate(result?.position)) onComplete(result); else onError(result);
    }); } catch (error) { requestVersion++; onError(error); }
  };
  const timer = setTimeout(() => {
    if (!disposed && !control) {
      const error = new Error("定位控件加载失败，请重新进入地图重试");
      lastError = error.message;
      if (!waiters.size) onMessage(error.message);
      settle(null, error);
    }
  }, 15_000);

  try {
    amap.plugin("AMap.Geolocation", () => {
      if (disposed) return;
      clearTimeout(timer);
      try {
        control = new amap.Geolocation({
          // 复用页面右上角按钮，不再添加第二个定位入口。
          showButton: false,
          enableHighAccuracy: true,
          timeout: 10_000,
          maximumAge: 0,
          convert: true,
          GeoLocationFirst: true,
          useNative: false,
          noIpLocate: 3,
          getCityWhenFail: false,
          needAddress: false,
          showMarker: true,
          showCircle: true,
          panToLocation: false,
          zoomToAccuracy: false,
          markerOptions: getLocationMarkerOptions(amap),
        });
        map.addControl(control);
        onMessage("");
        // 首次只显示官方定位点和标签，不抢占工单视野；点击右上角才居中。
        requestLocation(false);
      } catch (error) {
        onError(error);
      }
    });
  } catch (error) {
    clearTimeout(timer);
    onError(error);
  }

  return { source: "browser", getFix: () => disposed ? null : fix,
    getDiagnostic: () => `高德：${lastError || '等待新坐标'}（${lastSuccess ? `最后成功 ${new Date(lastSuccess).toLocaleTimeString()}` : '尚未成功'}）`,
    locate: () => requestLocation(true), getPosition: (signal) => new Promise((resolve, reject) => {
    if (disposed || signal.aborted) { reject(new DOMException("已取消定位", "AbortError")); return; }
    const finish = (position: RouteCoordinate | null, error?: Error) => {
      clearTimeout(deadline);
      signal.removeEventListener("abort", abort);
      waiters.delete(finish);
      if (position) resolve(position);
      else reject(error ?? new Error("未取得有效当前位置，请重试定位"));
    };
    const abort = () => finish(null, new DOMException("已取消定位", "AbortError"));
    const deadline = setTimeout(() => finish(null, new Error("定位服务响应超时，请重试")), 20_000);
    waiters.add(finish);
    signal.addEventListener("abort", abort, { once: true });
    requestLocation(false);
  }), dispose: () => {
    disposed = true;
    requestVersion++;
    clearTimeout(requestTimer);
    settle(null, new DOMException("地图已关闭", "AbortError"));
    clearTimeout(timer);
    if (control) {
      map.removeControl(control);
    }
  } };
}
