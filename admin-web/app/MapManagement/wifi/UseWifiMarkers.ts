import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchWifiMarkerById,
  fetchWifiMarkerDatasetFromDatabase,
  fetchWifiMarkerSyncMeta,
} from "../../Api/Api";
import type { DistrictMapCard } from "../core/DistrictMapConfig";
import type { DrawingTask } from "../dispatch/TaskSelection";
import { getTaskPointProgress } from "../dispatch/TaskStatus";
import {
  INITIAL_MAP_LOAD_STATUS,
  type MapInitialLoadStatus,
} from "../core/MapLoadStatus";
import {
  buildServiceCenterOptions,
  type ServiceCenterOption,
} from "../serviceCenter/ServiceCenterSelection";
import { filterWifiByMapCard } from "./WifiMarkerFilters";
import {
  getWifiCacheKey,
  getWifiDatabaseFallbackScopeQueries,
  getWifiDatabaseScopeQueries,
} from "./WifiMarkerScope";
import {
  buildWifiMarkerCacheMetadata,
  isWifiMarkerCacheCurrent,
  loadWifiMarkerCacheRecord,
  saveWifiMarkerCache,
} from "./WifiMarkerCache";
import {
  findLatestWifiMarkerRow,
  getWifiMarkerIdentityKey,
  mergeWifiMarkerRows,
  normalizeWifiMarkerRows,
  type WifiMarkerRow,
} from "./WifiMarkers";
import {
  addWifiMassMarkers,
  clearWifiMassMarkerLayers,
  getCurrentMapZoom,
  shouldRenderWifiMarkerLabels,
} from "./WifiMarkerRenderer";
import {
  getDefaultCEndpointQualityKeys,
  getDefaultOperatorKeys,
  getDefaultEndpointQualityKeys,
  type CEndpointQuality,
  type ConnectedDeviceRange,
  type EndpointQuality,
  type OperatorKey,
} from "./OperatorFilter";
import { WifiViewportClient } from "./WifiViewportClient";
import { WifiViewportLayers } from "./WifiViewportLayers";

const WIFI_RENDER_DEBOUNCE_MS = 120;

type WifiRenderOptions = {
  force?: boolean;
  reset?: boolean;
  onRenderProgress?: (rendered: number, total: number) => void;
};

type UseWifiMarkersOptions = {
  mapCard?: DistrictMapCard | null;
};

/**
 * 数据加载完成后当前区县仍无点位时，区分“账号数据权限不含该区县”与“该区县确实无数据”。
 * 后端按登录人归属分公司过滤点位；前端打开其他区县地图时会出现“有数据但不在权限范围”。
 */
function buildScopeMismatchMessage(
  mapCard: DistrictMapCard | null,
  rows: WifiMarkerRow[],
  scopedTotal: number,
): { title: string; detail: string } | undefined {
  if (!mapCard) return undefined;
  if (scopedTotal <= 0) return undefined;
  if (filterWifiByMapCard(rows, mapCard).length > 0) return undefined;
  return {
    title: "当前账号无该区县点位数据权限",
    detail: `您的数据范围不含「${mapCard.searchRegion}」的点位，如确需查看请联系管理员调整数据权限`,
  };
}

export function useWifiMarkers(options?: UseWifiMarkersOptions) {
  const mapCard = options?.mapCard ?? null;
  const cacheKey = getWifiCacheKey(mapCard);
  const mapRef = useRef<MapEngine.Map | null>(null);
  const viewportClientRef = useRef<WifiViewportClient | null>(null);
  const viewportResizeObserverRef = useRef<ResizeObserver | null>(null);
  const viewportLayersRef = useRef(new WifiViewportLayers());
  const filterVersionRef = useRef(0);
  const getViewportClient = useCallback(() => {
    if (!viewportClientRef.current) viewportClientRef.current = new WifiViewportClient();
    return viewportClientRef.current;
  }, []);
  const wifiMassLabelLayersRef = useRef<MapEngine.MassMarker[]>([]);
  const cachedWifiRowsRef = useRef<WifiMarkerRow[] | null>(null);
  const filteredWifiRowsRef = useRef<WifiMarkerRow[]>([]);
  const renderedWifiRowsRef = useRef<WifiMarkerRow[]>([]);
  const labelSignatureRef = useRef("");
  const wifiLayersSuspendedRef = useRef(false);
  const wifiRenderVersionRef = useRef(0);
  const renderTimerRef = useRef<number | null>(null);
  const fullDatasetAbortRef = useRef<AbortController | null>(null);
  const activeCacheKeyRef = useRef<string | null>(null);

  const [selectedOperators, setSelectedOperators] = useState<Set<OperatorKey>>(
    getDefaultOperatorKeys,
  );
  const selectedOperatorsRef = useRef(selectedOperators);
  selectedOperatorsRef.current = selectedOperators;

  const [selectedCEndpointQualities, setSelectedCEndpointQualities] = useState<Set<CEndpointQuality>>(
    getDefaultCEndpointQualityKeys,
  );
  const selectedCEndpointQualitiesRef = useRef(selectedCEndpointQualities);
  selectedCEndpointQualitiesRef.current = selectedCEndpointQualities;

  const [selectedWifiCoverageQualities, setSelectedWifiCoverageQualities] = useState<Set<EndpointQuality>>(
    getDefaultEndpointQualityKeys,
  );
  const selectedWifiCoverageQualitiesRef = useRef(selectedWifiCoverageQualities);
  selectedWifiCoverageQualitiesRef.current = selectedWifiCoverageQualities;

  const [selectedConcentrationPeriods, setSelectedConcentrationPeriods] = useState<Set<string>>(new Set());
  const selectedConcentrationPeriodsRef = useRef(selectedConcentrationPeriods);
  selectedConcentrationPeriodsRef.current = selectedConcentrationPeriods;

  const [connectedDeviceRange, setConnectedDeviceRange] = useState<ConnectedDeviceRange>({
    min: null,
    max: null,
  });
  const connectedDeviceRangeRef = useRef(connectedDeviceRange);
  connectedDeviceRangeRef.current = connectedDeviceRange;

  const [selectedServiceCenters, setSelectedServiceCenters] = useState<Set<string>>(new Set());
  const selectedServiceCentersRef = useRef(selectedServiceCenters);
  selectedServiceCentersRef.current = selectedServiceCenters;

  const [popupRow, setPopupRow] = useState<WifiMarkerRow | null>(null);
  const [popupPixel, setPopupPixel] = useState({ x: 0, y: 0 });
  const [popupLatLng, setPopupLatLng] = useState<{ lat: number; lng: number } | null>(null);
  const [popupLoading, setPopupLoading] = useState(false);
  const [serviceCenterOptions, setServiceCenterOptions] = useState<ServiceCenterOption[]>([]);
  const [mapScopedWifiRows, setMapScopedWifiRows] = useState<WifiMarkerRow[]>([]);
  const [initialLoadStatus, setInitialLoadStatus] =
    useState<MapInitialLoadStatus>(INITIAL_MAP_LOAD_STATUS);

  const updateCachedWifiRows = useCallback((rows: WifiMarkerRow[] | null) => {
    cachedWifiRowsRef.current = rows;
    // 缓存保存全市完整数据；区县数据由 filterRowsByCurrentControls 在渲染前筛选。
    if (!rows) setMapScopedWifiRows([]);
  }, []);

  const resetInitialLoadStatus = useCallback(() => {
    setInitialLoadStatus(INITIAL_MAP_LOAD_STATUS);
  }, []);

  const resetServiceCenterSelection = useCallback(() => {
    const emptySelection = new Set<string>();
    selectedServiceCentersRef.current = emptySelection;
    setSelectedServiceCenters(emptySelection);
  }, []);

  const closePopup = useCallback(() => {
    setPopupRow(null);
    setPopupLoading(false);
    setPopupLatLng(null);
  }, []);

  const updatePopupPixel = useCallback((x: number, y: number) => {
    setPopupPixel({ x, y });
  }, []);

  const getTaskPointCompletion = useCallback((task: DrawingTask) => (
    getTaskPointProgress(task, cachedWifiRowsRef.current)
  ), []);

  const filterRowsByCurrentControls = useCallback((allRows: WifiMarkerRow[]) => (
    getViewportClient().filter(allRows, {
      mapCard,
      operators: selectedOperatorsRef.current,
      cQualities: selectedCEndpointQualitiesRef.current,
      coverage: selectedWifiCoverageQualitiesRef.current,
      periods: selectedConcentrationPeriodsRef.current,
      devices: connectedDeviceRangeRef.current,
      centers: selectedServiceCentersRef.current,
    })
  ), [mapCard, getViewportClient]);

  const resetWifiMarkerRenderState = useCallback(() => {
    renderedWifiRowsRef.current = [];
  }, []);

  const renderWifiRows = useCallback(async (
    rows: WifiMarkerRow[],
    options?: WifiRenderOptions,
  ) => {
    const map = mapRef.current;
    if (!map || map.isDestroyed()) return;
    const currentZoom = getCurrentMapZoom(map);
    const shouldShowLabels = !wifiLayersSuspendedRef.current && shouldRenderWifiMarkerLabels(currentZoom, rows.length);
    const labelZoom = shouldShowLabels && currentZoom !== null ? Math.floor(currentZoom) : null;
    // Business consumers (drawing/dispatch/search) must keep the complete filtered set.
    // Only the private layer planner is viewport-limited, without a point-count cap.
    renderedWifiRowsRef.current = rows;
    const renderVersion = wifiRenderVersionRef.current + 1;
    wifiRenderVersionRef.current = renderVersion;

    const onMarkerClick = (clickedRow: WifiMarkerRow, lat: number, lng: number) => {
      setPopupLatLng({ lat, lng });
      setPopupRow(clickedRow);
      setPopupLoading(true);
      const point = mapRef.current?.projectToContainer(new MapEngine.LatLng(lat, lng));
      if (point) setPopupPixel({ x: point.x, y: point.y });
      if (clickedRow.id === undefined) {
        setPopupLoading(false);
        return;
      }
      fetchWifiMarkerById(clickedRow.id)
        .then((row) => setPopupRow(row ?? clickedRow))
        .catch((error) => {
          console.warn(`加载 WiFi 点位详情失败 ID=${clickedRow.id}`, error);
          setPopupRow(clickedRow);
        })
        .finally(() => setPopupLoading(false));
    };
    const shouldContinue = () => (
      wifiRenderVersionRef.current === renderVersion && mapRef.current === map
    );

    // Separate text from complete icon buckets so interaction can pause only text.
    const bounds = map.getBounds();
    const southWest = bounds.getSouthWest();
    const northEast = bounds.getNorthEast();
    const plan = await getViewportClient().query(rows, {
      west: southWest.lng, east: northEast.lng, south: southWest.lat, north: northEast.lat,
    }, currentZoom ?? 13, labelZoom);
    if (!shouldContinue()) return;
    await viewportLayersRef.current.update(map, rows, plan.groups, onMarkerClick, shouldContinue);
    if (!shouldContinue()) return;
    const visibleRows = plan.groups.flatMap(group => group.indices.map(index => rows[index]));
    if (shouldShowLabels && !wifiLayersSuspendedRef.current) {
      const labeledRows = visibleRows.filter(row => plan.labelKeys.has(getWifiMarkerIdentityKey(row)));
      const signature = JSON.stringify(labeledRows);
      if (signature !== labelSignatureRef.current || wifiMassLabelLayersRef.current.length === 0) {
        await addWifiMassMarkers(map, labeledRows, wifiMassLabelLayersRef.current, onMarkerClick,
          undefined, shouldContinue, { showLabels: true, labelZoom, onlyLabeled: true, includeIcon: false, labelKeys: plan.labelKeys });
        if (shouldContinue()) labelSignatureRef.current = signature;
      }
      if (shouldContinue()) for (const layer of wifiMassLabelLayersRef.current) layer.setVisible(true);
    } else {
      clearWifiMassMarkerLayers(wifiMassLabelLayersRef.current);
      labelSignatureRef.current = "";
    }
    options?.onRenderProgress?.(rows.length, rows.length);
    if (wifiLayersSuspendedRef.current) {
      for (const layer of wifiMassLabelLayersRef.current) layer.setVisible(false);
    }
  }, [getViewportClient]);

  const scheduleWifiRender = useCallback((rows = filteredWifiRowsRef.current, options?: WifiRenderOptions) => {
    // Invalidate now so a following camera event cannot swallow a pending status refresh.
    if (options?.force || options?.reset) getViewportClient().invalidate();
    if (renderTimerRef.current !== null) {
      window.clearTimeout(renderTimerRef.current);
    }
    const filterVersion = filterVersionRef.current;
    renderTimerRef.current = window.setTimeout(() => {
      renderTimerRef.current = null;
      if (filterVersion !== filterVersionRef.current) return;
      void renderWifiRows(rows, options).catch(error => console.error("更新可视点位失败", error));
    }, WIFI_RENDER_DEBOUNCE_MS);
  }, [renderWifiRows, getViewportClient]);

  const applyOperatorFilter = useCallback(async (
    allRows: WifiMarkerRow[],
    options?: {
      initial?: boolean;
      deferReady?: boolean;
      preview?: boolean;
      /** 该区县筛选后点位为 0 时展示的提示（用于区分数据权限与真实无数据） */
      emptyMessage?: { title: string; detail: string };
    },
  ) => {
    const version = ++filterVersionRef.current;
    const activeMap = mapRef.current;
    // Invalidate in-flight rendering before waiting for a newer filter result.
    wifiRenderVersionRef.current += 1;
    let result;
    try { result = await filterRowsByCurrentControls(allRows); }
    catch (error) {
      if (version !== filterVersionRef.current || activeMap !== mapRef.current) return;
      throw error;
    }
    if (version !== filterVersionRef.current || activeMap !== mapRef.current) return;
    const markerRows = result.filtered.map(index => allRows[index]);
    const scopedRows = result.scoped.map(index => allRows[index]);
    // Camera updates queued while filtering still carry the previous point set.
    if (renderTimerRef.current !== null) {
      window.clearTimeout(renderTimerRef.current);
      renderTimerRef.current = null;
    }
    setMapScopedWifiRows(scopedRows);
    setServiceCenterOptions(buildServiceCenterOptions(scopedRows));
    filteredWifiRowsRef.current = markerRows;
    resetWifiMarkerRenderState();

    if (options?.initial) {
      setInitialLoadStatus({
        ready: !options.deferReady,
        preview: options.preview,
        progress: options.deferReady ? 96 : 100,
        title: markerRows.length > 0 ? "地图已可用" : (options.emptyMessage?.title ?? "暂无可显示点位"),
        detail: markerRows.length > 0
          ? `已取得 ${markerRows.length.toLocaleString("zh-CN")} 个点位，正在后台铺设图层`
          : (options.emptyMessage?.detail ?? "完整数据中没有符合筛选条件的 WiFi 点位"),
      });
    }

    const renderPromise = renderWifiRows(markerRows);
    const renderStatusVersion = wifiRenderVersionRef.current;

    if (options?.initial) {
      void renderPromise
        .then(() => {
          if (wifiRenderVersionRef.current !== renderStatusVersion) return;
          const displayedRows = renderedWifiRowsRef.current.length;
          if (displayedRows === 0 && options.emptyMessage) {
            setInitialLoadStatus({
              ready: true,
              warning: true,
              progress: 100,
              title: options.emptyMessage.title,
              detail: options.emptyMessage.detail,
            });
            return;
          }
          setInitialLoadStatus({
            ready: !options.deferReady,
            preview: options.preview,
            progress: options.deferReady ? 96 : 100,
            title: options.deferReady ? "正在完成地图加载" : "加载完成",
            detail: `已加载 ${displayedRows.toLocaleString("zh-CN")} 个点位，当前视野点位已显示`,
          });
        })
        .catch((error) => {
          if (wifiRenderVersionRef.current !== renderStatusVersion) return;
          console.error("渲染 WiFi 点位失败", error);
          setInitialLoadStatus({
            ready: true,
            warning: true,
            progress: 100,
            title: "点位渲染失败",
            detail: error instanceof Error ? error.message : "未知错误",
          });
        });
      return;
    }

    await renderPromise;
  }, [filterRowsByCurrentControls, renderWifiRows, resetWifiMarkerRenderState]);

  useEffect(() => {
    if (!cachedWifiRowsRef.current || !mapRef.current) return;
    void applyOperatorFilter(cachedWifiRowsRef.current).catch(error => console.error("筛选点位失败", error));
  }, [
    selectedOperators,
    selectedCEndpointQualities,
    selectedWifiCoverageQualities,
    selectedConcentrationPeriods,
    connectedDeviceRange,
    selectedServiceCenters,
    applyOperatorFilter,
  ]);

  const cancelFullDatasetLoad = useCallback(() => {
    fullDatasetAbortRef.current?.abort();
    fullDatasetAbortRef.current = null;
  }, []);

  const persistWifiMarkerCache = useCallback(async (
    rows: WifiMarkerRow[],
    fallbackTotal = rows.length,
  ) => {
    let syncMeta = null;
    try {
      syncMeta = await fetchWifiMarkerSyncMeta();
    } catch (error) {
      console.warn("读取 WiFi 缓存校验信息失败，将使用本次数据生成缓存", error);
    }
    await saveWifiMarkerCache(
      rows,
      cacheKey,
      buildWifiMarkerCacheMetadata(syncMeta, fallbackTotal),
    );
  }, [cacheKey]);

  const loadFullWifiMarkerDataset = useCallback(async (options?: {
    forceRefresh?: boolean;
  }): Promise<boolean> => {
    const map = mapRef.current;
    if (!map || map.isDestroyed()) return false;
    cancelFullDatasetLoad();
    const controller = new AbortController();
    fullDatasetAbortRef.current = controller;
    const existingRowCount = cachedWifiRowsRef.current?.length ?? 0;
    const loadTitle = existingRowCount > 0
      ? "正在刷新完整点位缓存"
      : "首次进入，正在加载全部点位";

    setInitialLoadStatus({
      ready: false,
      preview: true,
      progress: 18,
      title: loadTitle,
      detail: "本次完成后将写入本地缓存，再次进入无需重复下载",
    });

    try {
      // 缓存恢复会比对 total/maxId/maxUpdatedAt，因此建立缓存时必须保存同一组
      // 数据库元信息。此前只保存 total，导致下一次进入时缓存必然被判为过期。
      const syncMetaPromise = fetchWifiMarkerSyncMeta().catch((error) => {
        console.warn("读取 WiFi 缓存校验信息失败，将使用本次数据生成缓存", error);
        return null;
      });
      const dataset = await fetchWifiMarkerDatasetFromDatabase(
        null,
        undefined,
        (progress) => {
          if (
            controller.signal.aborted ||
            mapRef.current !== map ||
            map.isDestroyed()
          ) return;
          setInitialLoadStatus({
            ready: false,
            preview: true,
            progress: 18 + Math.round(
              (progress.loadedPages / Math.max(1, progress.totalPages)) * 52,
            ),
            title: loadTitle,
            detail: `已读取 ${progress.loadedRows.toLocaleString("zh-CN")} / ${progress.totalRows.toLocaleString("zh-CN")} 条`,
          });
        },
        { forceRefresh: options?.forceRefresh, signal: controller.signal },
      );
      if (
        controller.signal.aborted ||
        mapRef.current !== map ||
        map.isDestroyed()
      ) return false;

      let loadedRows = dataset.rows;
      // 全量列表偶发被后端权限范围或旧缓存截断时，当前区县可能没有任何行。
      // 此时按地图的标准区县名补查一次，避免射洪等区县被静默显示为 0 个点位。
      if (mapCard && filterWifiByMapCard(loadedRows, mapCard).length === 0) {
        const fallbackScopes = [
          ...getWifiDatabaseScopeQueries(mapCard),
          ...getWifiDatabaseFallbackScopeQueries(mapCard),
        ];
        for (const scope of fallbackScopes) {
          try {
            const scopedDataset = await fetchWifiMarkerDatasetFromDatabase(null, scope, undefined, {
              forceRefresh: options?.forceRefresh,
              signal: controller.signal,
            });
            loadedRows = mergeWifiMarkerRows(loadedRows, scopedDataset.rows);
            if (filterWifiByMapCard(loadedRows, mapCard).length > 0) break;
          } catch (error) {
            if (controller.signal.aborted || isAbortError(error)) throw error;
            console.warn("补查当前区县 WiFi 点位失败", scope, error);
          }
        }
      }

      const syncMeta = await syncMetaPromise;
      updateCachedWifiRows(loadedRows);
      await Promise.all([
        applyOperatorFilter(loadedRows, {
          initial: true,
          preview: true,
          emptyMessage: buildScopeMismatchMessage(mapCard, loadedRows, dataset.total),
        }),
        saveWifiMarkerCache(
          loadedRows,
          cacheKey,
          buildWifiMarkerCacheMetadata(syncMeta, dataset.total),
        ),
      ]);
      if (
        controller.signal.aborted ||
        mapRef.current !== map ||
        map.isDestroyed()
      ) return false;

      setInitialLoadStatus({
        ready: true,
        progress: 100,
        title: "完整点位已缓存",
        detail: `完整缓存 ${dataset.rows.length.toLocaleString("zh-CN")} 个点位，当前区县显示 ${filteredWifiRowsRef.current.length.toLocaleString("zh-CN")} 个`,
      });
      return true;
    } catch (error) {
      if (
        controller.signal.aborted ||
        mapRef.current !== map ||
        map.isDestroyed() ||
        isAbortError(error)
      ) return false;

      console.error("加载完整 WiFi 点位失败", error);
      const detail = error instanceof Error ? error.message : "未知错误";
      if (existingRowCount > 0) {
        setInitialLoadStatus({
          ready: true,
          warning: true,
          progress: 100,
          title: "完整缓存刷新失败",
          detail: `${detail}；继续使用已有本地点位缓存`,
        });
        return false;
      }

      updateCachedWifiRows([]);
      resetWifiMarkerRenderState();
      await applyOperatorFilter([], { initial: true, deferReady: true });
      setInitialLoadStatus({
        ready: true,
        error: true,
        progress: 100,
        title: "完整点位加载失败",
        detail,
      });
      return false;
    } finally {
      if (fullDatasetAbortRef.current === controller) {
        fullDatasetAbortRef.current = null;
      }
    }
  }, [
    applyOperatorFilter,
    cacheKey,
    cancelFullDatasetLoad,
    mapCard,
    resetWifiMarkerRenderState,
    updateCachedWifiRows,
  ]);

  const handleImportComplete = useCallback(async (rows: Array<Record<string, unknown>>) => {
    // 导入是显式的数据变更，此时重新建立完整缓存，确保新增点位使用数据库 ID。
    const refreshed = await loadFullWifiMarkerDataset({ forceRefresh: true });
    if (refreshed) return;

    console.warn("导入成功，但完整数据库刷新失败，暂时合并本次导入数据");
    const normalizedRows = normalizeWifiMarkerRows(rows);
    const mergedRows = mergeWifiMarkerRows(cachedWifiRowsRef.current ?? [], normalizedRows);
    updateCachedWifiRows(mergedRows);
    await Promise.all([
      applyOperatorFilter(mergedRows),
      persistWifiMarkerCache(mergedRows),
    ]);
  }, [
    applyOperatorFilter,
    cacheKey,
    loadFullWifiMarkerDataset,
    persistWifiMarkerCache,
    updateCachedWifiRows,
  ]);

  const refreshWifiMarkerDataset = useCallback(
    () => loadFullWifiMarkerDataset({ forceRefresh: true }),
    [loadFullWifiMarkerDataset],
  );

  const syncWifiMarkerRowsFromDatabase = useCallback(async (rows: WifiMarkerRow[]) => {
    if (rows.length === 0) return;
    setPopupRow((currentRow) => {
      if (!currentRow) return currentRow;
      return findLatestWifiMarkerRow(currentRow, rows) ?? currentRow;
    });
    const mergedRows = mergeWifiMarkerRows(cachedWifiRowsRef.current ?? [], rows);
    updateCachedWifiRows(mergedRows);
    await Promise.all([
      applyOperatorFilter(mergedRows),
      persistWifiMarkerCache(mergedRows),
    ]);
  }, [applyOperatorFilter, persistWifiMarkerCache, updateCachedWifiRows]);

  const restoreFullWifiMarkerCache = useCallback(async (
    map: MapEngine.Map,
  ): Promise<boolean> => {
    const record = await loadWifiMarkerCacheRecord(cacheKey);
    if (mapRef.current !== map || map.isDestroyed() || !record) return false;

    // 清空重导会重置 wifi_data 自增 ID：缓存里的点位 ID 已失效，继续用它派单
    // 会把派单量挂到错误区县（曾出现「船山区没有派单却统计出 10 单」）。
    // 因此恢复缓存前必须与数据库同步元信息比对，不一致就丢弃缓存走全量加载。
    try {
      const syncMeta = await fetchWifiMarkerSyncMeta();
      if (!isWifiMarkerCacheCurrent(record, syncMeta)) {
        setInitialLoadStatus({
          ready: false,
          preview: true,
          progress: 20,
          title: "点位数据已更新",
          detail: "本地缓存与数据库不一致（可能发生过清空重导），正在重新加载",
        });
        return false;
      }
    } catch (error) {
      console.warn("读取 WiFi 缓存校验信息失败，继续使用本地缓存", error);
    }

    const cachedRows = record.rows;
    // 元信息一致时才直接恢复缓存，避免重复下载十几万条数据。
    updateCachedWifiRows(cachedRows);
    setInitialLoadStatus({
      ready: false,
      preview: true,
      progress: 8,
      title: "正在恢复本地点位",
      detail: `正在从本地缓存恢复 ${cachedRows.length.toLocaleString("zh-CN")} 个点位`,
    });
    await applyOperatorFilter(cachedRows, { initial: true, preview: true });
    if (mapRef.current !== map || map.isDestroyed()) return false;

    // 本地缓存是跨账号共享的：若缓存里有数据但完全不含当前区县点位
    // （例如上一个登录账号的数据权限不同），不能信任缓存，必须重新全量加载，
    // 否则会把“缓存不覆盖”误显示为“该区县没有点位”。
    if (cachedRows.length > 0 && filterWifiByMapCard(cachedRows, mapCard).length === 0) {
      setInitialLoadStatus({
        ready: false,
        preview: true,
        progress: 30,
        title: "本地缓存不覆盖该区县",
        detail: "缓存来自其他数据范围，正在重新加载当前区县点位",
      });
      return false;
    }

    setInitialLoadStatus({
      ready: true,
      preview: true,
      progress: 100,
      title: "完整点位缓存已恢复",
      detail: `已使用本地完整缓存，当前区县显示 ${filteredWifiRowsRef.current.length.toLocaleString("zh-CN")} 个点位，本次不访问数据库`,
    });
    return true;
  }, [applyOperatorFilter, cacheKey, updateCachedWifiRows]);

  const handleMapReady = useCallback((map: MapEngine.Map) => {
    resetServiceCenterSelection();
    mapRef.current = map;
    filteredWifiRowsRef.current = [];
    setMapScopedWifiRows([]);
    resetWifiMarkerRenderState();
    setInitialLoadStatus({
      ready: false,
      preview: true,
      progress: 6,
      title: "地图已就绪",
      detail: "正在后台检查本地点位缓存",
    });
    if (activeCacheKeyRef.current !== cacheKey) {
      activeCacheKeyRef.current = cacheKey;
      updateCachedWifiRows(null);
      filteredWifiRowsRef.current = [];
      resetWifiMarkerRenderState();
    }
    // Keep all loaded icons visible while moving. Only text is paused.
    const interactions = new Set<string>();
    const suspendWifiLayers = () => {
      if (wifiLayersSuspendedRef.current) return;
      wifiLayersSuspendedRef.current = true;
      for (const layer of wifiMassLabelLayersRef.current) layer.setVisible(false);
    };
    const restoreWifiLayers = () => {
      if (interactions.size > 0) return;
      wifiLayersSuspendedRef.current = false;
      scheduleWifiRender();
    };
    map.on("movestart", () => { interactions.add("move"); suspendWifiLayers(); });
    map.on("moveend", () => { interactions.delete("move"); restoreWifiLayers(); });
    map.on("zoomstart", () => { interactions.add("zoom"); suspendWifiLayers(); });
    map.on("zoomend", () => {
      interactions.delete("zoom");
      restoreWifiLayers();
    });
    // Long drags can cross the preloaded margin: throttle icon-only viewport queries.
    let lastMoveRender = 0;
    map.on("move", () => {
      if (performance.now() - lastMoveRender < 250) return;
      lastMoveRender = performance.now();
      scheduleWifiRender();
    });
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => scheduleWifiRender());
    resizeObserver?.observe(map.getContainer());
    viewportResizeObserverRef.current?.disconnect();
    viewportResizeObserverRef.current = resizeObserver;
    void (async () => {
      let restored = false;
      try {
        restored = await restoreFullWifiMarkerCache(map);
      } catch (error) {
        console.warn("恢复完整 WiFi 点位缓存失败，将执行首次全量加载", error);
      }
      if (mapRef.current !== map || map.isDestroyed()) return;
      if (!restored) {
        await loadFullWifiMarkerDataset({ forceRefresh: true });
      }
    })();
  }, [
    cacheKey,
    loadFullWifiMarkerDataset,
    resetServiceCenterSelection,
    resetWifiMarkerRenderState,
    restoreFullWifiMarkerCache,
    scheduleWifiRender,
    updateCachedWifiRows,
  ]);

  const resetMapSession = useCallback(() => {
    filterVersionRef.current += 1;
    viewportResizeObserverRef.current?.disconnect();
    viewportResizeObserverRef.current = null;
    viewportClientRef.current?.dispose();
    viewportClientRef.current = null;
    viewportLayersRef.current.destroy();
    labelSignatureRef.current = "";
    if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
    cancelFullDatasetLoad();
    clearWifiMassMarkerLayers(wifiMassLabelLayersRef.current);
    mapRef.current = null;
    filteredWifiRowsRef.current = [];
    updateCachedWifiRows(null);
    setServiceCenterOptions([]);
    resetServiceCenterSelection();
    resetWifiMarkerRenderState();
    wifiLayersSuspendedRef.current = false;
    wifiRenderVersionRef.current += 1;
  }, [cancelFullDatasetLoad, resetServiceCenterSelection, resetWifiMarkerRenderState, updateCachedWifiRows]);

  useEffect(() => () => {
    filterVersionRef.current += 1;
    wifiRenderVersionRef.current += 1;
    if (renderTimerRef.current !== null) window.clearTimeout(renderTimerRef.current);
    viewportResizeObserverRef.current?.disconnect();
    viewportClientRef.current?.dispose();
    viewportClientRef.current = null;
    viewportLayersRef.current.destroy();
    clearWifiMassMarkerLayers(wifiMassLabelLayersRef.current);
  }, []);

  return {
    mapRef,
    filteredWifiRowsRef,
    renderedWifiRowsRef,
    selectedOperators,
    setSelectedOperators,
    selectedCEndpointQualities,
    setSelectedCEndpointQualities,
    selectedWifiCoverageQualities,
    setSelectedWifiCoverageQualities,
    selectedConcentrationPeriods,
    setSelectedConcentrationPeriods,
    connectedDeviceRange,
    setConnectedDeviceRange,
    popupRow,
    popupPixel,
    popupLoading,
    popupLatLng,
    serviceCenterOptions,
    selectedServiceCenters,
    mapScopedWifiRows: activeCacheKeyRef.current === cacheKey ? mapScopedWifiRows : [],
    initialLoadStatus,
    closePopup,
    updatePopupPixel,
    handleImportComplete,
    refreshWifiMarkerDataset,
    syncWifiMarkerRowsFromDatabase,
    handleMapReady,
    handleServiceCenterFilterChange: setSelectedServiceCenters,
    getTaskPointCompletion,
    resetInitialLoadStatus,
    resetMapSession,
    scheduleWifiRender,
  };
}

function isAbortError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "name" in error &&
    error.name === "AbortError"
  );
}
