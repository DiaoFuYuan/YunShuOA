import type { MobileMapPoint } from "./MobileMapApi";
import { MAX_ROUTE_POINTS, routePointKey, toRouteCoordinate, type MobileRouteResult } from "./MobileMapRoute";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const keyFor = (owner: string) => `sc-map-saved-route-v1:${encodeURIComponent(owner)}`;
type Snapshot = Omit<MobileRouteResult, "points" | "restored"> & { version: 1; owner: string; keys: string[] };
const validNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const validCoordinate = (value: unknown) => Array.isArray(value) && value.length === 2
  && value.every(item => typeof item === "number") && Boolean(toRouteCoordinate(value));
function validate(value: Snapshot, owner: string) {
  if (!owner || value.version !== 1 || value.owner !== owner || !["walking", "driving"].includes(value.mode)
    || !Array.isArray(value.keys) || !value.keys.length || value.keys.length > MAX_ROUTE_POINTS
    || value.keys.some(key => typeof key !== "string") || new Set(value.keys).size !== value.keys.length
    || !validCoordinate(value.origin) || !validNumber(value.distance) || !validNumber(value.time)
    || !Array.isArray(value.legs) || value.legs.length !== value.keys.length
    || value.legs.some(leg => !leg || !validNumber(leg.distance) || !validNumber(leg.time)
      || !Array.isArray(leg.path) || leg.path.length < 2 || !leg.path.every(validCoordinate))) {
    throw new Error("保存的路线数据不可用，请重新选点或结束路线");
  }
}

export function saveMapRoute(owner: string, route: MobileRouteResult, store: Store = window.localStorage) {
  // 只保存恢复路线必要的数据，不保存凭证、用户资料、完整工单或连续定位轨迹。
  const snapshot: Snapshot = { version: 1, owner, keys: route.points.map(routePointKey), mode: route.mode,
    origin: route.origin, distance: route.distance, time: route.time,
    legs: route.legs.map(({ distance, time, path }) => ({ distance, time, path })) };
  validate(snapshot, owner);
  store.setItem(keyFor(owner), JSON.stringify(snapshot));
}

export function restoreMapRoute(owner: string, points: MobileMapPoint[], store: Store = window.localStorage): MobileRouteResult | null {
  if (!owner) return null;
  const text = store.getItem(keyFor(owner));
  if (!text) return null;
  let value: Snapshot;
  try { value = JSON.parse(text); validate(value, owner); }
  catch { throw new Error("保存的路线数据不可用，请重新选点或结束路线"); }
  const byKey = new Map(points.map(point => [routePointKey(point), point]));
  const ordered = value.keys.map(key => byKey.get(key));
  // 不因接口失败、转派或坐标变化删除记录，也不能凭缓存越权显示旧点位。
  if (ordered.some(point => !point)) throw new Error("路线点位已变更或无权访问，原路线已保留，请重新选点或结束");
  return { points: ordered as MobileMapPoint[], mode: value.mode, origin: value.origin,
    legs: value.legs, distance: value.distance, time: value.time, restored: true };
}

export function endSavedMapRoute(owner: string, store: Store = window.localStorage) {
  if (owner) store.removeItem(keyFor(owner));
}
