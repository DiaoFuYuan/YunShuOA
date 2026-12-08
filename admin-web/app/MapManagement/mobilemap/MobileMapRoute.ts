import { getWifiMarkerIdentityKey } from "../wifi/WifiMarkers";
import type { MobileMapPoint } from "./MobileMapApi";

export type RouteCoordinate = [number, number];
export type RouteMode = "walking" | "driving";
export type PlanningMode = "fast" | "precise";
export type RouteLeg = { distance: number; time: number; path: RouteCoordinate[]; instructions?: { endIndex: number; text: string }[] };
export type MobileRouteResult = {
  restored?: boolean;
  mode: RouteMode;
  origin: RouteCoordinate | null;
  points: MobileMapPoint[];
  legs: RouteLeg[];
  distance: number;
  time: number;
};
export const MAX_ROUTE_POINTS = 8;
export const routePointKey = getWifiMarkerIdentityKey;

export function toRouteCoordinate(value: any): RouteCoordinate | null {
  const lng = Number(Array.isArray(value) ? value[0] : value?.getLng?.() ?? value?.lng);
  const lat = Number(Array.isArray(value) ? value[1] : value?.getLat?.() ?? value?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90
    ? [lng, lat] : null;
}

function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("已取消规划", "AbortError");
}

function waitForSlot(milliseconds: number, signal: AbortSignal): Promise<void> {
  checkAbort(signal);
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException("已取消规划", "AbortError")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** 有向道路用时矩阵上的最短开放路径：固定当前坐标为起点，不要求返回。 */
export function optimizeRouteOrder(costs: number[][]): number[] {
  const count = costs.length - 1;
  if (count < 1 || count > MAX_ROUTE_POINTS || costs.some(row => row.length !== count + 1)) {
    throw new Error(`请选择 1～${MAX_ROUTE_POINTS} 个点位`);
  }
  const size = 1 << count;
  const dp = Array.from({ length: size }, () => Array(count).fill(Infinity));
  const parent = Array.from({ length: size }, () => Array(count).fill(-1));
  for (let i = 0; i < count; i++) dp[1 << i][i] = costs[0][i + 1];
  for (let mask = 1; mask < size; mask++) {
    for (let end = 0; end < count; end++) {
      if (!(mask & (1 << end)) || !Number.isFinite(dp[mask][end])) continue;
      for (let next = 0; next < count; next++) {
        if (mask & (1 << next)) continue;
        const nextMask = mask | (1 << next);
        const cost = dp[mask][end] + costs[end + 1][next + 1];
        if (cost < dp[nextMask][next]) { dp[nextMask][next] = cost; parent[nextMask][next] = end; }
      }
    }
  }
  const full = size - 1;
  let end = dp[full].indexOf(Math.min(...dp[full]));
  if (!Number.isFinite(dp[full][end])) throw new Error("所选点位无法连成完整路线，请减少点位或更换出行方式");
  const order: number[] = [];
  let mask = full;
  while (end >= 0) {
    order.unshift(end + 1);
    const previous = parent[mask][end];
    mask ^= 1 << end;
    end = previous;
  }
  return order;
}

export function searchRouteLeg(amap: Record<string, any>, mode: RouteMode, from: RouteCoordinate, to: RouteCoordinate, signal: AbortSignal): Promise<RouteLeg | null> {
  checkAbort(signal);
  // 不合并点位身份；相同坐标的不同工单仍分别保留，只把这一段路程计为零。
  if (from[0] === to[0] && from[1] === to[1]) return Promise.resolve({ distance: 0, time: 0, path: [from, to] });
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error?: Error, result?: RouteLeg | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(result ?? null);
    };
    const abort = () => finish(new DOMException("已取消规划", "AbortError"));
    const timer = setTimeout(() => finish(new Error("路线查询超时，请稍后重试")), 15_000);
    signal.addEventListener("abort", abort, { once: true });
    try {
      const service = mode === "driving"
        ? new amap.Driving({ policy: amap.DrivingPolicy.LEAST_TIME })
        : new amap.Walking({});
      // 不给服务传入 map，避免过期回包自动绘制路线。
      service.search(from, to, (status: string, result: any) => {
        if (done) return;
        if (status === "no_data") { finish(undefined, null); return; }
        if (status !== "complete") { finish(new Error("高德路线查询失败，请检查网络或稍后重试")); return; }
        const route = result?.routes?.[0];
        const path = (route?.steps ?? []).flatMap((step: any) => (step.path ?? []).map(toRouteCoordinate));
        const time = Number(route?.time);
        const distance = Number(route?.distance);
        if (!route || !Number.isFinite(time) || time < 0 || !Number.isFinite(distance) || distance < 0 || path.length < 2 || path.some((point: RouteCoordinate | null) => !point)) {
          finish(new Error("路线数据不完整，请重新规划")); return;
        }
        let endIndex = -1;
        const instructions = (route.steps ?? []).map((step: any) => {
          endIndex += (step.path ?? []).length;
          return { endIndex, text: String(step.instruction || "").trim() };
        }).filter((step: { text: string }) => step.text);
        finish(undefined, { time, distance, path, instructions });
      });
    } catch { finish(new Error("路线服务未就绪，请重新进入地图")); }
  });
}

export async function planMobileRoute(
  points: MobileMapPoint[], origin: RouteCoordinate, mode: RouteMode,
  search: (from: RouteCoordinate, to: RouteCoordinate, signal: AbortSignal) => Promise<RouteLeg | null>,
  signal: AbortSignal, onProgress: (completed: number, total: number) => void,
  planningMode: PlanningMode = "precise",
): Promise<MobileRouteResult> {
  checkAbort(signal);
  if (points.length < 1 || points.length > MAX_ROUTE_POINTS) throw new Error(`请选择 1～${MAX_ROUTE_POINTS} 个点位`);
  if (new Set(points.map(routePointKey)).size !== points.length) throw new Error("所选点位重复，请重新选择");
  const coordinates: RouteCoordinate[] = [origin, ...points.map(point => [point.longitude, point.latitude] as RouteCoordinate)];
  if (coordinates.some(point => !toRouteCoordinate(point))) throw new Error("点位坐标无效，请刷新地图");
  const legs: (RouteLeg | null)[][] = Array.from({ length: coordinates.length }, () => Array(coordinates.length).fill(null));
  const jobs: [number, number][] = [];
  const fastOrder = planningMode === "fast" ? optimizeRouteOrder(coordinates.map(from => coordinates.map(to => {
    const rad = Math.PI / 180;
    const dLat = (to[1] - from[1]) * rad;
    const dLng = (to[0] - from[0]) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(from[1] * rad) * Math.cos(to[1] * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
  }))) : null;
  if (fastOrder) {
    fastOrder.forEach((to, index) => jobs.push([index === 0 ? 0 : fastOrder[index - 1], to]));
  } else {
    for (let from = 0; from < coordinates.length; from++) {
      for (let to = 1; to < coordinates.length; to++) if (from !== to) jobs.push([from, to]);
    }
  }
  let cursor = 0;
  let completed = 0;
  let failed = false;
  let nextStartAt = Date.now();
  onProgress(0, jobs.length);
  await Promise.all(Array.from({ length: Math.min(2, jobs.length) }, async () => {
    while (cursor < jobs.length && !failed) {
      checkAbort(signal);
      const [from, to] = jobs[cursor++];
      const delay = Math.max(0, nextStartAt - Date.now());
      nextStartAt = Math.max(nextStartAt, Date.now()) + 500;
      if (delay) await waitForSlot(delay, signal);
      if (failed) return;
      try { legs[from][to] = await search(coordinates[from], coordinates[to], signal); }
      catch (error) { failed = true; throw error; }
      checkAbort(signal);
      if (failed) return;
      onProgress(++completed, jobs.length);
    }
  }));
  checkAbort(signal);
  if (fastOrder && jobs.some(([from, to]) => !legs[from][to])) {
    throw new Error("快速规划中有路段不可达，请切换精细规划或更换出行方式");
  }
  const order = fastOrder ?? optimizeRouteOrder(legs.map(row => row.map(leg => leg?.time ?? Infinity)));
  const routeLegs = order.map((to, index) => legs[index === 0 ? 0 : order[index - 1]][to]!);
  return {
    mode, origin, points: order.map(index => points[index - 1]), legs: routeLegs,
    distance: routeLegs.reduce((sum, leg) => sum + leg.distance, 0),
    time: routeLegs.reduce((sum, leg) => sum + leg.time, 0),
  };
}

export function formatRouteDistance(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} 米` : `${(metres / 1000).toFixed(1)} 公里`;
}
export function formatRouteTime(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ""}`;
}
