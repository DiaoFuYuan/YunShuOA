import { visitStatusOf, type TaskProgressDetail } from "../../Api/TaskListApi";
import type { DrawingTask } from "../dispatch/TaskSelection";
import {
  formatProgressVisitStatus,
  getTaskDisplayStatus,
} from "../dispatch/TaskStatus";
import {
  getWifiMarkerIdentityKey,
  normalizeWifiTaskStatus,
  type WifiMarkerRow,
} from "../wifi/WifiMarkers";
import {
  getCEndpointQuality,
  getWifiCoverageQuality,
} from "../wifi/WifiMarkerFilters";

export type MapReportMetrics = {
  totalPoints: number;
  noIssuePoints: number;
  anyIssuePoints: number;
  cEndpointPoorPoints: number;
  wifiCoveragePoorPoints: number;
  doubleIssuePoints: number;
  taskAreas: number;
  dispatchedTaskAreas: number;
  pendingTaskAreas: number;
  inProgressTaskAreas: number;
  completedTaskAreas: number;
  assigneeCount: number;
  dispatchedPoints: number;
  completedPoints: number;
  pointCompletionRate: number;
};

export type AssigneeWorkloadRow = {
  key: string;
  name: string;
  phone: string;
  serviceCenter: string;
  taskAreas: number;
  dispatchedPoints: number;
  completedPoints: number;
  completionRate: number;
};

export type ServiceCenterWorkloadRow = {
  key: string;
  name: string;
  assigneeCount: number;
  taskAreas: number;
  completedTaskAreas: number;
  dispatchedPoints: number;
  completedPoints: number;
  completionRate: number;
};

export type VisitProgressRow = {
  key: string;
  visitCount: string;
  status: string;
  pointCount: number;
  recordCount: number;
  taskAreaCount: number;
};

export type VisitDistributionRow = {
  key: string;
  label: string;
  value: number;
  details: Array<{
    label: string;
    value: number;
  }>;
};

export type DailyTaskTrendRow = {
  date: string;
  label: string;
  pointCount: number;
  taskAreaCount: number;
  waterStorageCount: number;
  abandonmentCount: number;
  completionCount: number;
};

export type TaskReportRow = {
  task: DrawingTask;
  status: string;
  totalPoints: number;
  completedPoints: number;
  completionRate: number;
  visitSummary: Array<{ key: string; label: string; count: number }>;
};

export type MapDataReport = {
  metrics: MapReportMetrics;
  assignees: AssigneeWorkloadRow[];
  serviceCenters: ServiceCenterWorkloadRow[];
  visits: VisitProgressRow[];
  visitDistribution: VisitDistributionRow[];
  dailyTaskTrend: DailyTaskTrendRow[];
  tasks: TaskReportRow[];
};

export function getTasksForCurrentMap(
  tasks: DrawingTask[],
  wifiRows: WifiMarkerRow[],
  mapId: string,
): DrawingTask[] {
  const pointIds = new Set(
    wifiRows.map((row) => row.id).filter((id): id is number => id !== undefined),
  );
  const coordinates = new Set(
    wifiRows.map((row) => coordinateKey(row.latitude, row.longitude)),
  );

  return tasks.filter((task) => {
    const districts = task.filterConditions?.districts;
    if (districts && districts.length > 0) return districts.includes(mapId);
    return task.pointIds.some((id) => pointIds.has(id)) || task.pointCoords.some((point) => (
      coordinates.has(coordinateKey(point.lat, point.lng))
    ));
  });
}

export function buildMapDataReport(
  wifiRows: WifiMarkerRow[],
  tasks: DrawingTask[],
): MapDataReport {
  const uniqueWifiRows = Array.from(
    new Map(wifiRows.map((row) => [getWifiMarkerIdentityKey(row), row])).values(),
  );
  let cEndpointPoorPoints = 0;
  let wifiCoveragePoorPoints = 0;
  let doubleIssuePoints = 0;
  let anyIssuePoints = 0;

  for (const row of uniqueWifiRows) {
    const cPoor = getCEndpointQuality(row) === "poor";
    const coveragePoor = getWifiCoverageQuality(row) === "poor";
    if (cPoor) cEndpointPoorPoints++;
    if (coveragePoor) wifiCoveragePoorPoints++;
    if (cPoor && coveragePoor) doubleIssuePoints++;
    if (cPoor || coveragePoor) anyIssuePoints++;
  }
  const dispatchedPointIds = new Set<number>();
  for (const task of tasks) {
    if (!task.dispatchedTo) continue;
    for (const pointId of task.pointIds) dispatchedPointIds.add(pointId);
    for (const point of task.pointCoords) dispatchedPointIds.add(point.id);
  }
  const completedPointIds = new Set<number>();
  for (const row of uniqueWifiRows) {
    if (
      row.id !== undefined &&
      normalizeWifiTaskStatus(row.task_status) === "已完结"
    ) {
      completedPointIds.add(row.id);
    }
  }
  const dispatchedPoints = dispatchedPointIds.size;
  const completedPoints = completedPointIds.size;

  const assigneeGroups = new Map<string, AssigneeWorkloadRow>();
  const serviceCenterGroups = new Map<string, ServiceCenterWorkloadRow & {
    assigneeKeys: Set<string>;
  }>();
  const visitGroups = new Map<string, {
    visitCount: string;
    status: string;
    pointIds: Set<string>;
    recordCount: number;
    taskIds: Set<string>;
  }>();
  const taskRows: TaskReportRow[] = [];

  let dispatchedTaskAreas = 0;
  let pendingTaskAreas = 0;
  let inProgressTaskAreas = 0;
  let completedTaskAreas = 0;

  for (const task of tasks) {
    const progress = getTaskPointProgressFromWifiStatus(task, uniqueWifiRows);
    const status = getTaskDisplayStatus(task);
    const isDispatched = Boolean(task.dispatchedTo);

    if (status === "已完结") completedTaskAreas++;
    else if (isDispatched) inProgressTaskAreas++;
    else pendingTaskAreas++;

    if (isDispatched) {
      dispatchedTaskAreas++;

      const assigneeKey = task.dispatchedPhone?.trim() || task.dispatchedTo?.trim() || task.id;
      const workload = assigneeGroups.get(assigneeKey) ?? {
        key: assigneeKey,
        name: task.dispatchedTo || "未填写",
        phone: task.dispatchedPhone || "—",
        serviceCenter: task.dispatchedServiceCenter || "—",
        taskAreas: 0,
        dispatchedPoints: 0,
        completedPoints: 0,
        completionRate: 0,
      };
      workload.taskAreas++;
      workload.dispatchedPoints += progress.total;
      workload.completedPoints += progress.completed;
      assigneeGroups.set(assigneeKey, workload);

      const serviceCenterName = task.dispatchedServiceCenter?.trim() || "未填写服务中心";
      const serviceCenter = serviceCenterGroups.get(serviceCenterName) ?? {
        key: serviceCenterName,
        name: serviceCenterName,
        assigneeCount: 0,
        assigneeKeys: new Set<string>(),
        taskAreas: 0,
        completedTaskAreas: 0,
        dispatchedPoints: 0,
        completedPoints: 0,
        completionRate: 0,
      };
      serviceCenter.assigneeKeys.add(assigneeKey);
      serviceCenter.assigneeCount = serviceCenter.assigneeKeys.size;
      serviceCenter.taskAreas++;
      if (status === "已完结") serviceCenter.completedTaskAreas++;
      serviceCenter.dispatchedPoints += progress.total;
      serviceCenter.completedPoints += progress.completed;
      serviceCenterGroups.set(serviceCenterName, serviceCenter);
    }

    const visitSummary = summarizeTaskVisits(task, uniqueWifiRows, visitGroups);
    taskRows.push({
      task,
      status,
      totalPoints: progress.total,
      completedPoints: progress.completed,
      completionRate: progress.percent,
      visitSummary,
    });
  }

  const assignees = Array.from(assigneeGroups.values())
    .map((row) => ({
      ...row,
      completionRate: percentage(row.completedPoints, row.dispatchedPoints),
    }))
    .sort((left, right) => (
      right.taskAreas - left.taskAreas || right.dispatchedPoints - left.dispatchedPoints
    ));

  const serviceCenters = Array.from(serviceCenterGroups.values())
    .map((group) => ({
      key: group.key,
      name: group.name,
      assigneeCount: group.assigneeCount,
      taskAreas: group.taskAreas,
      completedTaskAreas: group.completedTaskAreas,
      dispatchedPoints: group.dispatchedPoints,
      completedPoints: group.completedPoints,
      completionRate: percentage(group.completedPoints, group.dispatchedPoints),
    }))
    .sort((left, right) => (
      right.taskAreas - left.taskAreas ||
      right.dispatchedPoints - left.dispatchedPoints ||
      left.name.localeCompare(right.name, "zh-CN")
    ));

  const visits = Array.from(visitGroups.entries())
    .map(([key, group]) => ({
      key,
      visitCount: group.visitCount,
      status: group.status,
      pointCount: group.pointIds.size,
      recordCount: group.recordCount,
      taskAreaCount: group.taskIds.size,
    }))
    .sort((left, right) => (
      visitOrder(left.visitCount) - visitOrder(right.visitCount) ||
      right.pointCount - left.pointCount ||
      left.status.localeCompare(right.status, "zh-CN")
    ));

  const visitDistributionByStatus = new Map<string, VisitDistributionRow & {
    detailCounts: Map<string, number>;
  }>();
  for (const row of visits) {
    const distributionStatus = getVisitDistributionStatus(row.status);
    const current = visitDistributionByStatus.get(distributionStatus.label) ?? {
      key: distributionStatus.label,
      label: distributionStatus.label,
      value: 0,
      details: [],
      detailCounts: new Map<string, number>(),
    };
    current.value += row.recordCount;
    if (distributionStatus.reason) {
      current.detailCounts.set(
        distributionStatus.reason,
        (current.detailCounts.get(distributionStatus.reason) ?? 0) + row.recordCount,
      );
    }
    visitDistributionByStatus.set(distributionStatus.label, current);
  }
  const visitDistribution = Array.from(visitDistributionByStatus.values())
    .map(({ detailCounts, ...row }) => ({
      ...row,
      details: Array.from(detailCounts.entries())
        .map(([label, value]) => ({ label, value }))
        .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label, "zh-CN")),
    }))
    .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label, "zh-CN"));

  taskRows.sort((left, right) => (
    statusOrder(left.status) - statusOrder(right.status) ||
    parseDate(right.task.createdAt) - parseDate(left.task.createdAt)
  ));

  return {
    metrics: {
      totalPoints: uniqueWifiRows.length,
      noIssuePoints: uniqueWifiRows.length - anyIssuePoints,
      anyIssuePoints,
      cEndpointPoorPoints,
      wifiCoveragePoorPoints,
      doubleIssuePoints,
      taskAreas: tasks.length,
      dispatchedTaskAreas,
      pendingTaskAreas,
      inProgressTaskAreas,
      completedTaskAreas,
      assigneeCount: assignees.length,
      dispatchedPoints,
      completedPoints,
      pointCompletionRate: percentage(completedPoints, uniqueWifiRows.length),
    },
    assignees,
    serviceCenters,
    visits,
    visitDistribution,
    dailyTaskTrend: buildDailyTaskTrend(tasks, uniqueWifiRows),
    tasks: taskRows,
  };
}

function getVisitDistributionStatus(status: string): { label: string; reason: string | null } {
  const normalizedStatus = status.trim();
  if (!normalizedStatus.startsWith("不在家")) {
    return { label: normalizedStatus, reason: null };
  }

  const matchedReason = normalizedStatus.match(/^不在家[（(](.+?)[）)]$/)?.[1]?.trim();
  return {
    label: "不在家",
    reason: matchedReason || "未填写原因",
  };
}

function getTaskPointProgressFromWifiStatus(
  task: DrawingTask,
  wifiRows: WifiMarkerRow[],
): {
  completed: number;
  total: number;
  percent: number;
} {
  const total = Math.max(task.pointCount, task.pointCoords.length);
  if (total <= 0) return { completed: 0, total: 0, percent: 0 };

  const pointIds = new Set(task.pointIds);
  const completedPointIds = new Set<number>();
  for (const row of wifiRows) {
    if (row.id === undefined || !pointIds.has(row.id)) continue;
    if (normalizeWifiTaskStatus(row.task_status) === "已完结") {
      completedPointIds.add(row.id);
    }
  }

  const completed = Math.min(completedPointIds.size, total);
  return {
    completed,
    total,
    percent: percentage(completed, total),
  };
}

function buildDailyTaskTrend(
  tasks: DrawingTask[],
  wifiRows: WifiMarkerRow[],
): DailyTaskTrendRow[] {
  const statusTrendRows = wifiRows.map((row) => ({
    kind: getStatusTrendKind(row.task_status),
    date: dateKeyFromTimestamp(row.updated_at ?? row.finished_at ?? row.date ?? row.created_at ?? ""),
  })).filter((row): row is {
    kind: "waterStorage" | "abandonment" | "completion";
    date: string;
  } => row.kind !== null && row.date !== null);
  const datedTaskKeys = tasks
    .map((task) => dateKeyFromTimestamp(task.createdAt))
    .filter((value): value is string => value !== null)
    .concat(statusTrendRows.map((row) => row.date))
    .sort();
  const latestDate = datedTaskKeys[datedTaskKeys.length - 1];
  if (!latestDate) return [];

  const lastDate = new Date(`${latestDate}T00:00:00`);
  const trendByDate = new Map<string, Omit<DailyTaskTrendRow, "date" | "label">>();
  for (const task of tasks) {
    const date = dateKeyFromTimestamp(task.createdAt);
    if (!date) continue;
    const current = trendByDate.get(date) ?? emptyDailyTaskTrendValues();
    current.taskAreaCount++;
    current.pointCount += task.pointCount;
    trendByDate.set(date, current);
  }

  for (const row of statusTrendRows) {
    const current = trendByDate.get(row.date) ?? emptyDailyTaskTrendValues();
    current[`${row.kind}Count`]++;
    trendByDate.set(row.date, current);
  }

  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date(lastDate);
    date.setDate(lastDate.getDate() - 29 + index);
    const key = toDateKey(date);
    const current = trendByDate.get(key) ?? emptyDailyTaskTrendValues();
    return {
      date: key,
      label: `${date.getMonth() + 1}/${date.getDate()}`,
      ...current,
    };
  });
}

function getStatusTrendKind(
  taskStatus?: string,
): "waterStorage" | "abandonment" | "completion" | null {
  const rawStatus = taskStatus?.trim() ?? "";
  if (normalizeWifiTaskStatus(rawStatus) === "已蓄水") return "waterStorage";
  if (["已弃降", "已起降"].includes(rawStatus)) return "abandonment";
  if (normalizeWifiTaskStatus(rawStatus) === "已完结") return "completion";
  return null;
}

function emptyDailyTaskTrendValues(): Omit<DailyTaskTrendRow, "date" | "label"> {
  return {
    pointCount: 0,
    taskAreaCount: 0,
    waterStorageCount: 0,
    abandonmentCount: 0,
    completionCount: 0,
  };
}

function summarizeTaskVisits(
  task: DrawingTask,
  wifiRows: WifiMarkerRow[],
  globalGroups: Map<string, {
    visitCount: string;
    status: string;
    pointIds: Set<string>;
    recordCount: number;
    taskIds: Set<string>;
  }>,
): Array<{ key: string; label: string; count: number }> {
  const summary = new Map<string, { label: string; count: number }>();
  const detail: TaskProgressDetail = task.taskProgressDetail ?? {};

  for (const [pointIdText, visits] of Object.entries(detail)) {
    const pointId = Number(pointIdText);
    for (const [visitCount, rawStatus] of Object.entries(visits ?? {})) {
      const status = formatProgressVisitStatus(
        visitStatusOf(rawStatus),
        Number.isFinite(pointId) ? pointId : -1,
        wifiRows,
      );
      const key = `${visitCount}:${status}`;
      const current = summary.get(key) ?? { label: `${visitCount}：${status}`, count: 0 };
      current.count++;
      summary.set(key, current);

      const global = globalGroups.get(key) ?? {
        visitCount,
        status,
        pointIds: new Set<string>(),
        recordCount: 0,
        taskIds: new Set<string>(),
      };
      global.pointIds.add(pointIdText);
      global.recordCount++;
      global.taskIds.add(task.id);
      globalGroups.set(key, global);
    }
  }

  return Array.from(summary.entries())
    .map(([key, value]) => ({ key, ...value }))
    .sort((left, right) => (
      visitOrder(left.label) - visitOrder(right.label) || right.count - left.count
    ));
}

function percentage(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

function visitOrder(value: string): number {
  const known: Record<string, number> = {
    第一次: 1,
    第二次: 2,
    第三次: 3,
    第四次: 4,
    第五次: 5,
  };
  const label = Object.keys(known).find((key) => value.includes(key));
  return label ? known[label] : 99;
}

function statusOrder(status: string): number {
  if (status === "在途") return 0;
  if (status === "危险状态") return 1;
  if (status === "待处理") return 2;
  if (status === "已完结") return 3;
  return 4;
}

function parseDate(value: string): number {
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function dateKeyFromTimestamp(value: string): string | null {
  const match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!match) return null;
  const [, year, month, day] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function toDateKey(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

function coordinateKey(lat: number, lng: number): string {
  return `${lat.toFixed(7)}:${lng.toFixed(7)}`;
}
