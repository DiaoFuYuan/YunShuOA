import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DeleteConfirmModal } from "../../common/DeleteConfirmModal";
import { fetchTaskWifiData } from "../Api/TaskListApi";
import { batchUpdateWifiTaskStatus } from "../Api/WifiDataApi";
import { useDrawingTasks } from "./dispatch/UseDrawingTasks";
import { shouldSyncTaskWifiStatus } from "./dispatch/TaskStatus";
import { getDistrictMapCard } from "./core/DistrictMapConfig";
import type { LatLngPoint } from "./core/MapTypes";
import {
  type DispatchUserInfo,
  type DrawingTask,
  type FilterConditions,
} from "./dispatch/TaskSelection";
import { isInTransitTask, isCompletedTask } from "./dispatch/TaskStatus";
import { BatchImportModal } from "./import/BatchImportModal";
import {
  MapCatalog,
  type MapCard,
  type MapTab,
} from "./MapCatalog";
import { isMapWorkbenchActive } from "./MapWorkspaceLifecycle";
import { applyLatestWifiRowsToMarkerGroups, applyTaskMarkerStatus } from "./MapTaskMarkerStatus";
import { useWifiMarkers } from "./wifi/UseWifiMarkers";
import { MapWorkbench } from "./workbench/MapWorkbench";
import { MapDataReport } from "./report/MapDataReport";
import { getTasksForCurrentMap } from "./report/MapDataReportModel";
import {
  canUserDeleteTask,
  fetchCurrentUserProfile,
  getUserDistrict,
  type CurrentUserProfile,
} from "./dispatch/CurrentUser";

const TASK_STATUS_SYNC_INTERVAL_MS = 30000;

type TaskDeleteRequest = {
  taskId: string;
  taskName: string;
  mode: "pending" | "status";
};

type MapManagementProps = {
  keyword: string;
  initialMapId?: string | null;
  mobileMode?: boolean;
  breadcrumb?: string | null;
  onBreadcrumbChange?: (name: string | null) => void;
  onRefreshReady?: (refresh: (() => Promise<void>) | null) => void;
  onWorkspaceViewChange?: (view: WorkspaceView) => void;
  workspaceView?: WorkspaceView;
};

type WorkspaceView = "map" | "report";

export function MapManagement({
  keyword,
  initialMapId = null,
  mobileMode = false,
  breadcrumb,
  onBreadcrumbChange,
  onRefreshReady,
  onWorkspaceViewChange,
  workspaceView = "map",
}: MapManagementProps) {
  const [activeTab, setActiveTab] = useState<MapTab>("joined");
  const [openedMapId, setOpenedMapId] = useState<string | null>(initialMapId);
  const [reportRefreshVersion, setReportRefreshVersion] = useState(0);
  const [batchImportOpen, setBatchImportOpen] = useState(false);
  const [userDistrict, setUserDistrict] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<CurrentUserProfile | null>(null);
  const [taskDeleteRequest, setTaskDeleteRequest] = useState<TaskDeleteRequest | null>(null);
  const [taskDeleteBusy, setTaskDeleteBusy] = useState(false);
  const [taskDeleteError, setTaskDeleteError] = useState<string | null>(null);
  const openedMapCard = openedMapId ? getDistrictMapCard(openedMapId) ?? null : null;

  // ── 删除权限：超级管理员（admin）/系统管理员可删全部，其余用户只能删除自己创建的任务 ──
  const canDeleteTask = useCallback(
    (task: DrawingTask) => canUserDeleteTask(userProfile, task),
    [userProfile],
  );

  // ── 获取当前用户区县权限 ──
  useEffect(() => {
    let cancelled = false;
    fetchCurrentUserProfile()
      .then((profile) => {
        if (cancelled) return;
        setUserProfile(profile);
        setUserDistrict(getUserDistrict(profile));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const {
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
    mapScopedWifiRows,
    initialLoadStatus,
    closePopup,
    updatePopupPixel,
    handleImportComplete,
    refreshWifiMarkerDataset,
    handleMapReady,
    handleServiceCenterFilterChange,
    getTaskPointCompletion,
    resetInitialLoadStatus,
    resetMapSession,
    syncWifiMarkerRowsFromDatabase,
    scheduleWifiRender,
  } = useWifiMarkers({ mapCard: openedMapCard });

  const {
    drawingTasks,
    handleTaskConfirmed,
    handleTaskConfirmedForce,
    handleDispatchTask,
    handleDeleteTask,
    refreshDrawingTasks,
  } = useDrawingTasks(filteredWifiRowsRef, renderedWifiRowsRef, mapRef);

  // 任务状态列表：直接从 drawingTasks 筛选已派发/已完成的任务，不依赖 WiFi 缓存
  // 同时按当前地图区县过滤：任务只在自己所属区县的地图中显示
  const taskStatusTasks = useMemo(
    () => drawingTasks.filter((t) => {
      if (t.dbId == null) return false;
      if (!isInTransitTask(t) && !isCompletedTask(t)) return false;
      if (openedMapCard) {
        const districts = t.filterConditions?.districts;
        if (districts && districts.length > 0 && !districts.includes(openedMapCard.id)) {
          return false;
        }
      }
      return true;
    }),
    [drawingTasks, openedMapCard],
  );

  const currentMapTasks = useMemo(
    () => openedMapCard
      ? getTasksForCurrentMap(drawingTasks, mapScopedWifiRows, openedMapCard.id)
      : [],
    [drawingTasks, mapScopedWifiRows, openedMapCard],
  );
  const workbenchVisible = isMapWorkbenchActive(openedMapId, mobileMode, breadcrumb);

  const drawingTasksRef = useRef(drawingTasks);

  // 切换区县、返回目录或离开页面时终止旧地图的全部异步数据流
  // （全量点位加载、缓存恢复、定时任务状态同步）。目录页不保留隐藏的
  // AMap/Canvas/GPU 图层，避免低性能浏览器在尚未进入地图时就开始渲染。
  useEffect(() => {
    if (!workbenchVisible) return;
    return () => resetMapSession();
  }, [openedMapId, resetMapSession, workbenchVisible]);

  useEffect(() => {
    if (!workbenchVisible || !openedMapId) return;

    let cancelled = false;
    let running = false;

    async function syncTasksWifiStatus(tasks: DrawingTask[]) {
      try {
        const taskRows = await Promise.all(
          tasks.map((task) => fetchTaskWifiData(task.dbId as number, task.pointIds)),
        );
        if (cancelled) return;

        const rows = taskRows.flat();
        if (cancelled) return;
        if (rows.length > 0) {
          applyLatestWifiRowsToMarkerGroups(rows, [
            filteredWifiRowsRef.current,
            renderedWifiRowsRef.current,
          ]);
          await syncWifiMarkerRowsFromDatabase(rows);
        }
        if (!cancelled) {
          await refreshDrawingTasks();
        }
      } catch (error) {
        console.error("同步任务点位状态失败:", error);
      }
    }

    async function syncTaskPointWifiStatus() {
      if (running) return;
      const syncTasks = drawingTasksRef.current.filter(shouldSyncTaskWifiStatus);
      if (syncTasks.length === 0) return;

      running = true;
      try {
        await syncTasksWifiStatus(syncTasks);
      } finally {
        running = false;
      }
    }

    void syncTaskPointWifiStatus();
    const timer = window.setInterval(syncTaskPointWifiStatus, TASK_STATUS_SYNC_INTERVAL_MS);
    const syncWhenVisible = () => {
      if (document.visibilityState === "visible") void syncTaskPointWifiStatus();
    };
    window.addEventListener("focus", syncWhenVisible);
    document.addEventListener("visibilitychange", syncWhenVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", syncWhenVisible);
      document.removeEventListener("visibilitychange", syncWhenVisible);
    };
  }, [openedMapId, refreshDrawingTasks, syncWifiMarkerRowsFromDatabase, workbenchVisible]);

  async function handleTaskDetailOpen(taskId: string) {
    const task = drawingTasksRef.current.find((currentTask) => currentTask.id === taskId);
    if (!task?.dbId) return;

    try {
      const rows = await fetchTaskWifiData(task.dbId, task.pointIds);
      if (rows.length > 0) {
        applyLatestWifiRowsToMarkerGroups(rows, [
          filteredWifiRowsRef.current,
          renderedWifiRowsRef.current,
        ]);
        await syncWifiMarkerRowsFromDatabase(rows);
      }
      await refreshDrawingTasks();
    } catch (error) {
      console.error("同步任务点位状态失败:", error);
    }
  }

  const handleReportRefresh = useCallback(async () => {
    const [, wifiRefreshed] = await Promise.all([
      refreshDrawingTasks(),
      refreshWifiMarkerDataset(),
    ]);
    if (!wifiRefreshed) {
      throw new Error("当前地图点位重新拉取失败，请确认网络后重试。");
    }
    setReportRefreshVersion((version) => version + 1);
  }, [refreshDrawingTasks, refreshWifiMarkerDataset]);

  useEffect(() => {
    onRefreshReady?.(handleReportRefresh);
    return () => onRefreshReady?.(null);
  }, [handleReportRefresh, onRefreshReady]);

  function handleTaskConfirmedWithFilters(polygon: LatLngPoint[]) {
    const filterConditions: FilterConditions = {
      operators: Array.from(selectedOperators),
      // 点位已限定运营商，再按 C端、覆盖、时段和连接数的 OR 条件过滤；任务记录
      // 继续保存兼容旧任务数据的三档总质量，避免旧任务区域被误隐藏。
      qualities: ["normal", "single-poor", "double-poor"],
      districts: openedMapCard ? [openedMapCard.id] : undefined,
    };
    const result = handleTaskConfirmed(polygon, filterConditions);
    if (!result.success && result.conflicts) {
      // 显示冲突提示
      const conflictMessage = result.conflicts
        .map((c) => `${c.taskName} (${c.pointCount}个点位)`)
        .join("\n");
      const userConfirmed = confirm(
        `检测到以下任务区已包含部分点位：\n\n${conflictMessage}\n\n是否继续创建新任务区？\n（已选中的点位将不会被重复分配）`,
      );
      if (userConfirmed) {
        // 用户确认后，强制创建任务（跳过冲突检测）
        handleTaskConfirmedForce(polygon, filterConditions);
      }
    }
  }

  function handleDispatchWithMarkerUpdate(taskId: string, userInfo: DispatchUserInfo) {
    const task = drawingTasks.find((t) => t.id === taskId);
    if (task) {
      applyTaskMarkerStatus(task, "任务进行中", [
        filteredWifiRowsRef.current,
        renderedWifiRowsRef.current,
      ]);
      // 2. 持久化到数据库（wifi_data.task_status），使用任务的完整点位列表
      if (task.pointIds.length > 0) {
        batchUpdateWifiTaskStatus(task.pointIds, "任务进行中").catch((err) => {
          console.error("批量更新点位任务状态失败:", err);
        });
      }
    }
    handleDispatchTask(taskId, userInfo);
    scheduleWifiRender(filteredWifiRowsRef.current, { force: true, reset: true });
  }

  function handleDeleteStatusTask(taskId: string) {
    const task = drawingTasks.find((currentTask) => currentTask.id === taskId);
    if (!task) return;

    // 有已完结点位时保留任务记录，避免删除历史任务。
    const progress = getTaskPointCompletion(task);
    if (progress.completed > 0) {
      alert("该任务已有已完成点位，无法删除。");
      return;
    }
    setTaskDeleteError(null);
    setTaskDeleteRequest({ taskId, taskName: task.name, mode: "status" });
  }

  function handleDeletePendingTask(taskId: string) {
    const task = drawingTasks.find((currentTask) => currentTask.id === taskId);
    if (!task) return;
    setTaskDeleteError(null);
    setTaskDeleteRequest({ taskId, taskName: task.name, mode: "pending" });
  }

  function closeTaskDeleteModal() {
    if (taskDeleteBusy) return;
    setTaskDeleteRequest(null);
    setTaskDeleteError(null);
  }

  async function confirmTaskDeletion() {
    const request = taskDeleteRequest;
    if (!request || taskDeleteBusy) return;
    const task = drawingTasks.find((currentTask) => currentTask.id === request.taskId);
    if (!task) {
      setTaskDeleteError("任务不存在或已被删除，请刷新后重试。");
      return;
    }

    setTaskDeleteBusy(true);
    setTaskDeleteError(null);

    if (request.mode === "pending") {
      try {
        await handleDeleteTask(request.taskId);
        setTaskDeleteRequest(null);
      } catch (error) {
        console.error("删除任务失败:", error);
        setTaskDeleteError(error instanceof Error ? error.message : "删除任务失败");
      } finally {
        setTaskDeleteBusy(false);
      }
      return;
    }

    let pointStatusReset = false;
    try {
      // 先恢复关联点位，删除任务失败时再尽力回滚，避免遗留无任务归属的在途点位。
      if (task.pointIds.length > 0) {
        await batchUpdateWifiTaskStatus(task.pointIds, "待处理");
        pointStatusReset = true;
      }
      await handleDeleteTask(request.taskId);
      applyTaskMarkerStatus(task, "待处理", [
        filteredWifiRowsRef.current,
        renderedWifiRowsRef.current,
      ]);
      scheduleWifiRender(filteredWifiRowsRef.current, { force: true, reset: true });
      setTaskDeleteRequest(null);
    } catch (error) {
      console.error("删除任务失败:", error);
      if (pointStatusReset && task.pointIds.length > 0) {
        try {
          await batchUpdateWifiTaskStatus(task.pointIds, "任务进行中");
        } catch (rollbackError) {
          console.error("删除任务失败后回滚点位状态失败:", rollbackError);
        }
      }
      await refreshDrawingTasks().catch(() => undefined);
      setTaskDeleteError(error instanceof Error ? error.message : "删除任务失败");
    } finally {
      setTaskDeleteBusy(false);
    }
  }

  function handleOpenMap(card: MapCard) {
    // 目录页不再预热地图；只有用户明确点击后才创建 SDK、缓存和 GPU 图层。
    if (openedMapId !== card.id || mapRef.current === null) {
      resetInitialLoadStatus();
    }
    setOpenedMapId(card.id);
    onWorkspaceViewChange?.("map");
    onBreadcrumbChange?.(card.title);
  }

  const mapWorkbenchVisible = workbenchVisible && (mobileMode || workspaceView === "map");

  return (
    <>
      {workbenchVisible && openedMapId && (
        <div
          aria-hidden={!mapWorkbenchVisible}
          className={mapWorkbenchVisible
            ? "map-management__preserved-workbench"
            : "map-management__preserved-workbench map-management__preserved-workbench--hidden"}
        >
          <MapWorkbench
            key={openedMapId}
            mapCard={openedMapCard ?? getDistrictMapCard("map-pengxi")!}
            mobileMode={mobileMode}
            keyword={keyword}
            onMapReady={handleMapReady}
            onOpenBatchImport={() => setBatchImportOpen(true)}
            mapRef={mapRef}
            selectedOperators={selectedOperators}
            onOperatorFilterChange={setSelectedOperators}
            selectedCEndpointQualities={selectedCEndpointQualities}
            onCEndpointQualityFilterChange={setSelectedCEndpointQualities}
            selectedWifiCoverageQualities={selectedWifiCoverageQualities}
            onWifiCoverageQualityFilterChange={setSelectedWifiCoverageQualities}
            selectedConcentrationPeriods={selectedConcentrationPeriods}
            onConcentrationPeriodFilterChange={setSelectedConcentrationPeriods}
            connectedDeviceRange={connectedDeviceRange}
            onConnectedDeviceRangeFilterChange={setConnectedDeviceRange}
            serviceCenterOptions={serviceCenterOptions}
            selectedServiceCenters={selectedServiceCenters}
            popupRow={popupRow}
            popupPixel={popupPixel}
            popupLoading={popupLoading}
            onClosePopup={closePopup}
            popupLatLng={popupLatLng}
            onUpdatePopupPixel={updatePopupPixel}
            drawingTasks={drawingTasks}
            taskStatusTasks={taskStatusTasks}
            onTaskConfirmed={handleTaskConfirmedWithFilters}
            onDispatchTask={handleDispatchWithMarkerUpdate}
            onDeleteTask={handleDeletePendingTask}
            onDeleteStatusTask={handleDeleteStatusTask}
            canDeleteTask={canDeleteTask}
            onTaskDetailOpen={handleTaskDetailOpen}
            getTaskPointProgress={getTaskPointCompletion}
            initialLoadStatus={initialLoadStatus}
            onServiceCenterFilterChange={handleServiceCenterFilterChange}
            wifiRows={mapScopedWifiRows}
          />
        </div>
      )}
      {workbenchVisible && !mobileMode && workspaceView === "report" && openedMapCard && (
        <MapDataReport
          mapCard={openedMapCard}
          onRefresh={handleReportRefresh}
          refreshVersion={reportRefreshVersion}
          tasks={currentMapTasks}
          wifiRows={mapScopedWifiRows}
        />
      )}
      {!workbenchVisible && (
        <MapCatalog
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onOpenMap={handleOpenMap}
          userDistrict={userDistrict}
        />
      )}
      {!mobileMode && (
        <BatchImportModal
          open={batchImportOpen}
          onClose={() => setBatchImportOpen(false)}
          onImportComplete={handleImportComplete}
        />
      )}
      <DeleteConfirmModal
        open={taskDeleteRequest !== null}
        itemName={taskDeleteRequest?.taskName ?? "该任务"}
        description={taskDeleteRequest?.mode === "status"
          ? "删除后任务记录不可恢复，请确认是否删除！"
          : "删除后任务记录不可恢复。"}
        busy={taskDeleteBusy}
        error={taskDeleteError}
        onCancel={closeTaskDeleteModal}
        onConfirm={confirmTaskDeletion}
      />
    </>
  );
}
