import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { LatLngPoint } from "../core/MapTypes";
import { createTask, deleteTask, fetchTaskList, syncAllTaskCompletion, updateTaskDispatch } from "../../Api/Api";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import {
  createDrawingTaskFromRows,
  detectPointConflicts,
  drawingTaskToCreateInput,
  mergeTaskRecordIntoDrawingTask,
  taskRecordToDrawingTask,
  type DispatchUserInfo,
  type DrawingTask,
  type FilterConditions,
} from "./TaskSelection";
import { fetchCurrentUserProfile } from "./CurrentUser";

export function useDrawingTasks(
  filteredWifiRowsRef: MutableRefObject<WifiMarkerRow[]>,
  renderedWifiRowsRef: MutableRefObject<WifiMarkerRow[]>,
  mapRef: MutableRefObject<MapEngine.Map | null>,
) {
  const [drawingTasks, setDrawingTasks] = useState<DrawingTask[]>([]);
  const drawingTasksRef = useRef<DrawingTask[]>([]);
  const nextTaskIndexRef = useRef(1);

  useEffect(() => {
    drawingTasksRef.current = drawingTasks;
  }, [drawingTasks]);

  useEffect(() => {
    let cancelled = false;

    async function loadTasks() {
      // 先同步所有任务的完成状态（根据点位完成情况）
      try {
        await syncAllTaskCompletion();
      } catch (error) {
        console.error("同步任务完成状态失败:", error);
      }

      if (cancelled) return;

      fetchTaskList()
        .then((records) => {
          if (cancelled) return;
          const tasks = records.map((record, index) =>
            taskRecordToDrawingTask(record, index % 6),
          );
          if (tasks.length > 0) {
            setDrawingTasks(tasks);
            nextTaskIndexRef.current = tasks.length + 1;
          }
        })
        .catch((error) => {
          console.error("加载任务列表失败:", error);
        });
    }

    loadTasks();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleTaskConfirmed = useCallback((polygon: LatLngPoint[], filterConditions?: FilterConditions): { success: boolean; conflicts?: Array<{ taskName: string; taskId: string; pointCount: number }> } => {
    const filteredRows = filteredWifiRowsRef.current;
    const existingTasks = drawingTasksRef.current;

    // 检测点位冲突
    const conflicts = detectPointConflicts(polygon, filteredRows, existingTasks);
    if (conflicts.hasConflicts) {
      return { success: false, conflicts: conflicts.conflictingTasks };
    }

    const index = nextTaskIndexRef.current;
    nextTaskIndexRef.current += 1;

    const task = createDrawingTaskFromRows({
      id: `task-${Date.now()}-${index}`,
      name: buildTaskName(),
      polygon,
      rows: filteredRows,
      createdAt: new Date().toLocaleString("zh-CN"),
      colorIndex: (index - 1) % 6,
      getVisualPointKey: (row) => getVisualMarkerKey(row, mapRef.current),
      filterConditions,
    });

    // 仅保存到本地状态，不写入数据库；派发时才一并创建
    setDrawingTasks((prev) => [...prev, task]);

    return { success: true };
  }, [filteredWifiRowsRef, mapRef]);

  // 强制创建任务（跳过冲突检测）
  const handleTaskConfirmedForce = useCallback((polygon: LatLngPoint[], filterConditions?: FilterConditions) => {
    const index = nextTaskIndexRef.current;
    nextTaskIndexRef.current += 1;
    const filteredRows = filteredWifiRowsRef.current;

    const task = createDrawingTaskFromRows({
      id: `task-${Date.now()}-${index}`,
      name: buildTaskName(),
      polygon,
      rows: filteredRows,
      createdAt: new Date().toLocaleString("zh-CN"),
      colorIndex: (index - 1) % 6,
      getVisualPointKey: (row) => getVisualMarkerKey(row, mapRef.current),
      filterConditions,
    });

    // 仅保存到本地状态，不写入数据库；派发时才一并创建
    setDrawingTasks((prev) => [...prev, task]);
  }, [filteredWifiRowsRef, mapRef]);

  const handleDispatchTask = useCallback((taskId: string, userInfo: DispatchUserInfo) => {
    // 乐观更新：先更新本地状态
    setDrawingTasks((prev) =>
      prev.map((task) =>
        task.id === taskId
          ? {
              ...task,
              dispatchedTo: userInfo.userName,
              dispatchedPhone: userInfo.phone,
              dispatchedServiceCenter: userInfo.serviceCenter,
              status: "任务进行中",
            }
          : task,
      ),
    );

    const task = drawingTasksRef.current.find((currentTask) => currentTask.id === taskId);
    if (!task) return;

    // 如果任务尚未保存到数据库，先创建（创建人按当前登录用户提交）
    const ensureSaved = task.dbId != null
      ? Promise.resolve(task.dbId)
      : fetchCurrentUserProfile()
          .then((profile) =>
            createTask({
              ...drawingTaskToCreateInput(task),
              created_by_name:
                profile?.realName || profile?.nickName || profile?.userName || undefined,
              created_by_phone: profile?.phone || undefined,
            }),
          )
          .then((record) => {
            console.log("[派发] 任务已创建, dbId:", record.id);
            return record.id;
          });

    ensureSaved
      .then((dbId) => {
        if (!dbId) throw new Error("任务创建失败：未获取到数据库 ID");
        // 回填 dbId
        setDrawingTasks((prev) =>
          prev.map((currentTask) =>
            currentTask.id === taskId ? { ...currentTask, dbId } : currentTask,
          ),
        );
        return updateTaskDispatch(dbId, {
          assigned_user_name: userInfo.userName,
          assigned_user_phone: userInfo.phone,
          service_center: userInfo.serviceCenter,
          status: "任务进行中",
        });
      })
      .then((record) => {
        if (!record) return;
        console.log("[派发] 派发信息已更新:", record.task_name, record.status);
        setDrawingTasks((prev) =>
          prev.map((currentTask) =>
            currentTask.id === taskId
              ? mergeTaskRecordIntoDrawingTask(currentTask, record)
              : currentTask,
          ),
        );
      })
      .catch((error) => {
        console.error("[派发] 派发失败，回退本地状态:", error);
        // 派发失败：回退本地状态
        setDrawingTasks((prev) =>
          prev.map((currentTask) =>
            currentTask.id === taskId
              ? {
                  ...currentTask,
                  dispatchedTo: undefined,
                  dispatchedPhone: undefined,
                  dispatchedServiceCenter: undefined,
                  status: "待处理",
                }
              : currentTask,
          ),
        );
      });
  }, []);

  const handleDeleteTask = useCallback(async (taskId: string) => {
    const task = drawingTasksRef.current.find((currentTask) => currentTask.id === taskId);
    if (task?.dbId) {
      await deleteTask(task.dbId);
    }
    // 后端确认删除成功后再移除本地任务，避免数据库删除失败时出现假删除。
    setDrawingTasks((prev) => prev.filter((currentTask) => currentTask.id !== taskId));
  }, []);

  const refreshDrawingTasks = useCallback(async () => {
    const records = await fetchTaskList();
    setDrawingTasks((prev) => {
      const colorByDbId = new Map(
        prev
          .filter((task) => task.dbId !== null)
          .map((task) => [task.dbId as number, task.colorIndex]),
      );
      return records.map((record, index) =>
        taskRecordToDrawingTask(record, colorByDbId.get(record.id) ?? index % 6),
      );
    });
  }, []);

  return {
    drawingTasks,
    handleTaskConfirmed,
    handleTaskConfirmedForce,
    handleDispatchTask,
    handleDeleteTask,
    refreshDrawingTasks,
  };
}

export function getVisualMarkerKey(row: WifiMarkerRow, map: MapEngine.Map | null): string | undefined {
  if (!map) return undefined;
  const point = map.projectToContainer(new MapEngine.LatLng(row.latitude, row.longitude));
  if (!point) return undefined;
  const markerBucketSizePx = 32;
  return `${Math.round(point.x / markerBucketSizePx)}:${Math.round(point.y / markerBucketSizePx)}`;
}

export function buildTaskName(): string {
  const now = new Date();
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const seconds = String(now.getSeconds()).padStart(2, "0");
  const digit = Math.floor(Math.random() * 10);
  return `RE${hours}${minutes}${seconds}${digit}`;
}
