import type { RouteCoordinate } from "./MobileMapRoute";
import { isWechatBrowser, returnToMiniProgram } from "./MobileMapWechat";
import { getLocationMarkerContent, getLocationMarkerOptions } from "./MobileMapLocationMarker";

export type NativeLocation = { position: RouteCoordinate | null; expiresAt: number; error: string; channel: string; sequence: number; updatedAt: number };
let handoff: NativeLocation | null = null;
let lastSuccess = 0;
const subscribers = new Set<(value: NativeLocation) => void>();
let removeHashListener: (() => void) | null = null;

function readCoordinates(params: URLSearchParams): RouteCoordinate | null {
  const lng = params.get("longitude")?.trim();
  const lat = params.get("latitude")?.trim();
  return params.get("coordinate_type") === "gcj02" && lng && lat
    && Number.isFinite(Number(lng)) && Number.isFinite(Number(lat))
    && Math.abs(Number(lng)) <= 180 && Math.abs(Number(lat)) <= 90
    ? [Number(lng), Number(lat)] : null;
}

/** 只更新既有会话的位置，不读取更新帧中的 token，不改变工单、地图或路线状态。 */
export function receiveNativeLocationUpdate(params: URLSearchParams): boolean {
  const timestamp = Number(params.get("location_time"));
  const sequence = Number(params.get("location_sequence"));
  if (!handoff?.channel || params.get("location_source") !== "miniprogram" || params.get("location_update") !== "1"
    || params.get("location_channel") !== handoff.channel || !Number.isSafeInteger(sequence) || sequence <= handoff.sequence
    || !Number.isFinite(timestamp) || timestamp < handoff.updatedAt || timestamp > Date.now() + 30_000) return false;
  const failed = params.get("location_error") === "tracking_failed";
  const position = readCoordinates(params);
  if (!failed && !position) return false;
  if (!failed) lastSuccess = timestamp;
  handoff = { ...handoff, sequence, updatedAt: timestamp, position: failed ? handoff.position : position,
    expiresAt: failed ? handoff.expiresAt : timestamp + 30_000,
    error: failed ? (params.get("location_error_detail") || "原生定位暂不可用，未返回错误详情").slice(0, 180) : "" };
  for (const listener of subscribers) listener(handoff);
  return true;
}

function listenForLocationUpdates() {
  if (removeHashListener || typeof window === "undefined" || !window.addEventListener) return;
  const receive = () => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (params.get("location_update") !== "1") return;
    receiveNativeLocationUpdate(params);
    // 位置和凭证均不在地址栏保留；replaceState 不触发 hashchange。
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  };
  window.addEventListener("hashchange", receive);
  removeHashListener = () => { window.removeEventListener("hashchange", receive); removeHashListener = null; };
  receive();
}

/** 在鉴权清除 fragment 之前读取；坐标不落盘、不发送业务接口。 */
export function captureNativeLocation(params: URLSearchParams): void {
  if (params.get("location_source") !== "miniprogram") return;
  const timestamp = Number(params.get("location_time"));
  const fresh = Number.isFinite(timestamp) && timestamp <= Date.now() + 30_000;
  const position = readCoordinates(params);
  const channel = params.get("location_channel") || "";
  lastSuccess = fresh && position && !params.get("location_error") ? timestamp : 0;
  handoff = {
    channel, sequence: 0, updatedAt: timestamp,
    expiresAt: timestamp + (channel ? 30_000 : 300_000),
    position: fresh && !params.get("location_error") ? position : null,
    error: params.get("location_error")
      ? (params.get("location_error_detail") || "小程序定位失败，未返回错误详情").slice(0, 180)
      : position && fresh ? "" : "未收到有效的小程序定位坐标，请点击重新定位",
  };
  listenForLocationUpdates();
}

export function clearNativeLocation(): void { handoff = null; lastSuccess = 0; removeHashListener?.(); subscribers.clear(); }
export function getNativeLocationDiagnostic(): string {
  return handoff ? `小程序：${handoff.error || '等待新坐标'}（${lastSuccess ? `最后成功 ${new Date(lastSuccess).toLocaleTimeString()}` : '尚未成功'}）` : '';
}
export function usesNativeLocation(): boolean { return handoff !== null || isWechatBrowser(); }
export function getNativeLocationFix() {
  return handoff?.position ? { position: handoff.position, updatedAt: lastSuccess } : null;
}

export function attachNativeLocation(amap: Record<string, any>, map: any, onMessage: (message: string) => void, recenterInitially = true) {
  let disposed = false;
  let requesting = false;
  let position = handoff?.position;
  let expiresAt = handoff?.expiresAt ?? 0;
  let marker: any;
  let stale = false;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  const waiters = new Set<(error?: Error) => void>();
  const render = (initial = false) => {
    if (position) {
      if (marker) {
        marker.setPosition(position);
        if (stale) marker.setContent(getLocationMarkerContent());
      }
      else {
        marker = new amap.Marker({ ...getLocationMarkerOptions(amap), position });
        map.add(marker);
      }
      stale = false;
      if (initial) map.setZoomAndCenter(Math.max(map.getZoom(), 16), position, false);
      onMessage("");
    } else if (marker) { map.remove(marker); marker = null; }
  };
  const armExpiry = () => {
    clearTimeout(expiryTimer);
    if (!handoff?.channel || !position) return;
    expiryTimer = setTimeout(() => {
      if (disposed) return;
      // 无新坐标只代表数据过期，不能据此断言 GPS 中断或权限失败。
      // 保留上次位置、停止实时动效；仍可作为规划起点，不伪造新时间。
      stale = true;
      marker?.setContent(getLocationMarkerContent(true));
    }, Math.max(0, expiresAt - Date.now()));
  };
  const update = (value: NativeLocation) => {
    if (disposed) return;
    position = value.position;
    expiresAt = value.expiresAt;
    render();
    armExpiry();
    if (value.error && !position) onMessage(value.error);
    if (position) for (const finish of [...waiters]) finish();
    else if (value.error) for (const finish of [...waiters]) finish(new Error("自动定位失败，请检查位置权限后点击定位按钮重试"));
  };
  if (position) { render(recenterInitially); armExpiry(); }
  else onMessage(handoff?.error ?? "请由小程序获取位置后传入地图，或点击重新定位");
  subscribers.add(update);
  listenForLocationUpdates();
  return {
    source: "native" as const,
    // 使用真实原生时间戳；读取快照不能把旧定位伪装成新定位。
    getFix: () => !disposed && position && handoff ? { position, updatedAt: lastSuccess } : null,
    locate() {
      if (disposed || requesting) return;
      if (position) {
        map.setZoomAndCenter(Math.max(map.getZoom(), 16), position, false);
        return;
      }
      requesting = true;
      onMessage("");
      // 唤起既有地图 Tab 的原生前台定位链路，同时保留当前 WebView 和地图状态。
      void returnToMiniProgram(undefined, true).catch((error: unknown) => {
        if (!disposed) onMessage(error instanceof Error ? error.message : "无法返回小程序定位，请重试");
      }).finally(() => { requesting = false; });
    },
    getPosition(signal: AbortSignal): Promise<RouteCoordinate> {
      if (disposed || signal.aborted) return Promise.reject(new DOMException("已取消定位", "AbortError"));
      if (position) return Promise.resolve(position);
      if (!handoff?.channel) return Promise.reject(new Error("请先点击重新定位，由小程序获取当前位置"));
      // 原生前台静默补定位继续运行；保留选点等待新帧，不重建 WebView。
      return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
          clearTimeout(timer); signal.removeEventListener("abort", abort); waiters.delete(finish);
          if (error) reject(error);
          else if (position) resolve(position);
          else reject(new Error("未取得新位置，请点击重新定位后重试"));
        };
        const abort = () => finish(new DOMException("已取消定位", "AbortError"));
        const timer = setTimeout(() => finish(new Error("自动获取位置超时，请点击重新定位；若反复出现，请更新小程序并检查定位权限")), 45_000);
        waiters.add(finish); signal.addEventListener("abort", abort, { once: true });
      });
    },
    dispose() {
      disposed = true;
      for (const finish of [...waiters]) finish(new DOMException("地图已关闭", "AbortError"));
      clearTimeout(expiryTimer);
      subscribers.delete(update);
      // 接收通道属于认证会话，由 clearNativeLocation 清理；切回高德仅移除图层。
      if (marker) map.remove(marker);
    },
  };
}
