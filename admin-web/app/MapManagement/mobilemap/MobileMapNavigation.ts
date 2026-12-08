import type { MobileMapPoint, MobileMapUser } from "./MobileMapApi";
import { MAX_ROUTE_POINTS, routePointKey, type RouteMode } from "./MobileMapRoute";

const STORAGE_KEY = "sc-map-navigation-v1";
const LIFETIME = 12 * 60 * 60 * 1000;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type NavigationProgress = { owner: string; keys: string[]; mode: RouteMode; index: number; expiresAt: number };

// 姓名不作为唯一身份；导航进度不能成为访问工单的凭证。
export function navigationOwner(user?: MobileMapUser): string {
  if (!user) return "";
  if (user.id) return `id:${user.id}`;
  if (user.phone) return `phone:${user.phone}`;
  return user.accounts.length ? `account:${[...user.accounts].sort()[0]}` : "";
}

export function clearNavigationProgress(store: Store = window.localStorage): void {
  store.removeItem(STORAGE_KEY);
}

export function saveNavigationProgress(
  owner: string, points: MobileMapPoint[], mode: RouteMode, index: number,
  store: Store = window.localStorage, now = Date.now(),
): void {
  if (!owner || !points.length || points.length > MAX_ROUTE_POINTS || !Number.isInteger(index) || index < 0 || index > points.length) {
    throw new Error("导航进度无效，请重新规划");
  }
  if (index === points.length) { clearNavigationProgress(store); return; }
  // 只缓存匹配键、顺序及进度，不保存 token、完整工单、当前位置或道路折线。
  store.setItem(STORAGE_KEY, JSON.stringify({ owner, keys: points.map(routePointKey), mode, index, expiresAt: now + LIFETIME }));
}

export function restoreNavigationProgress(owner: string, points: MobileMapPoint[], store: Store = window.localStorage, now = Date.now()):
  { points: MobileMapPoint[]; mode: RouteMode; index: number } | null {
  const text = store.getItem(STORAGE_KEY);
  if (!text) return null;
  try {
    const value = JSON.parse(text) as NavigationProgress;
    if (!owner || value.owner !== owner || !Number.isFinite(value.expiresAt) || value.expiresAt <= now
      || value.expiresAt > now + LIFETIME || !Array.isArray(value.keys) || !value.keys.length || value.keys.length > MAX_ROUTE_POINTS
      || new Set(value.keys).size !== value.keys.length || !value.keys.every(key => typeof key === "string")
      || !["walking", "driving"].includes(value.mode) || !Number.isInteger(value.index) || value.index < 0 || value.index >= value.keys.length) throw new Error();
    const byKey = new Map(points.map(point => [routePointKey(point), point]));
    const ordered = value.keys.map(key => byKey.get(key));
    // 必须全部仍属于本次认证后重新获取的数据，不能静默跳过删除/转派/坐标变化的点位。
    if (ordered.some(point => !point)) throw new Error();
    return { points: ordered as MobileMapPoint[], mode: value.mode, index: value.index };
  } catch {
    clearNavigationProgress(store);
    return null;
  }
}

export function buildPointNavigationUrl(owner: string, point: MobileMapPoint, mode: RouteMode): string {
  if (!owner || !Number.isFinite(point.longitude) || !Number.isFinite(point.latitude)
    || Math.abs(point.longitude) > 180 || Math.abs(point.latitude) > 90) throw new Error("当前点位坐标或登录身份无效");
  const params = new URLSearchParams({ owner, longitude: String(point.longitude), latitude: String(point.latitude),
    name: String(point.placeName || "地图选点").slice(0, 80), mode });
  return `/pages/app/sc/XTZZ/navigation/index?${params.toString()}`;
}
