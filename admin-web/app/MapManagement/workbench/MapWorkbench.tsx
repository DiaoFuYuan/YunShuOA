import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { fetchAmapDistrictBoundary, fetchReverseGeocode } from "../../Api/AmapApi";
import type { DistrictMapCard } from "../core/DistrictMapConfig";
import type { LatLngPoint } from "../core/MapTypes";
import type { HomeWorkbenchTool } from "../core/MapWorkbenchModel";
import { svg } from "../../../utils/assetPath";
import { getHomeWorkbenchModel } from "../core/MapWorkbenchModel";
import type { MapInitialLoadStatus } from "../core/MapLoadStatus";
import { loadAmapSdk } from "../core/AmapSdk";
import { renderCustomMarkerLayer } from "../customMarker/CustomMarkerLayer";
import { createCustomMarkerPoint, CustomMarkerModal } from "../customMarker/CustomMarkerModal";
import type { CustomMarkerPoint } from "../customMarker/CustomMarkerTypes";
import { DistrictBoundaryMask } from "../district/DistrictBoundaryMask";
import { DispatchUserDrawer } from "../dispatch/DispatchUserDrawer";
import { DrawingManager, renderTaskPolygonOnMap, renderTaskLabelOnMap } from "../dispatch/DrawingManager";
import type { DispatchUserInfo, DrawingTask } from "../dispatch/TaskSelection";
import { filterTaskAreasByMap } from "../dispatch/TaskFilters";
import type { TaskPointProgress } from "../dispatch/TaskStatus";
import { ServiceCenterLayerToggle } from "../serviceCenter/ServiceCenterLayerToggle";
import type { ServiceCenterOption } from "../serviceCenter/ServiceCenterSelection";
import { MarkerInfoPopup } from "../wifi/MarkerInfoPopup";
import {
  isPointFilterAvailable,
  OperatorFilter,
  type CEndpointQuality,
  type ConnectedDeviceRange,
  type EndpointQuality,
  type OperatorKey,
} from "../wifi/OperatorFilter";
import { WifiMarkerLegend } from "../wifi/WifiMarkerLegend";
import { filterWifiByServiceCenters } from "../wifi/WifiMarkerFilters";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import { DrawingConfirmOverlay } from "./DrawingConfirmOverlay";
import { FloatingToolbar } from "./FloatingToolbar";
import { TaskListPanel } from "./TaskListPanel";
import { TaskStatusControl } from "./TaskStatusControl";
import { usePlaceSearch } from "./UsePlaceSearch";
import { WorkbenchLoadingOverlay, getWorkbenchLoadingState } from "./WorkbenchLoadingOverlay";
import { Icon } from "../../../common/Icon";

type MapWorkbenchProps = {
  mapCard: DistrictMapCard;
  mobileMode?: boolean;
  keyword: string;
  onMapReady: (map: MapEngine.Map) => void;
  onOpenBatchImport: () => void;
  mapRef: MutableRefObject<MapEngine.Map | null>;
  selectedOperators: Set<OperatorKey>;
  onOperatorFilterChange: (selected: Set<OperatorKey>) => void;
  selectedCEndpointQualities: Set<CEndpointQuality>;
  onCEndpointQualityFilterChange: (selected: Set<CEndpointQuality>) => void;
  selectedWifiCoverageQualities: Set<EndpointQuality>;
  onWifiCoverageQualityFilterChange: (selected: Set<EndpointQuality>) => void;
  selectedConcentrationPeriods: Set<string>;
  onConcentrationPeriodFilterChange: (selected: Set<string>) => void;
  connectedDeviceRange: ConnectedDeviceRange;
  onConnectedDeviceRangeFilterChange: (range: ConnectedDeviceRange) => void;
  popupRow: WifiMarkerRow | null;
  popupPixel: { x: number; y: number };
  popupLoading: boolean;
  onClosePopup: () => void;
  popupLatLng: { lat: number; lng: number } | null;
  onUpdatePopupPixel: (x: number, y: number) => void;
  serviceCenterOptions: ServiceCenterOption[];
  selectedServiceCenters: Set<string>;
  drawingTasks: DrawingTask[];
  taskStatusTasks: DrawingTask[];
  onTaskConfirmed: (polygon: LatLngPoint[]) => void;
  onDispatchTask: (taskId: string, userInfo: DispatchUserInfo) => void;
  onDeleteTask: (taskId: string) => void;
  onDeleteStatusTask?: (taskId: string) => void;
  canDeleteTask?: (task: DrawingTask) => boolean;
  onTaskDetailOpen?: (taskId: string) => void;
  getTaskPointProgress: (task: DrawingTask) => TaskPointProgress;
  initialLoadStatus: MapInitialLoadStatus;
  onServiceCenterFilterChange: (names: Set<string>) => void;
  /** 当前区县的 WiFi 点位数据，供子组件查询运营商等信息 */
  wifiRows?: WifiMarkerRow[];
};

type MapViewAnimation = {
  cancel: () => void;
};

export function MapWorkbench({
  mapCard,
  mobileMode = false,
  keyword,
  onMapReady,
  onOpenBatchImport,
  mapRef,
  selectedOperators,
  onOperatorFilterChange,
  selectedCEndpointQualities,
  onCEndpointQualityFilterChange,
  selectedWifiCoverageQualities,
  onWifiCoverageQualityFilterChange,
  selectedConcentrationPeriods,
  onConcentrationPeriodFilterChange,
  connectedDeviceRange,
  onConnectedDeviceRangeFilterChange,
  popupRow,
  popupPixel,
  popupLoading,
  onClosePopup,
  popupLatLng,
  onUpdatePopupPixel,
  serviceCenterOptions,
  selectedServiceCenters,
  drawingTasks,
  taskStatusTasks,
  onTaskConfirmed,
  onDispatchTask,
  onDeleteTask,
  onDeleteStatusTask,
  canDeleteTask,
  onTaskDetailOpen,
  getTaskPointProgress,
  initialLoadStatus,
  onServiceCenterFilterChange,
  wifiRows,
}: MapWorkbenchProps) {
  const markerCursorUrl = svg("map/custom/dw1-cursor.svg");
  const serviceCenterScopedWifiRows = useMemo(
    () => filterWifiByServiceCenters(wifiRows ?? [], selectedServiceCenters),
    [selectedServiceCenters, wifiRows],
  );

  // 注入 CSS 变量供 drawingTool.css 使用（CSS 无法读取 import.meta.env.BASE_URL）
  useEffect(() => {
    document.documentElement.style.setProperty("--marker-cursor-url", `url("${markerCursorUrl}")`);
    return () => {
      document.documentElement.style.removeProperty("--marker-cursor-url");
    };
  }, [markerCursorUrl]);

  const model = getHomeWorkbenchModel();
  const [isListCollapsed, setIsListCollapsed] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [mapLoadAttempt, setMapLoadAttempt] = useState(0);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<MapEngine.Map | null>(null);
  const onMapReadyRef = useRef(onMapReady);
  onMapReadyRef.current = onMapReady;

  const [isDrawingMode, setIsDrawingMode] = useState(false);
  const [isMarkerMode, setIsMarkerMode] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmPolygon, setConfirmPolygon] = useState<LatLngPoint[] | null>(null);
  const [dispatchingTask, setDispatchingTask] = useState<DrawingTask | null>(null);
  const [isTaskStatusPanelOpen, setIsTaskStatusPanelOpen] = useState(false);
  const [editingCustomMarker, setEditingCustomMarker] = useState<CustomMarkerPoint | null>(null);
  const [customMarkerPopupPixel, setCustomMarkerPopupPixel] = useState<{ x: number; y: number } | null>(null);
  const [loadingCustomMarkerId, setLoadingCustomMarkerId] = useState<string | null>(null);
  const [customMarkers, setCustomMarkers] = useState<CustomMarkerPoint[]>([]);
  const isMarkerModeRef = useRef(false);
  const isDrawingModeRef = useRef(false);
  const loadingCustomMarkerIdRef = useRef<string | null>(null);
  const customMarkerAutoPanMarkerIdRef = useRef<string | null>(null);
  const customMarkerAutoPanAnimationRef = useRef<MapViewAnimation | null>(null);
  const drawingManagerRef = useRef<DrawingManager | null>(null);
  const taskPolygonLayersRef = useRef<MapEngine.MultiPolygon[]>([]);
  const taskLabelLayersRef = useRef<MapEngine.MultiLabel[]>([]);
  const customMarkerLayerRef = useRef<MapEngine.MultiMarker | null>(null);
  const {
    searchKeyword,
    suggestions,
    isSearching,
    handleSearchChange,
    handleSelectSuggestion,
  } = usePlaceSearch({ mapCard, mapRef: mapInstanceRef });

  const clearTaskPolygons = useCallback(() => {
    for (const layer of taskPolygonLayersRef.current) {
      layer.destroy();
    }
    taskPolygonLayersRef.current = [];
    for (const layer of taskLabelLayersRef.current) {
      layer.destroy();
    }
    taskLabelLayersRef.current = [];
  }, []);

  const renderTaskPolygons = useCallback((tasks: DrawingTask[], zoomLevel?: number) => {
    const map = mapInstanceRef.current;
    if (!map || map.isDestroyed()) return;
    clearTaskPolygons();
    const filteredTasks = filterTaskAreasByMap(tasks, mapCard.id);
    const currentZoom = zoomLevel ?? map.getZoom();
    for (const task of filteredTasks) {
      // 渲染任务区多边形
      const layer = renderTaskPolygonOnMap(map, task.polygon, task.colorIndex, task.filterConditions, task);
      taskPolygonLayersRef.current.push(layer);
      // 渲染任务区文字标签，传入当前缩放级别
      const labelLayer = renderTaskLabelOnMap(map, task.polygon, task, currentZoom);
      if (labelLayer) {
        taskLabelLayersRef.current.push(labelLayer);
      }
    }
  }, [clearTaskPolygons, mapCard.id]);

  useEffect(() => {
    if (mapReady) {
      renderTaskPolygons(drawingTasks);
    }
  }, [drawingTasks, mapReady, renderTaskPolygons]);

  // 监听地图缩放事件，重新渲染任务区文字标签（使字体大小随缩放变化）
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    function handleZoomChange() {
      // 使用防抖，避免频繁重新渲染
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        renderTaskPolygons(drawingTasks);
      }, 200);
    }

    map.on("zoom", handleZoomChange);

    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      // MapEngine.destroy removes listeners for the map instance.
    };
  }, [mapReady, drawingTasks, renderTaskPolygons]);

  useEffect(() => {
    isMarkerModeRef.current = isMarkerMode;
  }, [isMarkerMode]);

  useEffect(() => {
    isDrawingModeRef.current = isDrawingMode;
  }, [isDrawingMode]);

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || !isMarkerMode) return;
    return applyMarkerCursor(container);
  }, [isMarkerMode]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (mobileMode || !mapReady || !map) return;

    customMarkerLayerRef.current?.destroy();
    customMarkerLayerRef.current = renderCustomMarkerLayer(map, customMarkers, (point) => {
      setEditingCustomMarker(point);
      setCustomMarkerPopupPixel(getMarkerPixel(map, point));
    });

    return () => {
      customMarkerLayerRef.current?.destroy();
      customMarkerLayerRef.current = null;
    };
  }, [customMarkers, mapReady, mobileMode]);

  function handleToolClick(tool: HomeWorkbenchTool) {
    if (tool.label === "批量导入") {
      onOpenBatchImport();
      return;
    }

    if (tool.label === "绘制线") {
      toggleLineDrawing();
      return;
    }

    if (tool.label === "标记位置") {
      toggleMarkerMode();
    }
  }

  function toggleMarkerMode() {
    if (isMarkerMode) {
      setIsMarkerMode(false);
      return;
    }
    if (isDrawingMode) {
      drawingManagerRef.current?.destroy();
      drawingManagerRef.current = null;
      setIsDrawingMode(false);
    }
    setEditingCustomMarker(null);
    setCustomMarkerPopupPixel(null);
    setIsMarkerMode(true);
  }

  function handleSaveCustomMarker(point: CustomMarkerPoint) {
    setCustomMarkers((current) => {
      const existingIndex = current.findIndex((item) => item.id === point.id);
      if (existingIndex === -1) return [...current, point];
      return current.map((item) => item.id === point.id ? point : item);
    });
    setEditingCustomMarker(point);
    const map = mapInstanceRef.current;
    if (map) setCustomMarkerPopupPixel(getMarkerPixel(map, point));
  }

  async function fillCustomMarkerPlaceInfo(point: CustomMarkerPoint) {
    loadingCustomMarkerIdRef.current = point.id;
    setLoadingCustomMarkerId(point.id);
    try {
      const place = await fetchReverseGeocode(point.latitude, point.longitude);
      const updatedPoint = place ? mergeResolvedPlaceInfo(point, point, place) : point;
      if (loadingCustomMarkerIdRef.current !== point.id) return;

      setCustomMarkers((current) =>
        current.map((item) => item.id === point.id ? mergeResolvedPlaceInfo(item, point, updatedPoint) : item),
      );
      setEditingCustomMarker(updatedPoint);
      const map = mapInstanceRef.current;
      if (map) setCustomMarkerPopupPixel(getMarkerPixel(map, updatedPoint));
    } catch (error) {
      console.warn("逆地址解析失败", error);
      if (loadingCustomMarkerIdRef.current === point.id) {
        setEditingCustomMarker(point);
        const map = mapInstanceRef.current;
        if (map) setCustomMarkerPopupPixel(getMarkerPixel(map, point));
      }
    } finally {
      if (loadingCustomMarkerIdRef.current === point.id) {
        loadingCustomMarkerIdRef.current = null;
        setLoadingCustomMarkerId(null);
      }
    }
  }

  function handleCloseCustomMarkerModal() {
    setEditingCustomMarker(null);
    setCustomMarkerPopupPixel(null);
    loadingCustomMarkerIdRef.current = null;
    setLoadingCustomMarkerId(null);
    customMarkerAutoPanAnimationRef.current?.cancel();
    customMarkerAutoPanAnimationRef.current = null;
    customMarkerAutoPanMarkerIdRef.current = null;
  }

  function toggleLineDrawing() {
    if (isDrawingMode) {
      drawingManagerRef.current?.destroy();
      drawingManagerRef.current = null;
      setIsDrawingMode(false);
      return;
    }
    startDrawing();
  }

  function startDrawing() {
    const map = mapInstanceRef.current;
    if (!map) return;
    setIsMarkerMode(false);
    setEditingCustomMarker(null);
    setCustomMarkerPopupPixel(null);

    const manager = new DrawingManager(map, {
      onPolygonClosed: (polygon) => {
        setConfirmPolygon(polygon);
        setIsConfirming(true);
      },
      onCancel: () => {
        drawingManagerRef.current = null;
        setIsDrawingMode(false);
      },
    });
    drawingManagerRef.current = manager;
    manager.startDrawing();
    setIsDrawingMode(true);
  }

  function handleConfirmDrawing() {
    if (!confirmPolygon) return;
    onTaskConfirmed(confirmPolygon);
    drawingManagerRef.current?.destroy();
    drawingManagerRef.current = null;
    setIsConfirming(false);
    setConfirmPolygon(null);
    setIsDrawingMode(false);
  }

  function handleCancelConfirm() {
    drawingManagerRef.current?.destroy();
    setIsConfirming(false);
    setConfirmPolygon(null);

    const map = mapInstanceRef.current;
    if (!map) {
      setIsDrawingMode(false);
      return;
    }
    startDrawing();
  }

  function handleOpenDispatchPicker(taskId: string) {
    const task = drawingTasks.find((currentTask) => currentTask.id === taskId);
    if (task) setDispatchingTask(task);
  }

  function handleConfirmDispatchUser(userInfo: DispatchUserInfo) {
    if (dispatchingTask) {
      onDispatchTask(dispatchingTask.id, userInfo);
    }
    setDispatchingTask(null);
  }

  function handleLocateTask(taskId: string) {
    const task = drawingTasks.find((currentTask) => currentTask.id === taskId);
    if (!task || !mapInstanceRef.current) return;
    const bounds = new MapEngine.LatLngBounds();
    for (const point of task.polygon) {
      bounds.extend(new MapEngine.LatLng(point.lat, point.lng));
    }
    mapInstanceRef.current.fitBounds(bounds, { padding: 80 });
  }

  function handleLocatePoint(lat: number, lng: number) {
    if (!mapInstanceRef.current) return;
    mapInstanceRef.current.setCenter(new MapEngine.LatLng(lat, lng));
    mapInstanceRef.current.setZoom(17);
  }

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;
    const mapContainer = container;
    let cancelled = false;

    async function bootMap() {
      try {
        setMapLoadError(null);
        await loadAmapSdk();

        const boundary = await fetchAmapDistrictBoundary(mapCard.districtId);

        if (cancelled || mapInstanceRef.current || !mapContainer.isConnected) return;
        const map = new MapEngine.Map(mapContainer, {
          center: new MapEngine.LatLng(boundary.center.lat, boundary.center.lng),
          zoom: 13,
        });
        map.on("click", (event) => {
          if (!isMarkerModeRef.current || isDrawingModeRef.current) return;
          if (typeof event.originalEvent?.button === "number" && event.originalEvent.button !== 0) return;
          const point = createCustomMarkerPoint(event.latLng.lat, event.latLng.lng);
          setCustomMarkers((current) => [...current, point]);
          setIsMarkerMode(false);
          void fillCustomMarkerPlaceInfo(point);
        });
        mapInstanceRef.current = map;
        mapRef.current = map;
        setMapReady(true);
        onMapReadyRef.current(map);
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "未知错误";
        console.error("高德地图初始化失败", error);
        setMapLoadError(message);
      }
    }

    void bootMap();

    return () => {
      cancelled = true;
      customMarkerAutoPanAnimationRef.current?.cancel();
      customMarkerAutoPanAnimationRef.current = null;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.destroy();
        // 同步清空父级引用：在途的异步点位加载流程都通过
        // mapRef.current !== map 判断当前地图是否仍有效，父级引用不清空时
        // 这些流程会继续操作已销毁的地图实例（AMap 内部 _view 已删除，getZoom 直接抛错）。
        if (mapRef.current === mapInstanceRef.current) {
          mapRef.current = null;
        }
        mapInstanceRef.current = null;
      }
    };
  }, [mapRef, mapLoadAttempt, mapCard.districtId]);

  const retryMapLoad = useCallback(() => {
    setMapLoadError(null);
    setMapReady(false);
    setMapLoadAttempt((current) => current + 1);
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !popupLatLng) return;

    function syncPixel() {
      const point = map!.projectToContainer(new MapEngine.LatLng(popupLatLng!.lat, popupLatLng!.lng));
      if (point) onUpdatePopupPixel(point.x, point.y);
    }

    map.on("zoom", syncPixel);
    map.on("move", syncPixel);

    return () => {
      // MapEngine.destroy removes listeners for the map instance.
    };
  }, [popupLatLng, onUpdatePopupPixel]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const marker = editingCustomMarker;
    if (!map || !marker) return;
    const selectedMarker: CustomMarkerPoint = marker;
    customMarkerAutoPanAnimationRef.current?.cancel();
    customMarkerAutoPanAnimationRef.current = null;
    customMarkerAutoPanMarkerIdRef.current = null;

    function syncCustomMarkerPixel() {
      setCustomMarkerPopupPixel(getMarkerPixel(map!, selectedMarker));
    }

    syncCustomMarkerPixel();
    map.on("zoom", syncCustomMarkerPixel);
    map.on("move", syncCustomMarkerPixel);

    return () => {
      // MapEngine.destroy removes listeners for the map instance.
    };
  }, [editingCustomMarker]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const container = mapContainerRef.current;
    if (!map || !container || !editingCustomMarker || !customMarkerPopupPixel) return;
    if (customMarkerAutoPanAnimationRef.current) return;
    if (customMarkerAutoPanMarkerIdRef.current === editingCustomMarker.id) return;

    const frameId = window.requestAnimationFrame(() => {
      const animation = panMapForCustomMarkerPopover(map, container, () => {
        customMarkerAutoPanAnimationRef.current = null;
        setCustomMarkerPopupPixel(getMarkerPixel(map, editingCustomMarker));
      });
      customMarkerAutoPanMarkerIdRef.current = editingCustomMarker.id;
      if (animation) {
        customMarkerAutoPanAnimationRef.current = animation;
      }
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [editingCustomMarker, customMarkerPopupPixel]);

  const loadingState = getWorkbenchLoadingState(mapReady, mapLoadError, initialLoadStatus);

  return (
    <section className={mobileMode ? "map-workbench map-workbench--mobile" : "map-workbench"} aria-label="地图工作台">
      <div className="map-workbench__map">
        <div
          ref={mapContainerRef}
          className={[
            "map-workbench__real-map",
            isDrawingMode ? "map-workbench__real-map--drawing" : "",
            isMarkerMode ? "map-workbench__real-map--marking" : "",
          ].filter(Boolean).join(" ")}
        />
        <DistrictBoundaryMask map={mapReady ? mapInstanceRef.current : null} mapCard={mapCard} />
        {loadingState.visible && (
          <WorkbenchLoadingOverlay
            state={loadingState}
            onRetry={mapLoadError ? retryMapLoad : undefined}
          />
        )}
        {!loadingState.visible && initialLoadStatus.preview && !initialLoadStatus.ready && (
          <div className="map-workbench__cache-sync" role="status">
            <div>
              <strong>{initialLoadStatus.title}</strong>
              <span>{initialLoadStatus.detail}</span>
            </div>
            <div className="map-workbench__cache-sync-progress">
              <span style={{ width: `${Math.max(0, Math.min(100, initialLoadStatus.progress))}%` }} />
            </div>
            <em>{Math.round(initialLoadStatus.progress)}%</em>
          </div>
        )}
        {!loadingState.visible && initialLoadStatus.warning && (
          <div className="map-workbench__cache-warning" role="status">
            <strong>{initialLoadStatus.title}</strong>
            <span>{initialLoadStatus.detail}</span>
          </div>
        )}
        {!mobileMode && (
          <>
            <TaskListPanel
              isCollapsed={isListCollapsed}
              model={model}
              onToggle={() => setIsListCollapsed((current) => !current)}
              tasks={drawingTasks}
              onDispatchTask={handleOpenDispatchPicker}
              onLocateTask={handleLocateTask}
              onDeleteTask={onDeleteTask}
              mapCardId={mapCard.id}
            />
            <TaskStatusControl
              isOpen={isTaskStatusPanelOpen}
              tasks={taskStatusTasks}
              onClose={() => setIsTaskStatusPanelOpen(false)}
              onLocateTask={handleLocateTask}
              onLocatePoint={handleLocatePoint}
              getTaskPointProgress={getTaskPointProgress}
              onToggle={() => setIsTaskStatusPanelOpen((current) => !current)}
              onDeleteTask={onDeleteStatusTask}
              canDeleteTask={canDeleteTask}
              onTaskDetailOpen={onTaskDetailOpen}
              wifiRows={wifiRows}
            />
            <FloatingToolbar
              keyword={searchKeyword}
              onKeywordChange={handleSearchChange}
              tools={model.tools}
              onToolClick={handleToolClick}
              activeTool={isDrawingMode ? "绘制线" : isMarkerMode ? "标记位置" : null}
              suggestions={suggestions}
              isSearching={isSearching}
              onSelectSuggestion={handleSelectSuggestion}
            />
            <div className="map-workbench__scale">2 公里</div>
            <div className="map-workbench__copyright">高德地图 © 2026 AutoNavi</div>
            <OperatorFilter
              disabled={!isPointFilterAvailable(selectedServiceCenters)}
              selected={selectedOperators}
              onChange={onOperatorFilterChange}
              selectedCEndpointQualities={selectedCEndpointQualities}
              onCEndpointQualityChange={onCEndpointQualityFilterChange}
              selectedWifiCoverageQualities={selectedWifiCoverageQualities}
              onWifiCoverageQualityChange={onWifiCoverageQualityFilterChange}
              selectedConcentrationPeriods={selectedConcentrationPeriods}
              onConcentrationPeriodChange={onConcentrationPeriodFilterChange}
              connectedDeviceRange={connectedDeviceRange}
              onConnectedDeviceRangeChange={onConnectedDeviceRangeFilterChange}
              wifiRows={serviceCenterScopedWifiRows}
            />
            <WifiMarkerLegend />
          </>
        )}
        {(popupRow || popupLoading) && (
          <MarkerInfoPopup
            row={popupRow}
            loading={popupLoading}
            pixelX={popupPixel.x}
            pixelY={popupPixel.y}
            onClose={onClosePopup}
          />
        )}
        {!mobileMode && (
          <ServiceCenterLayerToggle
            options={serviceCenterOptions}
            selected={selectedServiceCenters}
            onConfirm={onServiceCenterFilterChange}
          />
        )}

        {loadingCustomMarkerId && (
          <div className="custom-marker-center-loading" aria-live="polite">
            <span className="custom-marker-center-loading__spinner" aria-hidden="true" />
            <span>数据加载中</span>
          </div>
        )}

        {!mobileMode && isConfirming && (
          <DrawingConfirmOverlay
            onCancel={handleCancelConfirm}
            onConfirm={handleConfirmDrawing}
          />
        )}

        {!mobileMode && dispatchingTask && (
          <DispatchUserDrawer
            taskName={dispatchingTask.name}
            pointCount={dispatchingTask.pointCount}
            onConfirm={handleConfirmDispatchUser}
            onClose={() => setDispatchingTask(null)}
          />
        )}

        {!mobileMode && (
          <CustomMarkerModal
            point={editingCustomMarker}
            pixel={customMarkerPopupPixel}
            onClose={handleCloseCustomMarkerModal}
            onSave={handleSaveCustomMarker}
          />
        )}
      </div>
    </section>
  );
}

function mergeResolvedPlaceInfo(
  current: CustomMarkerPoint,
  initial: CustomMarkerPoint,
  place: { name: string; address: string },
): CustomMarkerPoint {
  return {
    ...current,
    name: current.name === initial.name ? place.name || current.name : current.name,
    address: current.address === initial.address ? place.address || current.address : current.address,
  };
}

function getMarkerPixel(map: MapEngine.Map, point: CustomMarkerPoint): { x: number; y: number } {
  const pixel = map.projectToContainer(new MapEngine.LatLng(point.latitude, point.longitude));
  return { x: pixel.x, y: pixel.y };
}

function panMapForCustomMarkerPopover(
  map: MapEngine.Map,
  mapContainer: HTMLElement,
  onAnimationEnd: () => void,
): MapViewAnimation | null {
  const workbench = mapContainer.parentElement;
  if (!workbench) return null;

  const popover = workbench.querySelector<HTMLElement>(".custom-marker-popover");
  if (!popover) return null;

  const workbenchRect = workbench.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const markerRect = mapContainer.getBoundingClientRect();
  const toolbarRect = workbench.querySelector<HTMLElement>(".map-floating-toolbar")?.getBoundingClientRect();

  const margin = 16;
  const popoverGap = 34;
  const markerScreenX = markerRect.left + popover.offsetLeft;
  const markerScreenY = markerRect.top + popover.offsetTop;
  const safeRect = {
    left: workbenchRect.left + margin,
    right: workbenchRect.right - margin,
    top: workbenchRect.top + margin,
    bottom: workbenchRect.bottom - margin,
  };

  if (toolbarRect && rectsOverlapHorizontally(popoverRect, toolbarRect)) {
    safeRect.top = Math.max(safeRect.top, toolbarRect.bottom + margin);
  }

  let dx = 0;
  let dy = 0;
  const settlePadding = 6;

  const minMarkerX = safeRect.left + popoverRect.width / 2;
  const maxMarkerX = safeRect.right - popoverRect.width / 2;
  const minMarkerY = safeRect.top + popoverRect.height + popoverGap;
  const maxMarkerY = safeRect.bottom - margin;

  if (markerScreenX < minMarkerX) {
    dx = minMarkerX - markerScreenX + settlePadding;
  } else if (markerScreenX > maxMarkerX) {
    dx = maxMarkerX - markerScreenX - settlePadding;
  }

  if (markerScreenY < minMarkerY) {
    dy = minMarkerY - markerScreenY + settlePadding;
  } else if (markerScreenY > maxMarkerY) {
    dy = maxMarkerY - markerScreenY - settlePadding;
  }

  if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return null;

  return animateMapViewByScreenOffset(map, roundPanOffset(dx), roundPanOffset(dy), onAnimationEnd);
}

function rectsOverlapHorizontally(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left;
}

function roundPanOffset(value: number): number {
  return Math.round(value);
}

function animateMapViewByScreenOffset(
  map: MapEngine.Map,
  screenDx: number,
  screenDy: number,
  onComplete: () => void,
): MapViewAnimation | null {
  const center = map.getCenter();
  const centerPoint = map.projectToContainer(center);
  if (!centerPoint) {
    onComplete();
    return null;
  }

  const targetCenterPoint = {
    x: centerPoint.x - screenDx,
    y: centerPoint.y - screenDy,
  };
  const targetCenter = map.unprojectFromContainer(targetCenterPoint);
  const distance = Math.hypot(screenDx, screenDy);
  const durationMs = Math.min(520, Math.max(260, distance * 0.85));
  const startMs = performance.now();
  let frameId = 0;
  let cancelled = false;

  function step(nowMs: number) {
    if (cancelled) return;

    const progress = Math.min(1, (nowMs - startMs) / durationMs);
    const eased = easeInOutCubic(progress);
    const nextCenter = new MapEngine.LatLng(
      center.lat + (targetCenter.lat - center.lat) * eased,
      center.lng + (targetCenter.lng - center.lng) * eased,
    );
    map.setCenter(nextCenter);

    if (progress < 1) {
      frameId = window.requestAnimationFrame(step);
      return;
    }
    map.setCenter(targetCenter);
    onComplete();
  }

  frameId = window.requestAnimationFrame(step);
  return {
    cancel: () => {
      cancelled = true;
      if (frameId) window.cancelAnimationFrame(frameId);
    },
  };
}

function easeInOutCubic(value: number): number {
  return value < 0.5
    ? 4 * value * value * value
    : 1 - Math.pow(-2 * value + 2, 3) / 2;
}

function applyMarkerCursor(container: HTMLElement): () => void {
  const cursorSvg = svg("map/custom/dw1-cursor.svg");
  const cursor = `url("${cursorSvg}") 16 30, copy`;
  const originalCursorByElement = new Map<HTMLElement, { value: string; priority: string }>();

  function applyToElement(element: HTMLElement) {
    if (!originalCursorByElement.has(element)) {
      originalCursorByElement.set(element, {
        value: element.style.getPropertyValue("cursor"),
        priority: element.style.getPropertyPriority("cursor"),
      });
    }
    element.style.setProperty("cursor", cursor, "important");
  }

  function applyToTree() {
    applyToElement(container);
    container.querySelectorAll<HTMLElement>("*").forEach(applyToElement);
  }

  applyToTree();

  const observer = new MutationObserver(() => {
    applyToTree();
  });
  observer.observe(container, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
    for (const [element, original] of originalCursorByElement) {
      if (original.value) {
        element.style.setProperty("cursor", original.value, original.priority);
      } else {
        element.style.removeProperty("cursor");
      }
    }
  };
}
