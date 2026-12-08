import { measureGuideRoute, metersBetween, type GuideFix } from "./MobileMapGuideGeometry";
import { toRouteCoordinate, type RouteCoordinate, type RouteLeg, type RouteMode } from "./MobileMapRoute";

export type GuideState = {
  status: "loading" | "guiding" | "paused" | "offroute" | "error" | "nearby";
  message: string;
  remaining: number | null;
  instruction: string;
  following: boolean;
};
export const initialGuideState: GuideState = { status: "loading", message: "正在获取当前路段…", remaining: null, instruction: "", following: true };
type Dependencies = {
  target: RouteCoordinate; mode: RouteMode;
  location: { source: "native" | "browser"; getFix(): GuideFix | null; getPosition(signal: AbortSignal): Promise<RouteCoordinate> };
  search(from: RouteCoordinate, to: RouteCoordinate, signal: AbortSignal): Promise<RouteLeg | null>;
  render(leg: RouteLeg | null): void;
  center(position: RouteCoordinate, initial: boolean): void;
  visibility: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
  onState(state: GuideState): void;
};

/** 仅维护一个目的地的前台引导，不持有工单集合或推进到达状态。 */
export function createMobileMapGuide(deps: Dependencies) {
  let disposed = false, state = { ...initialGuideState };
  let leg: RouteLeg | null = null, along: number | undefined;
  let accepted: GuideFix | null = null, processedAt = 0, minimumFixTime = 0;
  let recovery: GuideFix | null = null;
  let routeRequest: AbortController | null = null, positionRequest: AbortController | null = null;
  let lastRouteAt = -Infinity, lastPositionAt = -Infinity;
  let deviationSince = 0, deviationCount = 0, initialCenter = true;
  const threshold = deps.mode === "walking" ? 35 : 60;
  const emit = (status: GuideState["status"], message: string, remaining: number | null = null, instruction = "") => {
    if (disposed) return;
    state = { ...state, status, message, remaining, instruction };
    deps.onState(state);
  };
  const fresh = (fix: GuideFix | null): fix is GuideFix => Boolean(fix && toRouteCoordinate(fix.position)
    && Number.isFinite(fix.updatedAt) && fix.updatedAt > minimumFixTime
    && fix.updatedAt <= Date.now() + 1000 && Date.now() - fix.updatedAt <= 15_000);
  const clearRoute = () => { leg = null; along = undefined; deps.render(null); };
  const pause = (message: string) => {
    routeRequest?.abort(); routeRequest = null;
    clearRoute(); deviationCount = 0; deviationSince = 0;
    emit("paused", message);
  };
  const updateProgress = (fix: GuideFix, moved: number) => {
    if (!leg) return;
    const measured = measureGuideRoute(leg, fix.position, along, Math.max(120, moved * 3 + 40));
    if (measured.offset > threshold) {
      if (!deviationCount) deviationSince = fix.updatedAt;
      deviationCount += 1;
      emit("offroute", "位置偏离路线，正在核实…");
      if (deviationCount >= 3 && fix.updatedAt - deviationSince >= 5000 && Date.now() - lastRouteAt >= 20_000) {
        clearRoute(); void requestRoute(fix);
      }
      return;
    }
    deviationCount = 0; deviationSince = 0; along = measured.along;
    const nearby = measured.remaining <= 50 && metersBetween(fix.position, deps.target) <= (deps.mode === "walking" ? 20 : 30);
    emit(nearby ? "nearby" : "guiding", nearby ? "已接近点位，请核实后确认到达" : "前台路线引导", measured.remaining, measured.instruction);
  };
  const requestRoute = async (fix: GuideFix) => {
    if (disposed || routeRequest || deps.visibility.hidden || !fresh(fix)) return;
    if (Date.now() - lastRouteAt < 20_000) {
      emit("loading", "等待重算当前路段…"); return;
    }
    const request = new AbortController(); routeRequest = request; lastRouteAt = Date.now();
    emit("loading", "正在计算当前路段…");
    try {
      const next = await deps.search(fix.position, deps.target, request.signal);
      if (disposed || request.signal.aborted || deps.visibility.hidden) return;
      const latest = deps.location.getFix();
      if (!fresh(latest) || !fresh(accepted)) { pause("定位已过期，等待新位置；可点击定位按钮重试"); return; }
      if (!next) throw new Error("当前点位暂无可用道路路线，请切换出行方式或使用微信导航");
      leg = next; along = undefined; deviationCount = 0;
      deps.render(next);
      // 回包不直接信任新坐标，下一次 tick 仍经过时效及跳变检查。
      if (accepted) updateProgress(accepted, 0);
    } catch (error) {
      if (!disposed && !request.signal.aborted) { clearRoute(); emit("error", error instanceof Error ? error.message : "当前路段计算失败"); }
    } finally { if (routeRequest === request) routeRequest = null; }
  };
  const tick = () => {
    if (disposed || deps.visibility.hidden) return;
    // 浏览器仅在引导期间采样；小程序必须使用原生位置帧，不调用网页定位。
    if (deps.location.source === "browser" && !positionRequest && Date.now() - lastPositionAt >= 5000) {
      const request = new AbortController(); positionRequest = request; lastPositionAt = Date.now();
      void deps.location.getPosition(request.signal).catch(() => {}).finally(() => {
        if (positionRequest === request) positionRequest = null;
      });
    }
    const fix = deps.location.getFix();
    if (!fresh(fix)) { if (state.status !== "paused") pause("定位已过期，等待新位置；可点击定位按钮重试"); return; }
    if (fix.updatedAt < processedAt) return;
    if (fix.updatedAt === processedAt) {
      if (!leg && !routeRequest && state.status !== "error" && state.status !== "paused") void requestRoute(fix);
      return;
    }
    processedAt = fix.updatedAt;
    const moved = accepted ? metersBetween(accepted.position, fix.position) : 0;
    const elapsed = accepted ? (fix.updatedAt - accepted.updatedAt) / 1000 : 0;
    if (accepted && moved > 40 + Math.max(0, elapsed) * (deps.mode === "walking" ? 5 : 55)) {
      if (!recovery || metersBetween(recovery.position, fix.position) > 25) recovery = fix;
      if (fix.updatedAt - recovery.updatedAt < 5000) { pause("定位变化异常，等待稳定位置"); return; }
      // 跳变后至少等待 5 秒稳定的新观测，再从真实位置重新查询道路。
      clearRoute();
    }
    recovery = null;
    accepted = fix;
    if (state.following) { deps.center(fix.position, initialCenter); initialCenter = false; }
    if (leg) updateProgress(fix, moved);
    else if (!routeRequest && state.status !== "error") void requestRoute(fix);
  };
  const visibilityChanged = () => {
    if (deps.visibility.hidden) {
      positionRequest?.abort(); positionRequest = null;
      pause("页面已进入后台，路线引导暂停");
    } else {
      minimumFixTime = Date.now(); accepted = null; recovery = null;
      emit("paused", "等待恢复后的新位置…"); tick();
    }
  };
  deps.visibility.addEventListener("visibilitychange", visibilityChanged);
  const timer = setInterval(tick, 1000);
  if (deps.visibility.hidden) visibilityChanged(); else tick();
  return {
    unfollow() { state = { ...state, following: false }; if (!disposed) deps.onState(state); },
    follow() {
      if (disposed) return;
      state = { ...state, following: true }; deps.onState(state);
      const fix = deps.location.getFix();
      if (!deps.visibility.hidden && fresh(fix) && accepted?.updatedAt === fix.updatedAt && state.status !== "paused") deps.center(fix.position, false);
    },
    retry() { if (!disposed) { emit("loading", "等待重新计算当前路段…"); tick(); } },
    dispose() {
      if (disposed) return;
      disposed = true; clearInterval(timer); routeRequest?.abort(); positionRequest?.abort(); clearRoute();
      deps.visibility.removeEventListener("visibilitychange", visibilityChanged);
    },
  };
}
