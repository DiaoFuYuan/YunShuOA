import type { LatLngPoint } from "../core/MapTypes";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import type { PointCoord, TaskCreateInput, TaskRecord, TaskProgressDetail } from "../../Api/TaskListApi";
import type { OperatorKey } from "../wifi/OperatorFilter";
import type { WifiMarkerQuality } from "../wifi/WifiMarkers";
import { pointInPolygon } from "./DrawingManager";

export type FilterConditions = {
  operators: OperatorKey[];
  qualities: WifiMarkerQuality[];
  /** 归属地图 ID 列表，如 ["map-chuanshan"]；未设置则所有地图可见 */
  districts?: string[];
};

export type DrawingTask = {
  id: string;
  /** 数据库 ID（持久化后回填），null 表示尚未保存 */
  dbId: number | null;
  name: string;
  polygon: LatLngPoint[];
  pointCount: number;
  pointIds: number[];
  pointCoords: PointCoord[];
  createdAt: string;
  finishedAt: string | null;
  status: string;
  dispatchedTo?: string;
  dispatchedPhone?: string;
  dispatchedServiceCenter?: string;
  createdByName?: string;
  createdByPhone?: string;
  colorIndex: number;
  filterConditions?: FilterConditions;
  taskProgressDetail?: TaskProgressDetail;
};

type CreateDrawingTaskInput = {
  id: string;
  name: string;
  polygon: LatLngPoint[];
  rows: WifiMarkerRow[];
  createdAt: string;
  colorIndex: number;
  getVisualPointKey?: (row: WifiMarkerRow) => string | undefined;
  filterConditions?: FilterConditions;
};

export function getRowsInTaskPolygon(rows: WifiMarkerRow[], polygon: LatLngPoint[]): WifiMarkerRow[] {
  if (polygon.length < 3 || rows.length === 0) return [];
  const matched = rows.filter((row) => pointInPolygon({ lat: row.latitude, lng: row.longitude }, polygon));
  console.log(
    `[TaskSelection] 多边形内点位: ${matched.length} / ${rows.length}`,
    `\n  首条匹配:`, matched[0] ? `id=${matched[0].id} (${matched[0].latitude}, ${matched[0].longitude})` : '无'
  );
  return matched;
}

/**
 * 检测点位冲突：检查当前多边形内的点位是否已被其他任务选中
 * @param polygon 当前绘制的多边形
 * @param currentRows 当前筛选后的点位列表
 * @param existingTasks 已存在的任务列表
 * @returns 冲突信息，包括冲突的任务和点位
 */
export function detectPointConflicts(
  polygon: LatLngPoint[],
  currentRows: WifiMarkerRow[],
  existingTasks: DrawingTask[],
): { hasConflicts: boolean; conflictingTasks: Array<{ taskName: string; taskId: string; pointCount: number }> } {
  if (polygon.length < 3 || currentRows.length === 0 || existingTasks.length === 0) {
    return { hasConflicts: false, conflictingTasks: [] };
  }

  // 获取当前多边形内的点位
  const matchedRows = getRowsInTaskPolygon(currentRows, polygon);
  if (matchedRows.length === 0) {
    return { hasConflicts: false, conflictingTasks: [] };
  }

  // 创建当前点位的ID集合和坐标集合
  const currentPointIds = new Set(
    matchedRows
      .map((row) => row.id)
      .filter((id): id is number => id !== undefined),
  );
  const currentPointCoords = new Set(
    matchedRows.map((row) => getCoordinateKey(row.latitude, row.longitude)),
  );

  // 检查与现有任务的冲突
  const conflictingTasks: Array<{ taskName: string; taskId: string; pointCount: number }> = [];

  for (const task of existingTasks) {
    // 检查任务的点位是否与当前点位有交集
    const conflictingPointIds = task.pointIds.filter((id) => currentPointIds.has(id));
    const conflictingPointCoords = task.pointCoords.filter((point) =>
      currentPointCoords.has(getCoordinateKey(point.lat, point.lng)),
    );

    const conflictCount = Math.max(conflictingPointIds.length, conflictingPointCoords.length);
    if (conflictCount > 0) {
      conflictingTasks.push({
        taskName: task.name,
        taskId: task.id,
        pointCount: conflictCount,
      });
    }
  }

  return {
    hasConflicts: conflictingTasks.length > 0,
    conflictingTasks,
  };
}

export function filterDrawingTasksByWifiRows(
  tasks: DrawingTask[],
  rows: WifiMarkerRow[],
): DrawingTask[] {
  if (rows.length === 0) return [];

  const rowIds = new Set(
    rows
      .map((row) => row.id)
      .filter((id): id is number => id !== undefined),
  );
  const rowCoordinates = new Set(
    rows.map((row) => getCoordinateKey(row.latitude, row.longitude)),
  );

  return tasks.filter((task) => (
    task.pointIds.some((id) => rowIds.has(id)) ||
    task.pointCoords.some((point) => (
      rowCoordinates.has(getCoordinateKey(point.lat, point.lng))
    ))
  ));
}

export function createDrawingTaskFromRows(input: CreateDrawingTaskInput): DrawingTask {
  const taskRows = getRowsInTaskPolygon(input.rows, input.polygon);
  const pointIds = taskRows
    .map((row) => row.id)
    .filter((id): id is number => id !== undefined);
  const pointCoords = getUniquePointCoords(taskRows, input.getVisualPointKey);

  return {
    id: input.id,
    dbId: null,
    name: input.name,
    polygon: input.polygon,
    pointCount: pointCoords.length,
    pointIds,
    pointCoords,
    createdAt: input.createdAt,
    finishedAt: null,
    status: "待处理",
    colorIndex: input.colorIndex,
    filterConditions: input.filterConditions,
  };
}

/** 将 DrawingTask 转为创建 API 的请求体 */
export function drawingTaskToCreateInput(task: DrawingTask): TaskCreateInput {
  return {
    task_name: task.name,
    point_count: task.pointCount,
    polygon_coords: task.polygon,
    point_coords: task.pointCoords,
    filter_conditions: task.filterConditions ? JSON.stringify(task.filterConditions) : undefined,
  };
}

/** 将 API 返回的 TaskRecord 转回 DrawingTask（页面加载恢复用） */
export function taskRecordToDrawingTask(record: TaskRecord, colorIndex: number): DrawingTask {
  return {
    id: `task-${record.id}`,
    dbId: record.id,
    name: record.task_name,
    polygon: record.polygon_coords,
    pointCount: record.point_count,
    pointIds: record.point_coords.map((p) => p.id),
    pointCoords: record.point_coords,
    createdAt: record.created_at,
    finishedAt: record.finished_at,
    status: record.status,
    dispatchedTo: record.assigned_user_name ?? undefined,
    dispatchedPhone: record.assigned_user_phone ?? undefined,
    dispatchedServiceCenter: record.service_center ?? undefined,
    createdByName: record.created_by_name ?? undefined,
    createdByPhone: record.created_by_phone ?? undefined,
    colorIndex,
    filterConditions: record.filter_conditions ? JSON.parse(record.filter_conditions) : undefined,
    taskProgressDetail: record.task_progress_detail ? JSON.parse(record.task_progress_detail) : undefined,
  };
}

export function mergeTaskRecordIntoDrawingTask(task: DrawingTask, record: TaskRecord): DrawingTask {
  return {
    ...task,
    dbId: record.id,
    name: record.task_name,
    polygon: record.polygon_coords,
    pointCount: record.point_count,
    pointIds: record.point_coords.map((p) => p.id),
    pointCoords: record.point_coords,
    createdAt: record.created_at,
    finishedAt: record.finished_at,
    status: record.status,
    dispatchedTo: record.assigned_user_name ?? undefined,
    dispatchedPhone: record.assigned_user_phone ?? undefined,
    dispatchedServiceCenter: record.service_center ?? undefined,
    createdByName: record.created_by_name ?? undefined,
    createdByPhone: record.created_by_phone ?? undefined,
    filterConditions: record.filter_conditions ? JSON.parse(record.filter_conditions) : task.filterConditions,
    taskProgressDetail: record.task_progress_detail ? JSON.parse(record.task_progress_detail) : task.taskProgressDetail,
  };
}

/** 派发用户信息 */
export type DispatchUserInfo = {
  userName: string;
  phone: string;
  serviceCenter: string;
};

function getUniquePointCoords(
  rows: WifiMarkerRow[],
  getVisualPointKey?: (row: WifiMarkerRow) => string | undefined,
): PointCoord[] {
  const coords: PointCoord[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (row.id === undefined) continue;
    const key = getVisualPointKey?.(row) ?? getCoordinateKey(row.latitude, row.longitude);
    if (seen.has(key)) continue;
    seen.add(key);
    coords.push({
      id: row.id,
      lat: row.latitude,
      lng: row.longitude,
    });
  }

  return coords;
}

function getCoordinateKey(lat: number, lng: number): string {
  return `${lat.toFixed(7)}:${lng.toFixed(7)}`;
}
