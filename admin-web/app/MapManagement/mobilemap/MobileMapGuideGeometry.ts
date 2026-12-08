import type { RouteCoordinate, RouteLeg } from "./MobileMapRoute";

export type GuideFix = { position: RouteCoordinate; updatedAt: number };
export function metersBetween(a: RouteCoordinate, b: RouteCoordinate): number {
  const rad = Math.PI / 180;
  const x = (b[0] - a[0]) * rad * Math.cos((a[1] + b[1]) * rad / 2);
  const y = (b[1] - a[1]) * rad;
  return Math.hypot(x, y) * 6371000;
}

/** 近距离折线投影，仅用于前台路线引导，不提供车道级地图匹配。 */
export function measureGuideRoute(leg: RouteLeg, point: RouteCoordinate, previousAlong?: number, advanceLimit = 120) {
  let cumulative = 0;
  let best = { offset: Infinity, along: 0, segment: 0 };
  const lengths = leg.path.slice(1).map((end, i) => metersBetween(leg.path[i], end));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  for (let i = 0; i < lengths.length; i++) {
    const a = leg.path[i], b = leg.path[i + 1], length = lengths[i];
    const scaleX = Math.cos(point[1] * Math.PI / 180);
    const dx = (b[0] - a[0]) * scaleX, dy = b[1] - a[1];
    const px = (point[0] - a[0]) * scaleX, py = point[1] - a[1];
    const t = dx * dx + dy * dy ? Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy))) : 0;
    const along = cumulative + length * t;
    const offset = metersBetween(point, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    // 防止交叉路口/回环处瞬间跳到后续路段。
    if ((previousAlong === undefined || (along >= previousAlong - 60 && along <= previousAlong + advanceLimit))
      && offset < best.offset) best = { offset, along, segment: i };
    cumulative += length;
  }
  const fraction = total > 0 ? Math.max(0, 1 - best.along / total) : 0;
  const instruction = leg.instructions?.find(step => step.endIndex > best.segment)?.text || "请沿高亮道路前往当前点位";
  return { ...best, remaining: leg.distance * fraction, instruction };
}
