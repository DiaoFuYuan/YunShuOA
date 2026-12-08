import { LocateFixed, MapPin, RefreshCw, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getAmapGlobal, loadAmapSdk } from "../core/AmapSdk";
import { getWifiMarkerDimensions } from "../wifi/WifiMarkerRenderer";
import {
  buildWifiMarkerLabel,
  buildWifiMarkerStatusLabel,
  getWifiMarkerIdentityKey,
  normalizeWifiTaskStatus,
} from "../wifi/WifiMarkers";
import {
  toWifiMarkerDisplayValue,
  WIFI_MARKER_INFO_FIELDS,
} from "../wifi/WifiMarkerInfoFields";
import { clearMobileMapAccessToken, consumeMobileMapAccessToken } from "./MobileMapAuth";
import {
  fetchMobileMapDataset,
  fetchMobileMapUser,
  MobileMapApiError,
  type MobileMapDataset,
  type MobileMapPoint,
} from "./MobileMapApi";
import "./MobileMapPage.css";
import { getMobileMapMarkerIcon } from "./MobileMapMarkers";
import { MobileMapAccessGate } from "./MobileMapAccessGate";
import { MobileMapLoading } from "./MobileMapLoading";
import { attachMobileMapLocation } from "./MobileMapLocation";
import { MobileMapNotice } from "./MobileMapNotice";
import { useMobileMapRoute } from "./useMobileMapRoute";
import { MobileMapRoutePanel } from "./MobileMapRoutePanel";
import { MobileMapPointTitle } from "./MobileMapPointTitle";
import { MobileMapToolDock } from "./MobileMapToolDock";
import { fetchLatestCheckinTimes } from "./MobileMapCheckin";
import { MobileMapNavigationButton } from "./MobileMapNavigationButton";
import { buildMobileMapTaskAreas, locateTaskAreaPoint } from "./MobileMapTaskAreas";
import { attachMobileMapDoubleClickGuard } from "./MobileMapDoubleClick";
import { clearNavigationProgress, navigationOwner } from "./MobileMapNavigation";
import { openAppsInMiniProgram } from "./MobileMapWechat";

const SUINING_CENTER = { lat: 30.5329, lng: 105.5927 };
const EMPTY_POINTS: MobileMapPoint[] = [];

type ViewState = "loading" | "ready" | "empty" | "error";

export function MobileMapPage() {
  const [accessToken] = useState(() => consumeMobileMapAccessToken());
  const [access, setAccess] = useState<"checking" | "allowed" | "denied" | "error">("checking");
  const [message, setMessage] = useState("");
  const checkVersion = useRef(0);
  const denyAccess = useCallback(() => {
    checkVersion.current += 1;
    clearMobileMapAccessToken();
    try { clearNavigationProgress(); } catch { /* 拒绝访问不依赖本地缓存是否可用。 */ }
    setAccess("denied");
  }, []);
  const checkAccess = useCallback(async () => {
    const version = ++checkVersion.current;
    if (!accessToken.trim()) { denyAccess(); return; }
    setAccess("checking");
    try {
      await fetchMobileMapUser(accessToken);
      if (version === checkVersion.current) setAccess("allowed");
    } catch (error) {
      if (version !== checkVersion.current) return;
      if (error instanceof MobileMapApiError && (error.status === 401 || error.status === 403)) denyAccess();
      else {
        setMessage(error instanceof Error ? error.message : "请检查网络后重试");
        setAccess("error");
      }
    }
  }, [accessToken, denyAccess]);
  useEffect(() => {
    void checkAccess();
    return () => { checkVersion.current += 1; };
  }, [checkAccess]);

  // 未核验通过时完全不挂载地图组件，不能加载 SDK、底图或点位。
  return access === "allowed"
    ? <AuthenticatedMobileMap accessToken={accessToken} onAccessDenied={denyAccess} />
    : <MobileMapAccessGate state={access} message={message} onRetry={() => void checkAccess()} />;
}

function AuthenticatedMobileMap({ accessToken, onAccessDenied }: { accessToken: string; onAccessDenied(): void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const locationRef = useRef<ReturnType<typeof attachMobileMapLocation> | null>(null);
  const markersRef = useRef<any[]>([]);
  const latestCheckinTimesRef = useRef<Map<string, string>>(new Map());
  const requestVersionRef = useRef(0);
  const [dataset, setDataset] = useState<MobileMapDataset | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<MobileMapPoint | null>(null);
  const [viewState, setViewState] = useState<ViewState>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const returningToAppsRef = useRef(false);
  const route = useMobileMapRoute(mapRef, locationRef, dataset?.points ?? EMPTY_POINTS, navigationOwner(dataset?.user));
  const pointClickRef = useRef<(point: MobileMapPoint) => void>(() => {});
  pointClickRef.current = (point) => {
    if (!route.togglePoint(point)) setSelectedPoint(point);
  };

  const renderPoints = useCallback(async (
    points: MobileMapPoint[],
    latestCheckinTimes = latestCheckinTimesRef.current,
    fitView = true,
  ) => {
    const map = mapRef.current;
    if (!map) return;
    const amap = getAmapGlobal();
    if (!amap) return;

    if (markersRef.current.length > 0) map.remove(markersRef.current);
    markersRef.current = points.map((point) => {
      const iconUrl = getMobileMapMarkerIcon(point);
      const { width, height } = getWifiMarkerDimensions(iconUrl);
      const label = buildWifiMarkerLabel(point);
      const statusLabel = buildWifiMarkerStatusLabel(point);
      const latestCheckinTime = latestCheckinTimes.get(getWifiMarkerIdentityKey(point)) ?? "";
      const marker = new amap.Marker({
        bubble: false,
        position: [point.longitude, point.latitude],
        anchor: "bottom-center",
        icon: new amap.Icon({
          image: iconUrl,
          imageSize: new amap.Size(width, height),
          size: new amap.Size(width, height),
        }),
        label: label || statusLabel || latestCheckinTime
          ? { content: createMarkerLabel(label, statusLabel, latestCheckinTime), direction: "bottom" }
          : undefined,
        zIndex: 200,
      });
      marker.on("click", () => pointClickRef.current(point));
      return marker;
    });
    map.add(markersRef.current);
    if (fitView) fitMapToMarkers(map, markersRef.current, points);
  }, []);

  const loadDataset = useCallback(async (isRefresh = false) => {
    const version = ++requestVersionRef.current;
    if (isRefresh) setRefreshing(true);
    else setViewState("loading");

    try {
      const nextDataset = await fetchMobileMapDataset(accessToken);
      if (version !== requestVersionRef.current) return;
      setDataset(nextDataset);
      setSelectedPoint((current) => current
        ? nextDataset.points.find((point) => (
            point.id === current.id &&
            point.wifi_mac === current.wifi_mac &&
            point.latitude === current.latitude &&
            point.longitude === current.longitude
          )) ?? null
        : null);
      await renderPoints(nextDataset.points);
      if (version !== requestVersionRef.current) return;
      setViewState(nextDataset.points.length > 0 ? "ready" : "empty");
      setErrorMessage("");
      void fetchLatestCheckinTimes(nextDataset.points, accessToken).then(latestCheckinTimes => {
        if (version !== requestVersionRef.current) return;
        latestCheckinTimesRef.current = latestCheckinTimes;
        return renderPoints(nextDataset.points, latestCheckinTimes, false);
      }).catch(error => {
        if (version !== requestVersionRef.current) return;
        if (error instanceof MobileMapApiError && (error.status === 401 || error.status === 403)) {
          onAccessDenied();
        }
      });
    } catch (error) {
      if (version !== requestVersionRef.current) return;
      const isAuthError = error instanceof MobileMapApiError
        && (error.status === 401 || error.status === 403);
      if (isAuthError) {
        onAccessDenied();
        return;
      }
      setDataset(null);
      setSelectedPoint(null);
      await renderPoints([]);
      setViewState("error");
      setErrorMessage(error instanceof Error ? error.message : "地图数据加载失败");
    } finally {
      if (version === requestVersionRef.current) setRefreshing(false);
    }
  }, [accessToken, onAccessDenied, renderPoints]);

  useEffect(() => {
    if (!containerRef.current) return;
    let cancelled = false;
    let detachDoubleClickGuard: (() => void) | undefined;

    void loadAmapSdk()
      .then(async () => {
        if (cancelled || !containerRef.current) return;
        const amap = getAmapGlobal();
        if (!amap) throw new Error("高德地图运行环境未就绪");
        mapRef.current = new amap.Map(containerRef.current, {
          center: [SUINING_CENTER.lng, SUINING_CENTER.lat],
          layers: [new amap.TileLayer.Satellite(), new amap.TileLayer.RoadNet()],
          zoom: 12,
          viewMode: "2D",
          dragEnable: true,
          scrollWheel: true,
          touchZoom: true,
          doubleClickZoom: true,
          animateEnable: true,
          resizeEnable: true,
        });
        detachDoubleClickGuard = attachMobileMapDoubleClickGuard(containerRef.current, mapRef.current);
        // 定位不移动视野，与工单加载并行，避免网络慢时延迟首次定位。
        if (!cancelled && mapRef.current) {
          locationRef.current = attachMobileMapLocation(amap, mapRef.current, setLocationMessage);
        }
        await loadDataset();
      })
      .catch((error) => {
        if (cancelled) return;
        setViewState("error");
        setErrorMessage(error instanceof Error ? error.message : "卫星地图加载失败");
      });

    return () => {
      cancelled = true;
      detachDoubleClickGuard?.();
      requestVersionRef.current += 1;
      locationRef.current?.dispose();
      locationRef.current = null;
      if (mapRef.current && markersRef.current.length > 0) {
        mapRef.current.remove(markersRef.current);
      }
      markersRef.current = [];
      latestCheckinTimesRef.current = new Map();
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, [loadDataset]);

  const statusText = selectedPoint
    ? normalizeWifiTaskStatus(selectedPoint.task_status)
    : "";
  const showToolDock = !selectedPoint && viewState === "ready"
    && (route.stage === "idle" || (route.stage === "result" && route.saved && !route.resultOpen));

  return (
    <main className="mobile-task-map">
      <div ref={containerRef} className="mobile-task-map__canvas" aria-label="卫星和路网地图" />

      <button
        type="button"
        className="mobile-task-map__back"
        onClick={() => {
          if (returningToAppsRef.current) return;
          returningToAppsRef.current = true;
          void openAppsInMiniProgram()
            .catch(error => setLocationMessage(error instanceof Error ? error.message : "返回应用页失败，请重试"))
            .finally(() => { returningToAppsRef.current = false; });
        }}
        aria-label="返回应用页"
        title="返回应用页"
      >
        <Undo2 size={18} strokeWidth={1.8} aria-hidden="true" />
      </button>

      <div className="mobile-task-map__controls" aria-label="地图操作">
        <button
          type="button"
          className="mobile-task-map__control"
          onClick={() => { void loadDataset(true); }}
          disabled={refreshing || viewState === "loading"}
          aria-label="刷新当前用户点位"
          title="刷新点位"
        >
          <RefreshCw size={18} strokeWidth={1.8} className={refreshing ? "is-spinning" : ""} />
        </button>
        <button
          type="button"
          className="mobile-task-map__control"
          onClick={() => {
            setSelectedPoint(null);
            locationRef.current?.locate();
          }}
          aria-label="定位到我的位置"
          title="定位到我的位置"
        >
          <LocateFixed size={18} strokeWidth={1.8} />
        </button>
      </div>

      {showToolDock && <MobileMapToolDock refreshing={refreshing}
        onPlan={() => route.start()} />}

      <MobileMapRoutePanel route={route} taskAreas={buildMobileMapTaskAreas(dataset?.tasks ?? [], dataset?.points ?? EMPTY_POINTS)}
        onLocateArea={area => locateTaskAreaPoint(mapRef.current, area.points)} />

      {viewState === "loading" && <MobileMapLoading />}
      {locationMessage && (
        <MobileMapNotice message={locationMessage} onClose={() => setLocationMessage("")} />
      )}
      {(viewState === "error" || viewState === "empty") && (
        <section className={`mobile-task-map__state mobile-task-map__state--${viewState}`} role="status">
          <MapPin size={24} aria-hidden="true" />
          <strong>{getStateTitle(viewState)}</strong>
          <p>{getStateMessage(viewState, errorMessage)}</p>
          {viewState === "error" && (
            <button type="button" onClick={() => void loadDataset()}>重新加载</button>
          )}
        </section>
      )}

      {selectedPoint && (
        <section className="mobile-task-map__sheet" aria-label="当前点位信息">
          <div className="mobile-task-map__sheet-handle" aria-hidden="true" />
          <header className="mobile-task-map__sheet-header">
            <div>
              <div className="mobile-task-map__sheet-title-row">
                {dataset && <MobileMapPointTitle point={selectedPoint} dataset={dataset} />}
                <span className={`mobile-task-map__status mobile-task-map__status--${getStatusTone(statusText)}`}>
                  {statusText}
                </span>
              </div>
              <p>{selectedPoint.taskName}</p>
            </div>
            <button type="button" onClick={() => setSelectedPoint(null)} aria-label="关闭点位信息">
              <X size={20} />
            </button>
          </header>
          <dl className="mobile-task-map__details">
            {WIFI_MARKER_INFO_FIELDS.map((field) => (
              <Detail
                key={field.label}
                label={field.label}
                value={toWifiMarkerDisplayValue(field.get(selectedPoint))}
              />
            ))}
          </dl>
          <MobileMapNavigationButton key={`${selectedPoint.taskId}:${selectedPoint.id}:${selectedPoint.wifi_mac}:${selectedPoint.longitude}:${selectedPoint.latitude}`} point={selectedPoint} owner={navigationOwner(dataset?.user)} mode={route.mode} />
        </section>
      )}
    </main>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="mobile-task-map__detail">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function fitMapToMarkers(map: any, markers: any[], points: MobileMapPoint[]): void {
  if (!map || points.length === 0 || markers.length === 0) return;
  if (points.length === 1) {
    map.setZoomAndCenter(17, [points[0].longitude, points[0].latitude], false);
    return;
  }
  map.setFitView(markers, false, [88, 56, 120, 56], 18);
}

function createMarkerLabel(label: string, statusLabel: string, latestCheckinTime: string): string {
  return [
    "<span class=\"mobile-task-map__marker-label\">",
    label ? `<span>${escapeHtml(label)}</span>` : "",
    statusLabel
      ? `<span class="mobile-task-map__marker-status mobile-task-map__marker-status--${statusLabel === "已弃降" ? "discarded" : "reserved"}">${escapeHtml(statusLabel)}</span>`
      : "",
    latestCheckinTime
      ? `<span class="mobile-task-map__marker-checkin">已打卡 · ${escapeHtml(latestCheckinTime)}</span>`
      : "",
    "</span>",
  ].join("");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#039;",
  })[character] ?? character);
}

function getStatusTone(status: string): string {
  if (status === "已完结") return "done";
  if (status === "已蓄水") return "reserved";
  if (status === "危险状态") return "danger";
  return "pending";
}

function getStateTitle(state: ViewState): string {
  if (state === "empty") return "暂无派发点位";
  return "地图暂时无法加载";
}

function getStateMessage(state: ViewState, errorMessage: string): string {
  if (state === "empty") return "当前用户还没有已派发的地图点位";
  return errorMessage;
}
