import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  FileStack,
  MapPinned,
  RefreshCw,
  ShieldAlert,
  Wifi,
  X,
  type LucideIcon,
} from "lucide-react";
import { fetchTaskProgressDetail, visitStatusOf, visitTimeOf, type TaskProgressDetail } from "../../Api/TaskListApi";
import {
  fetchDepartmentHierarchy,
  fetchUsersPage,
  type DepartmentNode,
  type User,
} from "../../Api/UserApi";
import { fetchWifiMarkerDatasetFromDatabase } from "../../Api/WifiDataApi";
import { buildPaginationItems } from "../../../common/DataAdminPagination";
import { img } from "../../../utils/assetPath";
import type { DistrictMapCard } from "../core/DistrictMapConfig";
import type { DrawingTask } from "../dispatch/TaskSelection";
import { formatProgressVisitStatus } from "../dispatch/TaskStatus";
import { VisitTime } from "../dispatch/VisitTime";
import {
  filterWifiByMapCard,
  getCEndpointQuality,
  getWifiCoverageQuality,
} from "../wifi/WifiMarkerFilters";
import {
  getWifiMarkerIdentityKey,
  getWifiMarkerOperatorPrefix,
  mergeWifiMarkerRows,
  normalizeWifiTaskStatus,
  type WifiMarkerRow,
} from "../wifi/WifiMarkers";
import { buildMapDataReport } from "./MapDataReportModel";
import {
  getWifiDatabaseFallbackScopeQueries,
  getWifiDatabaseScopeQueries,
} from "../wifi/WifiMarkerScope";
import {
  buildDepartmentPaths,
  resolveTaskDepartmentPath,
} from "./ServiceCenterDepartment";

const MapDataReportCharts = lazy(() => import("./MapDataReportCharts").then((module) => ({
  default: module.MapDataReportCharts,
})));

type MapDataReportProps = {
  mapCard: DistrictMapCard;
  wifiRows: WifiMarkerRow[];
  tasks: DrawingTask[];
  onRefresh: () => Promise<void>;
  refreshVersion: number;
};

const numberFormatter = new Intl.NumberFormat("zh-CN");
const PROGRESS_SYNC_INTERVAL_MS = 30000;
const POINT_DETAIL_BATCH_SIZE = 50;
const ASSIGNEE_PAGE_SIZE = 50;
const COMPLETED_WIFI_TASK_STATUSES = ["已完结", "已完成"] as const;

type TaskPointDetail = {
  key: string;
  id: number;
  latitude: number;
  longitude: number;
  cEndpointQuality: "差" | "无问题";
  wifiCoverageQuality: "差" | "良" | "优" | "—";
  concentrationPeriod: string;
  operatorPrefix: "A" | "B" | "—";
  visits: Array<{ key: string; label: string; time: string | null }>;
};

type DetailDrawerView = "tasks" | "points";
type WorkloadView = "assignee" | "service-center";

export function MapDataReport({
  mapCard,
  wifiRows,
  tasks,
  onRefresh,
  refreshVersion,
}: MapDataReportProps) {
  const [progressDetails, setProgressDetails] = useState<Record<string, TaskProgressDetail>>({});
  const [progressWarning, setProgressWarning] = useState<string | null>(null);
  const [statusWarning, setStatusWarning] = useState<string | null>(null);
  const [departmentWarning, setDepartmentWarning] = useState<string | null>(null);
  const [departmentHierarchy, setDepartmentHierarchy] = useState<DepartmentNode[]>([]);
  const [districtUsers, setDistrictUsers] = useState<User[]>([]);
  const [freshCompletedWifiRows, setFreshCompletedWifiRows] = useState<WifiMarkerRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedAssigneeKey, setExpandedAssigneeKey] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [detailDrawerView, setDetailDrawerView] = useState<DetailDrawerView | null>(null);
  const [visiblePointCounts, setVisiblePointCounts] = useState<Record<string, number>>({});
  const [progressPollVersion, setProgressPollVersion] = useState(0);
  const [assigneePage, setAssigneePage] = useState(1);
  const [workloadView, setWorkloadView] = useState<WorkloadView>("assignee");
  const assigneeSectionRef = useRef<HTMLElement>(null);
  const refreshKey = `${refreshVersion}:${progressPollVersion}`;

  useEffect(() => {
    const timer = window.setInterval(
      () => setProgressPollVersion((version) => version + 1),
      PROGRESS_SYNC_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    // 任务列表不带触客时间，首次打开也必须查询 progress 接口。
    // 不依赖 progressDetails，避免部分请求失败后由状态更新触发连续重试。
    const tasksToLoad = tasks.filter((task) => task.dbId !== null);
    if (tasksToLoad.length === 0) {
      return;
    }

    let cancelled = false;
    setProgressWarning(null);

    void loadProgressDetails(tasksToLoad)
      .then(({ details, failed }) => {
        if (cancelled) return;
        if (Object.keys(details).length > 0) {
          setProgressDetails((current) => ({ ...current, ...details }));
        }
        if (failed > 0) {
          setProgressWarning(`${failed} 个任务区的触客记录或时间未更新，暂时显示已有记录，请稍后刷新。`);
        }
      });

    return () => { cancelled = true; };
  }, [refreshKey, tasks]);

  useEffect(() => {
    const controller = new AbortController();
    setStatusWarning(null);
    setFreshCompletedWifiRows(null);
    void fetchCompletedWifiRowsForDistrict(mapCard, controller.signal).then((rows) => {
      setFreshCompletedWifiRows(rows);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      console.error("拉取当前区县已完结点位失败:", error);
      setStatusWarning("当前区县已完结点位实时查询失败，暂时使用地图中的现有状态数据。");
    });
    return () => controller.abort();
  }, [mapCard.searchRegion, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setDepartmentWarning(null);

    void loadDepartmentDirectory(mapCard.searchRegion).then(({ hierarchy, users, failed }) => {
      if (cancelled) return;
      setDepartmentHierarchy(hierarchy);
      setDistrictUsers(users);
      if (failed === 2) {
        setDepartmentWarning("四级部门树和人员归属加载失败，部分历史服务中心暂时显示原始名称。");
      }
    });

    return () => { cancelled = true; };
  }, [mapCard.searchRegion]);

  const departmentPaths = useMemo(
    () => buildDepartmentPaths(departmentHierarchy),
    [departmentHierarchy],
  );
  const reportTasks = useMemo(() => tasks.map((task) => ({
    ...task,
    dispatchedServiceCenter: task.dispatchedTo
      ? resolveTaskDepartmentPath(
        task,
        { paths: departmentPaths, users: districtUsers },
        mapCard.searchRegion,
      )
      : task.dispatchedServiceCenter,
    taskProgressDetail: progressDetails[task.id] ?? task.taskProgressDetail,
  })), [departmentPaths, districtUsers, mapCard.searchRegion, progressDetails, tasks]);
  const reportWifiRows = useMemo(
    () => applyCompletedWifiStatusSnapshot(wifiRows, freshCompletedWifiRows),
    [freshCompletedWifiRows, wifiRows],
  );
  const report = useMemo(
    () => buildMapDataReport(reportWifiRows, reportTasks),
    [reportTasks, reportWifiRows],
  );
  const { metrics } = report;
  const assigneePageCount = Math.max(1, Math.ceil(report.assignees.length / ASSIGNEE_PAGE_SIZE));
  const safeAssigneePage = Math.min(assigneePage, assigneePageCount);
  const visibleAssignees = report.assignees.slice(
    (safeAssigneePage - 1) * ASSIGNEE_PAGE_SIZE,
    safeAssigneePage * ASSIGNEE_PAGE_SIZE,
  );
  const assigneePaginationItems = buildPaginationItems(assigneePageCount, safeAssigneePage);
  const metricIllustrationSrc = mapCard.cardImage || img("map-card-route-bg.webp");
  const wifiRowsById = useMemo(() => {
    const rows = new Map<number, WifiMarkerRow>();
    for (const row of wifiRows) {
      if (row.id !== undefined && !rows.has(row.id)) rows.set(row.id, row);
    }
    return rows;
  }, [wifiRows]);
  const tasksByAssignee = useMemo(() => {
    const groups = new Map<string, typeof report.tasks>();
    for (const taskRow of report.tasks) {
      if (!taskRow.task.dispatchedTo) continue;
      const key = taskRow.task.dispatchedPhone?.trim()
        || taskRow.task.dispatchedTo.trim()
        || taskRow.task.id;
      const rows = groups.get(key) ?? [];
      rows.push(taskRow);
      groups.set(key, rows);
    }
    return groups;
  }, [report.tasks]);
  const selectedAssignee = useMemo(
    () => report.assignees.find((row) => row.key === expandedAssigneeKey) ?? null,
    [expandedAssigneeKey, report.assignees],
  );
  const selectedAssigneeTasks = expandedAssigneeKey
    ? tasksByAssignee.get(expandedAssigneeKey) ?? []
    : [];
  const selectedTaskRow = selectedAssigneeTasks.find((row) => row.task.id === expandedTaskId) ?? null;
  const selectedPointDetails = useMemo(
    () => selectedTaskRow ? buildTaskPointDetails(selectedTaskRow.task, wifiRowsById) : [],
    [selectedTaskRow, wifiRowsById],
  );
  const selectedVisibleCount = selectedTaskRow
    ? Math.min(
      visiblePointCounts[selectedTaskRow.task.id] ?? POINT_DETAIL_BATCH_SIZE,
      selectedPointDetails.length,
    )
    : 0;

  useEffect(() => {
    if (expandedAssigneeKey && !tasksByAssignee.has(expandedAssigneeKey)) {
      setExpandedAssigneeKey(null);
      setExpandedTaskId(null);
    }
  }, [expandedAssigneeKey, tasksByAssignee]);

  useEffect(() => {
    setAssigneePage(1);
  }, [mapCard.searchRegion]);

  useEffect(() => {
    setAssigneePage((current) => Math.min(current, assigneePageCount));
  }, [assigneePageCount]);

  useEffect(() => {
    if (!expandedAssigneeKey) return;
    const assigneeTasks = tasksByAssignee.get(expandedAssigneeKey) ?? [];
    if (assigneeTasks.length === 0) {
      setExpandedTaskId(null);
      return;
    }
    if (!expandedTaskId || !assigneeTasks.some((row) => row.task.id === expandedTaskId)) {
      setExpandedTaskId(assigneeTasks[0].task.id);
    }
  }, [expandedAssigneeKey, expandedTaskId, tasksByAssignee]);

  useEffect(() => {
    if (!detailDrawerView) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetailDrawer();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [detailDrawerView]);

  function openDetailDrawer(key: string, view: DetailDrawerView) {
    const firstTask = tasksByAssignee.get(key)?.[0]?.task;
    setExpandedAssigneeKey(key);
    setExpandedTaskId(firstTask?.id ?? null);
    setDetailDrawerView(view);
    if (firstTask) {
      setVisiblePointCounts((current) => current[firstTask.id] === undefined
        ? { ...current, [firstTask.id]: POINT_DETAIL_BATCH_SIZE }
        : current);
    }
  }

  function closeDetailDrawer() {
    setDetailDrawerView(null);
    setExpandedAssigneeKey(null);
    setExpandedTaskId(null);
  }

  function changeAssigneePage(nextPage: number) {
    const page = Math.min(assigneePageCount, Math.max(1, nextPage));
    setAssigneePage(page);
    window.requestAnimationFrame(() => {
      assigneeSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function changeWorkloadView(nextView: WorkloadView) {
    setWorkloadView(nextView);
    if (nextView === "service-center") closeDetailDrawer();
  }

  function selectTask(taskId: string) {
    setExpandedTaskId(taskId);
    setVisiblePointCounts((current) => (
      current[taskId] === undefined
        ? { ...current, [taskId]: POINT_DETAIL_BATCH_SIZE }
        : current
    ));
  }

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    setProgressWarning(null);
    try {
      await onRefresh();
    } catch (error) {
      setProgressWarning(error instanceof Error ? error.message : "刷新失败，请稍后重试。");
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="map-data-report" aria-label={`${mapCard.title}数据报表`}>
      <div className="map-data-report__content">
        <header className="map-data-report__header">
          <div>
            <div className="map-data-report__eyebrow">当前地图层 · {mapCard.parentTitle}</div>
            <h1>{mapCard.title}数据报表</h1>
          </div>
          <button
            className="map-data-report__refresh"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            type="button"
          >
            <RefreshCw aria-hidden="true" size={15} />
            {refreshing ? "正在重新拉取…" : "重新拉取当前数据"}
          </button>
        </header>

        {progressWarning && <div className="map-data-report__warning">{progressWarning}</div>}
        {statusWarning && <div className="map-data-report__warning">{statusWarning}</div>}
        {departmentWarning && <div className="map-data-report__warning">{departmentWarning}</div>}

        <div className="map-data-report__kpis">
          <MetricCard
            label="当前总点位数"
            value={metrics.totalPoints}
            note="当前地图层全部去重点位"
            tone="primary"
            icon={MapPinned}
            illustrationSrc={img("metric-board.svg")}
          />
          <MetricCard
            label="无问题点位"
            value={metrics.noIssuePoints}
            note="非 C 端差，且非 WiFi 覆盖差"
            tone="success"
            icon={Wifi}
            illustrationSrc={img("Autonomous-operation-management.svg")}
          />
          <MetricCard
            label="任意差点位"
            value={metrics.anyIssuePoints}
            note="C 端差或 WiFi 覆盖差，并集去重"
            tone="danger"
            icon={ShieldAlert}
            illustrationSrc={img("Asset-retrieval.svg")}
          />
          <MetricCard
            label="已派发点位数"
            value={metrics.dispatchedPoints}
            note={`${formatNumber(metrics.dispatchedTaskAreas)} 个已派任务区`}
            tone="warning"
            icon={ClipboardCheck}
            illustrationSrc={img("autonomous-control.svg")}
          />
          <MetricCard
            label="点位完结数"
            value={metrics.completedPoints}
            note="点位完成情况"
            tone="success"
            icon={CheckCircle2}
            illustrationSrc={img("IoT-solution-configuration.svg")}
          />
          <MetricCard
            label="任务区总数"
            value={metrics.taskAreas}
            note={`待派 ${formatNumber(metrics.pendingTaskAreas)} · 在途 ${formatNumber(metrics.inProgressTaskAreas)} · 完结 ${formatNumber(metrics.completedTaskAreas)}`}
            tone="neutral"
            icon={FileStack}
            illustrationSrc={img("Equipment-and-facility-operation-and-maintenance.svg")}
          />
        </div>

        <section className="map-data-report__quality panel-block">
          <div className="panel-block__heading">
            <div>
              <h2>当前点位质差构成</h2>
              <p>“任意差”取两类问题的并集，因此双差点位只计算一次。</p>
            </div>
            <div className="map-data-report__equation" aria-label="总点位计算口径">
              <strong>{formatNumber(metrics.totalPoints)}</strong>
              <span>=</span>
              <span className="is-good">{formatNumber(metrics.noIssuePoints)} 无问题</span>
              <span>+</span>
              <span className="is-bad">{formatNumber(metrics.anyIssuePoints)} 任意差</span>
            </div>
          </div>
          <div className="map-data-report__quality-grid">
            <QualityItem label="C 端差" value={metrics.cEndpointPoorPoints} total={metrics.totalPoints} tone="primary" />
            <QualityItem label="WiFi 覆盖差" value={metrics.wifiCoveragePoorPoints} total={metrics.totalPoints} tone="warning" />
            <QualityItem label="两项都差" value={metrics.doubleIssuePoints} total={metrics.totalPoints} tone="danger" />
          </div>
        </section>

        <Suspense fallback={<div className="map-data-report__chart-loading">正在加载数据图表…</div>}>
          <MapDataReportCharts
            dailyTaskTrend={report.dailyTaskTrend}
            visitDistribution={report.visitDistribution}
          />
        </Suspense>

        <section className="panel-block panel-block--last" ref={assigneeSectionRef}>
          <div className="panel-block__heading">
            <div>
              <h2>被派人任务概览</h2>
              <p>{workloadView === "assignee"
                ? "点击“任务区”或“派发点位”的数量，从右侧查看对应明细。"
                : "按服务中心汇总派发人数、任务区、点位及完结进度。"}</p>
            </div>
            <div className="map-data-report__workload-heading-actions">
              <div aria-label="触客情况统计维度" className="map-data-report__workload-tabs" role="tablist">
                <button
                  aria-selected={workloadView === "assignee"}
                  className={workloadView === "assignee" ? "is-active" : undefined}
                  onClick={() => changeWorkloadView("assignee")}
                  role="tab"
                  type="button"
                >
                  个人触客情况
                </button>
                <button
                  aria-selected={workloadView === "service-center"}
                  className={workloadView === "service-center" ? "is-active" : undefined}
                  onClick={() => changeWorkloadView("service-center")}
                  role="tab"
                  type="button"
                >
                  服务中心触客情况
                </button>
              </div>
              <span className="panel-block__summary">
                {workloadView === "assignee"
                  ? `${formatNumber(metrics.assigneeCount)} 名被派人`
                  : `${formatNumber(report.serviceCenters.length)} 个服务中心`}
              </span>
            </div>
          </div>
          {workloadView === "assignee" ? (
            <>
              <div className="map-data-report__assignee-table-wrap">
                <table className="map-data-report__assignee-table">
              <thead>
                <tr>
                  <th>被派人</th>
                  <th>手机号码</th>
                  <th>所属服务中心</th>
                  <th>任务区</th>
                  <th>派发点位</th>
                  <th>完结点位</th>
                  <th>完成进度</th>
                </tr>
              </thead>
              <tbody>
                {visibleAssignees.map((row) => {
                  const expanded = detailDrawerView !== null && expandedAssigneeKey === row.key;
                  return (
                    <tr
                      aria-selected={expanded}
                      className={`map-data-report__assignee-row${expanded ? " is-expanded" : ""}`}
                      key={row.key}
                    >
                      <td>
                        <div className="map-data-report__person-cell">
                          <span className={`map-data-report__avatar is-tone-${avatarTone(row.name)}`}>{row.name.slice(0, 1)}</span>
                          <strong>{row.name}</strong>
                        </div>
                      </td>
                      <td>{row.phone}</td>
                      <td className="map-data-report__service-center-cell">{row.serviceCenter}</td>
                      <td>
                        <button
                          aria-label={`查看${row.name}的${formatNumber(row.taskAreas)}个任务区`}
                          className="map-data-report__detail-trigger"
                          onClick={() => openDetailDrawer(row.key, "tasks")}
                          type="button"
                        >
                          <strong>{formatNumber(row.taskAreas)}</strong><span>个</span>
                          <ChevronRight aria-hidden="true" size={14} />
                        </button>
                      </td>
                      <td>
                        <button
                          aria-label={`查看${row.name}的${formatNumber(row.dispatchedPoints)}个派发点位`}
                          className="map-data-report__detail-trigger"
                          onClick={() => openDetailDrawer(row.key, "points")}
                          type="button"
                        >
                          <strong>{formatNumber(row.dispatchedPoints)}</strong><span>个</span>
                          <ChevronRight aria-hidden="true" size={14} />
                        </button>
                      </td>
                      <td>{formatNumber(row.completedPoints)} 个</td>
                      <td>
                        <ProgressCell value={row.completionRate} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
                </table>
              </div>
              {assigneePageCount > 1 && (
                <nav aria-label="个人触客情况分页" className="map-data-report__pagination">
              <span>共 {formatNumber(report.assignees.length)} 人，每页 {ASSIGNEE_PAGE_SIZE} 人</span>
              <div className="map-data-report__pagination-controls">
                <button
                  aria-label="上一页"
                  disabled={safeAssigneePage === 1}
                  onClick={() => changeAssigneePage(safeAssigneePage - 1)}
                  type="button"
                >
                  ‹
                </button>
                {assigneePaginationItems.map((item) => typeof item === "number" ? (
                  <button
                    aria-current={item === safeAssigneePage ? "page" : undefined}
                    aria-label={`第 ${item} 页`}
                    className={item === safeAssigneePage ? "is-active" : undefined}
                    key={item}
                    onClick={() => changeAssigneePage(item)}
                    type="button"
                  >
                    {item}
                  </button>
                ) : (
                  <span aria-hidden="true" key={item}>…</span>
                ))}
                <button
                  aria-label="下一页"
                  disabled={safeAssigneePage === assigneePageCount}
                  onClick={() => changeAssigneePage(safeAssigneePage + 1)}
                  type="button"
                >
                  ›
                </button>
              </div>
                </nav>
              )}
              {report.assignees.length === 0 && <EmptyState text="当前地图还没有已派发任务。" />}
            </>
          ) : (
            <>
              <div className="map-data-report__assignee-table-wrap">
                <table className="map-data-report__assignee-table map-data-report__service-center-table">
                  <thead>
                    <tr>
                      <th>服务中心</th>
                      <th>派发总人数</th>
                      <th>总任务区</th>
                      <th>总点位数</th>
                      <th>完结任务区</th>
                      <th>完结点位</th>
                      <th>完成进度</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.serviceCenters.map((row) => (
                      <tr className="map-data-report__service-center-row" key={row.key}>
                        <td className="map-data-report__service-center-name"><strong>{row.name}</strong></td>
                        <td>{formatNumber(row.assigneeCount)} 人</td>
                        <td>{formatNumber(row.taskAreas)} 个</td>
                        <td>{formatNumber(row.dispatchedPoints)} 个</td>
                        <td>{formatNumber(row.completedTaskAreas)} 个</td>
                        <td>{formatNumber(row.completedPoints)} 个</td>
                        <td><ProgressCell value={row.completionRate} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.serviceCenters.length === 0 && <EmptyState text="当前地图还没有服务中心派发数据。" />}
            </>
          )}
        </section>

      </div>
      {selectedAssignee && detailDrawerView && (
        <div
          className="map-data-report__drawer-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDetailDrawer();
          }}
        >
          <aside
            aria-label={`${selectedAssignee.name}${detailDrawerView === "tasks" ? "任务区明细" : "派发点位明细"}`}
            aria-modal="true"
            className="map-data-report__drawer"
            role="dialog"
          >
            <header className="map-data-report__drawer-header">
              <div className="map-data-report__drawer-title">
                <h2>{detailDrawerView === "tasks" ? "任务区明细" : "派发点位明细"}</h2>
                <p>{selectedAssignee.name} · {selectedAssignee.phone} · {selectedAssignee.serviceCenter}</p>
              </div>
              <button
                aria-label="关闭明细抽屉"
                className="map-data-report__drawer-close"
                onClick={closeDetailDrawer}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </button>
            </header>

            <div className="map-data-report__drawer-summary">
              <span><b>{formatNumber(selectedAssignee.taskAreas)}</b> 个任务区</span>
              <span><b>{formatNumber(selectedAssignee.dispatchedPoints)}</b> 个派发点位</span>
              <span><b>{formatNumber(selectedAssignee.completedPoints)}</b> 个已完结</span>
            </div>

            <div className="map-data-report__drawer-body">
              {detailDrawerView === "tasks" ? (
                selectedAssigneeTasks.length > 0 ? (
                  <div className="map-data-report__drawer-table-wrap">
                    <table className="map-data-report__drawer-task-table">
                      <thead>
                        <tr>
                          <th>任务区</th>
                          <th>状态</th>
                          <th>派单人</th>
                          <th>点位进度</th>
                          <th>触客进度</th>
                          <th>创建时间</th>
                          <th aria-label="操作" />
                        </tr>
                      </thead>
                      <tbody>
                        {selectedAssigneeTasks.map((taskRow) => (
                          <tr key={taskRow.task.id}>
                            <td><strong>{taskRow.task.name}</strong></td>
                            <td><StatusBadge status={taskRow.status} /></td>
                            <td>{taskRow.task.createdByName || taskRow.task.createdByPhone || "—"}</td>
                            <td>
                              <span className="map-data-report__drawer-progress">
                                <b>{formatNumber(taskRow.completedPoints)} / {formatNumber(taskRow.totalPoints)}</b>
                                <em>{taskRow.completionRate}%</em>
                              </span>
                            </td>
                            <td>
                              <div className="map-data-report__drawer-visits">
                                {taskRow.visitSummary.length > 0
                                  ? taskRow.visitSummary.slice(0, 2).map((item) => (
                                    <span key={item.key}>{item.label}（{formatNumber(item.count)}）</span>
                                  ))
                                  : <em>暂无触客记录</em>}
                              </div>
                            </td>
                            <td>{formatDate(taskRow.task.createdAt)}</td>
                            <td>
                              <button
                                className="map-data-report__drawer-row-action"
                                onClick={() => {
                                  selectTask(taskRow.task.id);
                                  setDetailDrawerView("points");
                                }}
                                type="button"
                              >
                                查看点位<ChevronRight aria-hidden="true" size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <EmptyState text="该被派人暂无任务区明细。" />
              ) : (
                <div className="map-data-report__drawer-points">
                  {selectedAssigneeTasks.length > 0 && (
                    <label className="map-data-report__drawer-task-select">
                      <span>任务区</span>
                      <select
                        onChange={(event) => selectTask(event.target.value)}
                        value={selectedTaskRow?.task.id ?? ""}
                      >
                        {selectedAssigneeTasks.map((taskRow) => (
                          <option key={taskRow.task.id} value={taskRow.task.id}>
                            {taskRow.task.name}（{formatNumber(taskRow.totalPoints)} 个点位）
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {selectedTaskRow ? (
                    <TaskPointDetails
                      onLoadMore={() => setVisiblePointCounts((current) => ({
                        ...current,
                        [selectedTaskRow.task.id]: selectedVisibleCount + POINT_DETAIL_BATCH_SIZE,
                      }))}
                      points={selectedPointDetails}
                      visibleCount={selectedVisibleCount}
                    />
                  ) : <EmptyState text="该被派人暂无派发点位。" />}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}

async function fetchCompletedWifiRowsForDistrict(
  mapCard: DistrictMapCard,
  signal: AbortSignal,
): Promise<WifiMarkerRow[]> {
  const queryPlan = buildCompletedWifiQueryPlan(mapCard);
  let rows: WifiMarkerRow[] = [];
  const successfulStatuses = new Set<string>();
  let latestError: unknown;

  for (const scope of queryPlan) {
    try {
      const dataset = await fetchWifiMarkerDatasetFromDatabase(
        null,
        scope,
        undefined,
        { forceRefresh: true, signal },
      );
      successfulStatuses.add(scope.taskStatus);
      rows = mergeWifiMarkerRows(
        rows,
        filterWifiByMapCard(dataset.rows, mapCard),
      );
    } catch (error) {
      if (signal.aborted) throw error;
      latestError = error;
    }
  }

  if (successfulStatuses.size !== COMPLETED_WIFI_TASK_STATUSES.length) {
    throw latestError instanceof Error ? latestError : new Error("已完结点位查询失败");
  }
  return rows;
}

async function loadDepartmentDirectory(searchRegion: string): Promise<{
  hierarchy: DepartmentNode[];
  users: User[];
  failed: number;
}> {
  const districtName = searchRegion.replace(/(?:市|区|县)$/g, "");
  const county = districtName ? `${districtName}分公司` : "";
  const hierarchyRequest = fetchDepartmentHierarchy();
  const usersRequest = county
    ? fetchAllDistrictUsers(county)
    : Promise.resolve<User[]>([]);
  const [hierarchyResult, usersResult] = await Promise.allSettled([
    hierarchyRequest,
    usersRequest,
  ]);

  return {
    hierarchy: hierarchyResult.status === "fulfilled" ? hierarchyResult.value : [],
    users: usersResult.status === "fulfilled" ? usersResult.value : [],
    failed: Number(hierarchyResult.status === "rejected") + Number(usersResult.status === "rejected"),
  };
}

async function fetchAllDistrictUsers(county: string): Promise<User[]> {
  const pageSize = 200;
  const filter = { city: "遂宁分公司", county };
  const firstPage = await fetchUsersPage(1, pageSize, filter);
  const users = [...firstPage.users];
  const pageCount = Math.ceil(firstPage.total / pageSize);

  for (let startPage = 2; startPage <= pageCount; startPage += 4) {
    const pageNumbers = Array.from(
      { length: Math.min(4, pageCount - startPage + 1) },
      (_, index) => startPage + index,
    );
    const pages = await Promise.all(
      pageNumbers.map((pageNumber) => fetchUsersPage(pageNumber, pageSize, filter)),
    );
    for (const page of pages) users.push(...page.users);
  }

  return users;
}

export function applyCompletedWifiStatusSnapshot(
  wifiRows: WifiMarkerRow[],
  completedSnapshot: WifiMarkerRow[] | null,
): WifiMarkerRow[] {
  if (completedSnapshot === null) return wifiRows;

  const completedKeys = new Set(completedSnapshot.map(getWifiMarkerIdentityKey));
  const rowsWithoutStaleCompletion = wifiRows.map((row) => (
    normalizeWifiTaskStatus(row.task_status) === "已完结" &&
    !completedKeys.has(getWifiMarkerIdentityKey(row))
      ? { ...row, task_status: undefined }
      : row
  ));
  return mergeWifiMarkerRows(rowsWithoutStaleCompletion, completedSnapshot);
}

export function buildCompletedWifiQueryPlan(
  mapCard: DistrictMapCard,
): Array<{ city?: string; district?: string; taskStatus: string }> {
  const scopes = uniqueWifiScopeQueries([
    ...getWifiDatabaseScopeQueries(mapCard),
    ...getWifiDatabaseFallbackScopeQueries(mapCard),
  ]);
  return COMPLETED_WIFI_TASK_STATUSES.flatMap((taskStatus) => (
    scopes.map((scope) => ({ ...scope, taskStatus }))
  ));
}

function uniqueWifiScopeQueries(
  scopes: Array<{ city?: string; district?: string } | undefined>,
): Array<{ city?: string; district?: string }> {
  const seen = new Set<string>();
  return scopes.flatMap((scope) => {
    if (!scope) return [];
    const city = scope.city?.trim();
    const district = scope.district?.trim();
    const key = `${city ?? ""}\u0000${district ?? ""}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ city, district }];
  });
}

function MetricCard({
  label,
  value,
  note,
  tone,
  icon: MetricIcon,
  illustrationSrc,
}: {
  label: string;
  value: number;
  note: string;
  tone: "primary" | "success" | "danger" | "warning" | "neutral";
  icon: LucideIcon;
  illustrationSrc: string;
}) {
  return (
    <article className={`map-data-report__metric map-data-report__metric--${tone}`}>
      <img
        alt=""
        className="map-data-report__metric-illustration"
        src={illustrationSrc}
      />
      <div className="map-data-report__metric-head">
        <span className="map-data-report__metric-icon"><MetricIcon aria-hidden="true" size={20} /></span>
        <span>{label}</span>
      </div>
      <strong>{formatNumber(value)}</strong>
      <p>{note}</p>
    </article>
  );
}

function QualityItem({
  label,
  value,
  total,
  tone,
}: {
  label: string;
  value: number;
  total: number;
  tone: "primary" | "warning" | "danger";
}) {
  const percent = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className={`map-data-report__quality-item map-data-report__quality-item--${tone}`}>
      <div><span>{label}</span><strong>{formatNumber(value)} 个</strong></div>
      <div className="map-data-report__bar"><i style={{ width: `${percent}%` }} /></div>
      <p>占当前总点位 {percent}%</p>
    </div>
  );
}

function ProgressCell({ value }: { value: number }) {
  return (
    <div className="map-data-report__progress-cell">
      <div className="map-data-report__bar"><i style={{ width: `${value}%` }} /></div>
      <strong>{value}%</strong>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const tone = status === "已完结" ? "done" : status === "在途" ? "active" : status === "危险状态" ? "danger" : "pending";
  return <span className={`map-data-report__status map-data-report__status--${tone}`}>{status}</span>;
}

function EmptyState({ text }: { text: string }) {
  return <div className="map-data-report__empty">{text}</div>;
}

function TaskPointDetails({
  points,
  visibleCount,
  onLoadMore,
}: {
  points: TaskPointDetail[];
  visibleCount: number;
  onLoadMore: () => void;
}) {
  const visiblePoints = points.slice(0, visibleCount);
  const remainingCount = points.length - visiblePoints.length;
  return (
    <div className="map-data-report__point-panel">
      {visiblePoints.length > 0 ? (
        <div className="map-data-report__point-list">
          <div className="map-data-report__point-columns" aria-hidden="true">
            <span>点位 ID</span>
            <span>C 端质差</span>
            <span>WiFi 覆盖</span>
            <span>WiFi 时段</span>
            <span>运营商</span>
            <span>触客进度</span>
          </div>
          {visiblePoints.map((point) => (
            <div className="map-data-report__point-node" key={point.key}>
              <strong className="map-data-report__point-id">{point.id}</strong>
              <QualityValue value={point.cEndpointQuality} />
              <QualityValue value={point.wifiCoverageQuality} />
              <span className="map-data-report__point-period">{point.concentrationPeriod}</span>
              <strong className="map-data-report__operator-prefix">{point.operatorPrefix}</strong>
              <div className="map-data-report__point-visits">
                {point.visits.length > 0 ? point.visits.map((visit) => (
                  <span key={visit.key}>
                    {visit.label}
                    <VisitTime className="map-data-report__visit-time" value={visit.time} />
                  </span>
                )) : <em>暂无触客记录</em>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState text="该任务区暂无点位明细。" />
      )}
      {remainingCount > 0 && (
        <button
          className="map-data-report__load-more"
          onClick={(event) => {
            event.stopPropagation();
            onLoadMore();
          }}
          type="button"
        >
          继续加载 {formatNumber(Math.min(POINT_DETAIL_BATCH_SIZE, remainingCount))} 个
          <span>（剩余 {formatNumber(remainingCount)} 个）</span>
        </button>
      )}
    </div>
  );
}

export function buildTaskPointDetails(
  task: DrawingTask,
  wifiRowsById: Map<number, WifiMarkerRow>,
): TaskPointDetail[] {
  const pointCoordinates = new Map(task.pointCoords.map((point) => [point.id, point]));
  const orderedPointIds = Array.from(new Set([
    ...task.pointCoords.map((point) => point.id),
    ...task.pointIds,
  ]));
  const progressDetail = task.taskProgressDetail ?? {};
  return orderedPointIds.map((pointId) => {
    const wifiRow = wifiRowsById.get(pointId);
    const coordinate = pointCoordinates.get(pointId);
    const latitude = wifiRow?.latitude ?? coordinate?.lat ?? Number.NaN;
    const longitude = wifiRow?.longitude ?? coordinate?.lng ?? Number.NaN;
    const cEndpointQuality = getCEndpointQuality({ grid_id: wifiRow?.grid_id });
    const wifiCoverageQuality = getWifiCoverageQuality({ micro_grid_id: wifiRow?.micro_grid_id });
    const operatorPrefix = getWifiMarkerOperatorPrefix(wifiRow?.wifi_operator ?? "");
    const visits = Object.entries(progressDetail[String(pointId)] ?? {})
      .map(([visitCount, value]) => ({
        key: visitCount,
        visitCount,
        label: `${visitCount}：${formatProgressVisitStatus(visitStatusOf(value), pointId, wifiRow ? [wifiRow] : undefined)}`,
        time: visitTimeOf(value),
      }))
      .sort((left, right) => (
        visitOrder(left.visitCount) - visitOrder(right.visitCount) ||
        left.label.localeCompare(right.label, "zh-CN")
      ));

    return {
      key: `${pointId}:${wifiRow?.wifi_mac ?? ""}:${longitude}:${latitude}`,
      id: pointId,
      latitude,
      longitude,
      cEndpointQuality: cEndpointQuality === "poor" ? "差" : "无问题",
      wifiCoverageQuality: formatQualityLabel(wifiCoverageQuality),
      concentrationPeriod: wifiRow?.concentration_period?.trim() || "—",
      operatorPrefix: operatorPrefix || "—",
      visits,
    };
  });
}

async function loadProgressDetails(tasks: DrawingTask[]): Promise<{
  details: Record<string, TaskProgressDetail>;
  failed: number;
}> {
  const queue = [...tasks];
  const details: Record<string, TaskProgressDetail> = {};
  let failed = 0;
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length > 0) {
      const task = queue.shift();
      if (!task?.dbId) continue;
      try {
        details[task.id] = await fetchTaskProgressDetail(task.dbId, true);
      } catch {
        failed++;
      }
    }
  });
  await Promise.all(workers);
  return { details, failed };
}

function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

function formatDate(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return value || "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(timestamp));
}

function formatQualityLabel(
  quality: ReturnType<typeof getWifiCoverageQuality>,
): TaskPointDetail["wifiCoverageQuality"] {
  if (quality === "poor") return "差";
  if (quality === "good") return "良";
  if (quality === "excellent") return "优";
  return "—";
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

function QualityValue({ value }: { value: "差" | "良" | "优" | "无问题" | "—" }) {
  const tone = value === "差"
    ? "poor"
    : value === "良"
      ? "good"
      : value === "优" || value === "无问题"
        ? "normal"
        : "empty";
  return <span className={`map-data-report__quality-value is-${tone}`}>{value}</span>;
}

function avatarTone(value: string): number {
  let hash = 0;
  for (const character of value) hash = (hash + character.charCodeAt(0)) % 4;
  return hash + 1;
}
