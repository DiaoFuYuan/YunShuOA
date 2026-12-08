import { useEffect, useMemo, useState } from "react";
import { Icon } from "../../../common/Icon";
import { Modal } from "../../../common/Modal";
import type { DrawingTask } from "../dispatch/TaskSelection";
import {
  getTaskDisplayStatus,
  type TaskPointProgress,
} from "../dispatch/TaskStatus";
import {
  getWifiMarkerOperatorPrefix,
  normalizeWifiTaskStatus,
  type WifiMarkerRow,
} from "../wifi/WifiMarkers";

const POINT_BATCH_SIZE = 50;

type TaskOverviewModalProps = {
  open: boolean;
  tasks: DrawingTask[];
  wifiRows?: WifiMarkerRow[];
  getTaskPointProgress: (task: DrawingTask) => TaskPointProgress;
  onClose: () => void;
  onLocateTask: (taskId: string) => void;
  onLocatePoint?: (lat: number, lng: number) => void;
};

export type TaskOverviewPoint = {
  key: string;
  id: number;
  latitude: number | null;
  longitude: number | null;
  wifiRow: WifiMarkerRow | null;
};

export function TaskOverviewModal({
  open,
  tasks,
  wifiRows,
  getTaskPointProgress,
  onClose,
  onLocateTask,
  onLocatePoint,
}: TaskOverviewModalProps) {
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(new Set());
  const [visiblePointCounts, setVisiblePointCounts] = useState<Record<string, number>>({});
  const pointDetailsByTaskId = useMemo(() => {
    const wifiRowsById = buildWifiRowsById(wifiRows ?? []);
    return new Map(tasks.map((task) => [
      task.id,
      buildTaskOverviewPointsFromIndex(task, wifiRowsById),
    ]));
  }, [tasks, wifiRows]);
  const totalPointCount = tasks.reduce((sum, task) => sum + task.pointCount, 0);

  useEffect(() => {
    if (open) return;
    setExpandedTaskIds(new Set());
    setVisiblePointCounts({});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  function toggleTask(taskId: string) {
    setExpandedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function handleLocateTask(taskId: string) {
    onClose();
    onLocateTask(taskId);
  }

  function handleLocatePoint(point: TaskOverviewPoint) {
    if (point.latitude === null || point.longitude === null || !onLocatePoint) return;
    onClose();
    onLocatePoint(point.latitude, point.longitude);
  }

  return (
    <Modal
      className="task-overview-modal"
      onClose={onClose}
      open={open}
      subtitle={`${tasks.length} 个任务区 · ${totalPointCount} 个点位`}
      title="全部任务详情"
    >
      {tasks.length === 0 ? (
        <div className="task-overview-modal__empty">当前区县暂无在途或已完结任务</div>
      ) : (
        <div className="task-overview-modal__list">
          {tasks.map((task) => {
            const isExpanded = expandedTaskIds.has(task.id);
            const progress = getTaskPointProgress(task);
            const status = getTaskDisplayStatus(task);
            const points = pointDetailsByTaskId.get(task.id) ?? [];
            const visibleCount = visiblePointCounts[task.id] ?? POINT_BATCH_SIZE;
            const visiblePoints = points.slice(0, visibleCount);
            const remainingCount = Math.max(0, points.length - visiblePoints.length);

            return (
              <article className={`task-overview-modal__task${isExpanded ? " is-expanded" : ""}`} key={task.id}>
                <div className="task-overview-modal__task-header">
                  <button
                    aria-expanded={isExpanded}
                    className="task-overview-modal__task-toggle"
                    onClick={() => toggleTask(task.id)}
                    type="button"
                  >
                    <span className={`task-overview-modal__status ${getStatusTone(status)}`}>{status}</span>
                    <span className="task-overview-modal__task-copy">
                      <strong>{task.name}</strong>
                      <span>
                        {task.pointCount} 个点位 · 已完成 {progress.completed}/{progress.total} · {task.dispatchedTo || "未记录派发对象"}
                      </span>
                    </span>
                    <Icon name="chevron" size={16} />
                  </button>
                  <div className="task-overview-modal__task-actions">
                    <button
                      aria-label={`转派任务区 ${task.name}`}
                      className="task-overview-modal__transfer-task"
                      title="转派任务区（功能待接入）"
                      type="button"
                    >
                      <Icon name="userHire" size={14} />
                      转派
                    </button>
                    <button
                      aria-label={`定位任务区 ${task.name}`}
                      className="task-overview-modal__locate-task"
                      onClick={() => handleLocateTask(task.id)}
                      title="定位任务区"
                      type="button"
                    >
                      <Icon name="pin" size={14} />
                      定位
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="task-overview-modal__points">
                    {visiblePoints.length === 0 ? (
                      <div className="task-overview-modal__points-empty">该任务区暂无点位明细</div>
                    ) : visiblePoints.map((point) => {
                      const row = point.wifiRow;
                      const pointStatus = row?.task_status
                        ? normalizeWifiTaskStatus(row.task_status)
                        : "未记录";
                      const operatorPrefix = getWifiMarkerOperatorPrefix(row?.wifi_operator ?? "");
                      const canLocate = point.latitude !== null && point.longitude !== null && !!onLocatePoint;

                      return (
                        <div className="task-overview-modal__point" key={point.key}>
                          <div className="task-overview-modal__point-heading">
                            <span className="task-overview-modal__point-heading-top">
                              <span className="task-overview-modal__point-label">点位</span>
                              <span className={`task-overview-modal__point-status ${getStatusTone(pointStatus)}`}>
                                {pointStatus}
                              </span>
                            </span>
                            <strong>#{point.id}</strong>
                          </div>
                          <dl className="task-overview-modal__point-grid">
                            <div>
                              <dt>运营商</dt>
                              <dd>{operatorPrefix ? `${operatorPrefix} · ` : ""}{displayValue(row?.wifi_operator)}</dd>
                            </div>
                            <div>
                              <dt>WiFi MAC</dt>
                              <dd title={row?.wifi_mac}>{displayValue(row?.wifi_mac)}</dd>
                            </div>
                            <div>
                              <dt>CH 端质差</dt>
                              <dd title={row?.grid_id}>{displayValue(row?.grid_id)}</dd>
                            </div>
                            <div>
                              <dt>WiFi 覆盖</dt>
                              <dd title={row?.micro_grid_id}>{displayValue(row?.micro_grid_id)}</dd>
                            </div>
                          </dl>
                          <div className="task-overview-modal__point-actions">
                            <button
                              aria-label={`转派点位 ${point.id}`}
                              className="task-overview-modal__transfer-point"
                              title="转派点位（功能待接入）"
                              type="button"
                            >
                              <Icon name="userHire" size={14} />
                              转派
                            </button>
                            <button
                              aria-label={`定位点位 ${point.id}`}
                              className="task-overview-modal__locate-point"
                              disabled={!canLocate}
                              onClick={() => handleLocatePoint(point)}
                              type="button"
                            >
                              <Icon name="pin" size={14} />
                              定位
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {remainingCount > 0 && (
                      <button
                        className="task-overview-modal__load-more"
                        onClick={() => setVisiblePointCounts((current) => ({
                          ...current,
                          [task.id]: visibleCount + POINT_BATCH_SIZE,
                        }))}
                        type="button"
                      >
                        继续显示 {Math.min(POINT_BATCH_SIZE, remainingCount)} 个点位
                        <span>（剩余 {remainingCount} 个）</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

export function buildTaskOverviewPoints(
  task: DrawingTask,
  wifiRows: WifiMarkerRow[],
): TaskOverviewPoint[] {
  return buildTaskOverviewPointsFromIndex(task, buildWifiRowsById(wifiRows));
}

function buildWifiRowsById(wifiRows: WifiMarkerRow[]): Map<number, WifiMarkerRow[]> {
  const wifiRowsById = new Map<number, WifiMarkerRow[]>();
  for (const row of wifiRows) {
    if (row.id === undefined) continue;
    const matches = wifiRowsById.get(row.id) ?? [];
    matches.push(row);
    wifiRowsById.set(row.id, matches);
  }
  return wifiRowsById;
}

function buildTaskOverviewPointsFromIndex(
  task: DrawingTask,
  wifiRowsById: Map<number, WifiMarkerRow[]>,
): TaskOverviewPoint[] {
  const details: TaskOverviewPoint[] = [];
  const pointIdsWithCoordinates = new Set<number>();
  const seenPointKeys = new Set<string>();

  for (const point of task.pointCoords) {
    const pointKey = JSON.stringify([point.id, point.lng, point.lat]);
    if (seenPointKeys.has(pointKey)) continue;
    seenPointKeys.add(pointKey);
    pointIdsWithCoordinates.add(point.id);

    const candidates = wifiRowsById.get(point.id) ?? [];
    const row = candidates.find((candidate) => (
      candidate.latitude === point.lat && candidate.longitude === point.lng
    )) ?? candidates[0] ?? null;
    details.push(toTaskOverviewPoint(point.id, point.lat, point.lng, row));
  }

  for (const pointId of task.pointIds) {
    if (pointIdsWithCoordinates.has(pointId)) continue;
    const row = wifiRowsById.get(pointId)?.[0] ?? null;
    details.push(toTaskOverviewPoint(
      pointId,
      row?.latitude ?? null,
      row?.longitude ?? null,
      row,
    ));
  }

  return details;
}

function toTaskOverviewPoint(
  id: number,
  latitude: number | null,
  longitude: number | null,
  wifiRow: WifiMarkerRow | null,
): TaskOverviewPoint {
  return {
    key: JSON.stringify([id, wifiRow?.wifi_mac ?? null, longitude, latitude]),
    id,
    latitude,
    longitude,
    wifiRow,
  };
}

function getStatusTone(status: string): string {
  if (status === "已完结") return "is-done";
  if (status === "危险状态") return "is-danger";
  if (status === "已蓄水") return "is-reserved";
  if (status === "在途" || status === "任务进行中" || status === "待处理") return "is-active";
  return "is-muted";
}

function displayValue(value?: string): string {
  return value?.trim() || "—";
}
