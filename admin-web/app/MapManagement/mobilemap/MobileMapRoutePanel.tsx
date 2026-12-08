import { Car, Footprints, Route as RouteIcon, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { buildMobileMapTaskAreas } from "./MobileMapTaskAreas";
import { buildWifiMarkerLabel } from "../wifi/WifiMarkers";
import { formatRouteDistance, formatRouteTime, MAX_ROUTE_POINTS, routePointKey } from "./MobileMapRoute";
import type { useMobileMapRoute } from "./useMobileMapRoute";
import "./MobileMapRoute.css";

export function MobileMapRoutePanel({ route, taskAreas = [], onLocateArea }: {
  route: ReturnType<typeof useMobileMapRoute>;
  taskAreas?: ReturnType<typeof buildMobileMapTaskAreas>;
  onLocateArea?: (area: ReturnType<typeof buildMobileMapTaskAreas>[number]) => boolean;
}) {
  const [locatedArea, setLocatedArea] = useState("");
  useEffect(() => { if (route.stage === "selecting") setLocatedArea(""); }, [route.stage]);
  const modalRef = useRef<HTMLDivElement>(null);
  const modal = route.stage === "options" || route.stage === "planning";
  useEffect(() => {
    if (!modal) return;
    const previous = document.activeElement as HTMLElement | null;
    modalRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, [modal]);
  const handleModalKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); route.edit(); }
    if (event.key === "Tab") {
      const buttons = Array.from(modalRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (buttons.length) { event.preventDefault(); buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus(); }
    }
  };
  if (route.stage === "idle") return null;
  const points = route.result?.points ?? route.selected;
  const savedToggle = route.stage === "result" && route.saved ? (
    <button type="button" className={`mobile-route-toggle${route.resultOpen ? " mobile-route-toggle--open" : ""}`}
      aria-label={route.resultOpen ? "收起路线信息" : "打开路线信息"} aria-pressed={route.resultOpen}
      onClick={route.toggleResult}>
      <RouteIcon size={20} aria-hidden="true" />
      <span>路线</span>
    </button>
  ) : null;
  const pointList = (
    <ol className="mobile-route-list">
      {points.map((point, index) => (
        <li key={routePointKey(point)}>
          <span className="mobile-route-number">{index + 1}</span>
          <div><strong>{buildWifiMarkerLabel(point) || `${point.wifi_operator || "任务"}点位`}</strong><small>{point.taskName}</small></div>
          {route.stage === "options" && <button className="mobile-route-icon" onClick={() => route.removePoint(routePointKey(point))} aria-label={`移除第 ${index + 1} 个点位`}><X size={16} /></button>}
        </li>
      ))}
    </ol>
  );
  if (route.stage === "selecting") return (
    <section className="mobile-route-dock mobile-route-sheet" aria-label="选择路线点位">
      <div className="mobile-route-sheet-handle" aria-hidden="true" />
      <div className="mobile-route-heading"><strong>选择点位 <span>{points.length}/{MAX_ROUTE_POINTS}</span></strong><button onClick={route.cancelSelection}>取消</button></div>
      <div className="mobile-route-areas">
        {!taskAreas.length && <p>暂无待办任务区</p>}
        {taskAreas.map(area => <div key={area.key} className="mobile-route-area">
          <strong>{area.title}<span className="mobile-route-area-count">（{area.points.length}个点位）</span></strong>
          <button className="mobile-route-area-locate" disabled={!area.points.length || !onLocateArea}
            aria-label={`定位${area.title}`} onClick={() => {
              if (onLocateArea?.(area)) setLocatedArea(area.title);
            }}><span>定位</span></button>
        </div>)}
      </div>
      {locatedArea && <p role="status">已定位到{locatedArea}</p>}
      {route.error && <p className="mobile-route-error" role="alert">{route.error}</p>}
      <div className="mobile-route-actions mobile-route-actions--compact"><button onClick={route.clearPoints} disabled={!points.length}>清空</button><button className="mobile-route-primary" onClick={route.showOptions} disabled={!points.length}>下一步</button></div>
    </section>
  );
  if (route.stage === "result") return (
    <>{savedToggle}{(!route.saved || route.resultOpen) && <section className="mobile-route-dock" aria-label="路线规划结果">
      <div className="mobile-route-heading"><strong>{(route.result?.mode ?? route.mode) === "driving" ? "驾车" : "步行"}路线</strong><button onClick={route.exit}>结束</button></div>
      {route.result && <p className="mobile-route-summary">全程 {formatRouteDistance(route.result.distance)} · 规划用时约 {formatRouteTime(route.result.time)}</p>}
      {route.error && <p className="mobile-route-error" role="alert">{route.error}</p>}
      <div className="mobile-route-actions">
        <button className="mobile-route-primary" onClick={route.saveRoute} disabled={!route.result || route.saved}>{route.saved ? "已保存" : "保存路线"}</button>
        <button onClick={route.edit}>重新选点</button>
      </div>
    </section>}</>
  );
  return (
    <div className="mobile-route-backdrop" ref={modalRef} onKeyDown={handleModalKeyDown}>
      <section className="mobile-route-dialog mobile-route-dialog--planner" role="dialog" aria-modal="true" aria-label="路径规划">
        {route.stage === "planning" ? (
          <div className="mobile-route-planning" role="status"><span className="mobile-map-loading__spinner" /><p>{route.progress}</p><small>{route.locating ? "定位最多等待 15 秒，已选点位会保留" : "正在优化访问顺序，请稍候"}</small></div>
        ) : (
          <>
            <div className="mobile-route-mode" role="group" aria-label="规划方式">
              <button aria-pressed={route.planningMode === "fast"} onClick={() => route.setPlanningMode("fast")}>快速规划</button>
              <button aria-pressed={route.planningMode === "precise"} onClick={() => route.setPlanningMode("precise")}>精细规划</button>
            </div>
            <p className="mobile-route-planning-hint">{route.planningMode === "precise" ? "比较全部点位间的道路用时，等待较久" : "按距离优化顺序，查询实际道路，速度更快"}</p>
            <div className="mobile-route-mode" role="group" aria-label="出行方式">
              <button aria-pressed={route.mode === "walking"} onClick={() => route.setMode("walking")}><Footprints size={16} />步行</button>
              <button aria-pressed={route.mode === "driving"} onClick={() => route.setMode("driving")}><Car size={16} />驾车</button>
            </div>
            {pointList}
            {route.error && <p className="mobile-route-error" role="alert">{route.error}</p>}
          </>
        )}
        <footer>
          <button onClick={route.edit}>{route.stage === "planning" ? "取消规划" : "继续选点"}</button>
          {route.stage !== "planning" && <button className="mobile-route-start" disabled={!points.length} onClick={() => void route.plan()} aria-label={`${route.locationFailed ? "重新定位" : "开始规划"}，${points.length} 个点位`}>{route.locationFailed ? "重新定位" : "开始规划"}<span className="mobile-route-count" aria-hidden="true">{points.length}</span></button>}
        </footer>
      </section>
    </div>
  );
}
