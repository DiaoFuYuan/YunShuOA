import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { getAmapGlobal } from "../core/AmapSdk";
import type { MobileMapPoint } from "./MobileMapApi";
import type { attachMobileMapLocation } from "./MobileMapLocation";
import { MAX_ROUTE_POINTS, planMobileRoute, routePointKey, searchRouteLeg, type MobileRouteResult, type RouteMode, type PlanningMode } from "./MobileMapRoute";
import { endSavedMapRoute, restoreMapRoute, saveMapRoute } from "./MobileMapSavedRoute";

export type RouteStage = "idle" | "selecting" | "options" | "planning" | "result";
export function useMobileMapRoute(
  mapRef: MutableRefObject<any>,
  locationRef: MutableRefObject<ReturnType<typeof attachMobileMapLocation> | null>,
  points: MobileMapPoint[],
  owner: string,
) {
  const [stage, setStage] = useState<RouteStage>("idle");
  const [keys, setKeys] = useState<string[]>([]);
  const [mode, setMode] = useState<RouteMode>("driving");
  const [planningMode, setPlanningMode] = useState<PlanningMode>("fast");
  const [result, setResult] = useState<MobileRouteResult | null>(null);
  const [error, setError] = useState("");
  const [locationFailed, setLocationFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  const [progress, setProgress] = useState("正在获取当前位置…");
  const [saved, setSaved] = useState(false);
  const [resultOpen, setResultOpen] = useState(true);
  const stageRef = useRef(stage);
  const abortRef = useRef<AbortController | null>(null);
  const selectedRef = useRef<MobileMapPoint[]>([]);
  stageRef.current = stage;
  const selected = keys.map(key => points.find(point => routePointKey(point) === key)).filter((point): point is MobileMapPoint => Boolean(point));
  selectedRef.current = selected;

  const cancel = useCallback(() => {
    abortRef.current?.abort(); abortRef.current = null;
    setResult(null); setSaved(false);
  }, []);
  const exit = useCallback(() => {
    try { endSavedMapRoute(owner); }
    catch { setError("结束失败，无法删除保存路线，请重试"); return; }
    cancel(); setStage("idle"); setKeys([]); setError(""); setResultOpen(false);
  }, [cancel, owner]);
  const previous = useRef({ owner: "", points });
  useEffect(() => {
    const changedOwner = previous.current.owner !== owner;
    if (!changedOwner && previous.current.points === points) return;
    previous.current = { owner, points };
    if (changedOwner) { cancel(); setKeys([]); setStage("idle"); setError(""); }
    if (!owner) return;
    try {
      // 正在重新选点/规划时，旧保存记录不覆盖当前编辑；刷新只核验，不改变路线。
      if (!changedOwner && stageRef.current === "planning") {
        abortRef.current?.abort(); setStage("options"); setError("点位数据已更新，请确认后重新规划"); return;
      }
      if (!changedOwner && stageRef.current !== "idle" && stageRef.current !== "result") return;
      if (!changedOwner && result && !saved) {
        const current = new Map(points.map(point => [routePointKey(point), point]));
        const refreshed = result.points.map(point => current.get(routePointKey(point)));
        if (refreshed.some(point => !point)) {
          cancel(); setStage("result"); setError("路线点位已变更，请重新选点");
        } else setResult({ ...result, points: refreshed as MobileMapPoint[] });
        return;
      }
      const restored = restoreMapRoute(owner, points);
      if (restored) {
        setResult(restored); setMode(restored.mode); setKeys(restored.points.map(routePointKey));
        setSaved(true); setStage("result"); setResultOpen(false); setError("");
      }
    } catch (caught) {
      cancel(); setStage("result");
      setError(caught instanceof Error ? caught.message : "读取保存路线失败，请重试");
    }
  }, [owner, points, cancel, result, saved]);
  useEffect(() => () => { abortRef.current?.abort(); }, []);
  const saveRoute = () => {
    if (!result || !owner) return;
    const currentKeys = new Set(points.map(routePointKey));
    if (result.points.some(point => !currentKeys.has(routePointKey(point)))) { setError("路线点位已变更，请重新选点"); return; }
    try { saveMapRoute(owner, result); setSaved(true); setResultOpen(false); setError(""); }
    catch { setError("保存失败，请检查本地存储空间后重试"); }
  };
  const cancelSelection = () => {
    cancel(); setError("");
    try {
      const restored = restoreMapRoute(owner, points);
      if (restored) {
        setResult(restored); setMode(restored.mode); setKeys(restored.points.map(routePointKey));
        setSaved(true); setStage("result"); setResultOpen(false); return;
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "读取保存路线失败"); setStage("result"); return; }
    setKeys([]); setStage("idle");
  };

  const togglePoint = useCallback((point: MobileMapPoint): boolean => {
    if (stageRef.current !== "selecting") return stageRef.current === "planning" || stageRef.current === "options";
    const key = routePointKey(point);
    const current = selectedRef.current;
    if (current.some(row => routePointKey(row) === key)) {
      setKeys(items => items.filter(item => item !== key));
    } else if (current.length >= MAX_ROUTE_POINTS) {
      setError(`每次最多选择 ${MAX_ROUTE_POINTS} 个点位，请先取消部分点位`);
    } else setKeys(items => items.includes(key) ? items : [...items, key]);
    return true;
  }, []);

  const edit = useCallback(() => { cancel(); setStage("selecting"); setError(""); }, [cancel]);
  const start = useCallback(() => { cancel(); setKeys([]); setStage("selecting"); setError(""); }, [cancel]);
  const plan = useCallback(async () => {
    cancel();
    const controller = new AbortController();
    abortRef.current = controller;
    const snapshot = [...selectedRef.current];
    setStage("planning"); setError(""); setLocationFailed(false); setLocating(true); setProgress("正在定位…");
    const deadline = setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort(); setStage("options"); setError("规划等待超时，请减少点位后重试");
    }, 120_000);
    try {
      const location = locationRef.current;
      const amap = getAmapGlobal();
      if (!location || !amap || !mapRef.current) throw new Error("地图尚未就绪，请稍后重试");
      let origin;
      try {
        origin = await location.getPosition(controller.signal, message => {
          if (!controller.signal.aborted) setProgress(message);
        });
      } catch (error) {
        if (!controller.signal.aborted) setLocationFailed(true);
        throw error;
      }
      if (controller.signal.aborted) return;
      setLocating(false);
      const next = await planMobileRoute(snapshot, origin, mode,
        (from, to, signal) => searchRouteLeg(amap, mode, from, to, signal), controller.signal,
        (done, total) => { if (!controller.signal.aborted) setProgress(`${planningMode === "fast" ? "正在查询沿途路线" : "正在比较道路路线"} ${done}/${total}…`); }, planningMode);
      if (controller.signal.aborted) return;
      setResult(next); setStage("result"); setResultOpen(true);
    } catch (caught) {
      if (controller.signal.aborted) return;
      controller.abort();
      setStage("options");
      setError(caught instanceof Error ? caught.message : "路线规划失败，请稍后重试");
    } finally { clearTimeout(deadline); if (abortRef.current === controller) setLocating(false); }
  }, [cancel, locationRef, mapRef, mode, owner, planningMode]);

  // 序号覆盖物不替换业务点位图标，也不加入工单集合。
  const displayPoints = result?.points ?? selected;
  const displayKeys = displayPoints.map(routePointKey).join("|");
  useEffect(() => {
    const map = mapRef.current;
    const amap = getAmapGlobal();
    if (!map || !amap || stage === "idle") return;
    const badges = displayPoints.map((point, index) => {
      const badge = new amap.Marker({ bubble: false, position: [point.longitude, point.latitude], offset: new amap.Pixel(8, -42),
        content: `<span class="mobile-route-marker">${index + 1}</span>`, zIndex: 310 });
      badge.on("click", () => togglePoint(point));
      return badge;
    });
    map.add(badges);
    return () => { map.remove(badges); };
  // 同一批点位只在顺序/模式变化时重绘序号。
  }, [mapRef, displayKeys, stage, togglePoint]);

  useEffect(() => {
    const map = mapRef.current;
    const amap = getAmapGlobal();
    if (!result?.legs.length || !map || !amap) return;
    const lines = result.legs.map(leg => new amap.Polyline({ path: leg.path, isOutline: true,
      outlineColor: "#fff", borderWeight: 2, strokeWeight: 6, strokeColor: "#007aff", strokeOpacity: 0.95,
      lineJoin: "round", lineCap: "round", showDir: true, zIndex: 100 }));
    map.add(lines);
    map.setFitView(lines, false, [100, 70, 220, 40], 18);
    return () => { map.remove(lines); };
  }, [mapRef, result]);

  return { stage, mode, setMode, planningMode, setPlanningMode, selected, result, error, progress, locating, locationFailed, saved, resultOpen, saveRoute, cancelSelection, start, exit, edit, plan, togglePoint,
    toggleResult: () => setResultOpen(value => !value),
    showOptions: () => { if (selected.length) setStage("options"); }, clearError: () => setError(""),
    removePoint: (key: string) => setKeys(items => items.filter(item => item !== key)),
    clearPoints: () => setKeys([]),
  };
}
