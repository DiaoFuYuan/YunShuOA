import type { DrawingTask } from "./TaskSelection";
import {
  normalizeWifiTaskStatus,
  type WifiMarkerRow,
} from "../wifi/WifiMarkers";

export type TaskPointProgress = {
  completed: number;
  total: number;
  percent: number;
};

export function normalizeDrawingTaskStatus(status?: string): string {
  return normalizeWifiTaskStatus(status);
}

export function isPendingDispatchTask(task: DrawingTask): boolean {
  return !task.dispatchedTo && normalizeDrawingTaskStatus(task.status) === "待处理";
}

export function isInTransitTask(task: DrawingTask): boolean {
  return !!task.dispatchedTo && normalizeDrawingTaskStatus(task.status) !== "已完结";
}

export function isCompletedTask(task: DrawingTask): boolean {
  return normalizeDrawingTaskStatus(task.status) === "已完结";
}

/**
 * 点位状态由 sc_wifi_tasklist.point_coords 中的 WiFi 数据 ID 决定，与任务表
 * 自身是否“在途/已完结”无关。所有已持久化任务都需要参与点位状态同步。
 */
export function shouldSyncTaskWifiStatus(task: DrawingTask): boolean {
  return task.dbId !== null;
}

export function getTaskDisplayStatus(task: DrawingTask): string {
  const status = normalizeDrawingTaskStatus(task.status);
  if (status === "已完结") return "已完结";
  if (status === "已蓄水") return "已蓄水";
  if (status === "危险状态") return "危险状态";
  if (task.dispatchedTo) return "在途";
  return "待处理";
}

export function getTaskPointProgress(
  task: DrawingTask,
  wifiRows?: WifiMarkerRow[] | null,
): TaskPointProgress {
  const total = Math.max(task.pointCount, task.pointCoords.length);
  if (total <= 0) return { completed: 0, total: 0, percent: 0 };

  if (normalizeDrawingTaskStatus(task.status) === "已完结") {
    return { completed: total, total, percent: 100 };
  }

  const pointIds = new Set(task.pointIds);
  const completedCoords = new Set<string>();
  let completed = 0;

  for (const row of wifiRows ?? []) {
    if (row.id === undefined || !pointIds.has(row.id)) continue;
    if (normalizeDrawingTaskStatus(row.task_status) === "已完结") {
      const key = `${row.latitude.toFixed(7)}:${row.longitude.toFixed(7)}`;
      if (!completedCoords.has(key)) {
        completedCoords.add(key);
        completed++;
      }
    }
  }

  completed = Math.min(completed, total);
  return {
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

/**
 * 触客进度值的展示归一化：区分「已蓄水」的审核状态。
 *
 * - 新数据：后端写入时已带括号（"已蓄水（审核中）"/"已蓄水（审核通过）"），原样返回
 * - 历史数据：裸"已蓄水"按点位当前 task_status 判定——
 *   点位已蓄水（工单审核通过）→ "已蓄水（审核通过）"；否则 → "已蓄水（审核中）"
 * - 其余状态原样返回（"不在家"、"已完成" 等）
 */
export function formatProgressVisitStatus(
  value: string,
  pointId: number,
  wifiRows?: WifiMarkerRow[],
): string {
  if (value === "已蓄水（审核中）" || value === "已蓄水（审核通过）") {
    return value;
  }
  if (value === "已蓄水") {
    const row = wifiRows?.find((r) => r.id === pointId);
    return row?.task_status === "已蓄水" ? "已蓄水（审核通过）" : "已蓄水（审核中）";
  }
  return value;
}
