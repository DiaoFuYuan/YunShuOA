import { useEffect, useMemo, useState } from "react";
import { Icon } from "../../../common/Icon";
import type { DrawingTask } from "../dispatch/TaskSelection";
import { getTaskDisplayStatus, formatProgressVisitStatus, type TaskPointProgress } from "../dispatch/TaskStatus";
import { fetchTaskProgressDetail, visitStatusOf, visitTimeOf, type TaskProgressDetail } from "../../Api/TaskListApi";
import { VisitTime } from "../dispatch/VisitTime";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import {
  fetchWifiPointOperators,
  type WifiPointOperator,
} from "../../Api/WifiDataApi";

/** 运营商 → A/B/C 徽标样式 */
const OPERATOR_BADGE: Record<string, { label: string; color: string }> = {
  "电信": { label: "A", color: "#3b82f6" },
  "联通": { label: "B", color: "#ef4444" },
  "移动": { label: "C", color: "#22c55e" },
};

type TaskDispatchDetailDrawerProps = {
  task: DrawingTask;
  onClose: () => void;
  pointProgress: TaskPointProgress;
  onLocateTask: (taskId: string) => void;
  onLocatePoint?: (lat: number, lng: number) => void;
  wifiRows?: WifiMarkerRow[];
};

const STATUS_PILL: Record<string, string> = {
  "已完结": "pill-done",
  "在途": "pill-active",
  "待处理": "pill-pending",
  "危险状态": "pill-danger",
};

export function TaskDispatchDetailDrawer({
  task,
  onClose,
  pointProgress,
  onLocateTask,
  onLocatePoint,
  wifiRows,
}: TaskDispatchDetailDrawerProps) {
  const statusLabel = getTaskDisplayStatus(task);
  const pct = Math.max(0, Math.min(100, pointProgress.percent));
  const [detail, setDetail] = useState<TaskProgressDetail | null>(null);
  const [loading, setLoading] = useState(task.dbId !== null);
  const [error, setError] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const [expandedPoints, setExpandedPoints] = useState<Set<number>>(new Set());

  // 任务点位 ID 集合（去重 + 稳定 key，避免数组引用变化反复请求）
  const pointIdsKey = useMemo(
    () => Array.from(new Set(task.pointCoords.map((p) => p.id))).join(","),
    [task.pointCoords],
  );

  // 后端补查结果：点位可能跨区县，本地只加载了当前区县的点位集合
  const [remoteOperators, setRemoteOperators] = useState<WifiPointOperator[]>([]);
  const [missingPointIds, setMissingPointIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    let active = true;
    setRemoteOperators([]);
    setMissingPointIds(new Set());
    const ids = pointIdsKey
      ? pointIdsKey.split(",").map((value) => Number(value)).filter((id) => id > 0)
      : [];
    if (ids.length === 0) return;

    fetchWifiPointOperators(ids)
      .then((result) => {
        if (!active) return;
        setRemoteOperators(Array.from(result.operators.values()));
        setMissingPointIds(new Set(result.missingIds));
      })
      .catch((error) => {
        // 补查失败不影响抽屉主流程，退回只用本地已加载点位
        console.warn("点位运营商补查失败", error);
      });

    return () => { active = false; };
  }, [pointIdsKey]);

  // 建立点位 ID → 运营商标识的映射（本地已加载点位 + 后端补查结果）
  const operatorLabel = useMemo(() => {
    const map = new Map<number, { label: string; color: string }>();
    const put = (id: number | undefined, raw: string | null | undefined) => {
      if (id === undefined) return;
      const op = (raw ?? "").trim();
      map.set(id, OPERATOR_BADGE[op] ?? { label: op.slice(0, 1) || "?", color: "#6b7280" });
    };
    for (const row of wifiRows ?? []) put(row.id, row.wifi_operator);
    // 后端结果优先，但运营商为空时保留本地值，避免把已知的 A/B 覆盖成 "?"
    for (const item of remoteOperators) {
      if (!item.operator) continue;
      put(item.id, item.operator);
    }
    return map;
  }, [remoteOperators, wifiRows]);

  useEffect(() => {
    let ok = true;
    setDetail(null);
    setError(false);
    if (task.dbId != null) {
      setLoading(true);
      // 列表中的 taskProgressDetail 只有状态，不能据此跳过带时间的查询。
      fetchTaskProgressDetail(task.dbId, true)
        .then((d) => { if (ok) setDetail(d); })
        .catch(() => { if (ok) setError(true); })
        .finally(() => { if (ok) setLoading(false); });
    } else {
      setDetail(task.taskProgressDetail ?? null);
      setLoading(false);
    }
    return () => { ok = false; };
  }, [task.dbId, task.taskProgressDetail, retryVersion]);

  useEffect(() => { setExpandedPoints(new Set()); }, [task.id]);

  return (
    <>
      <div className="tdd-overlay" onClick={onClose} />
      <aside className="tdd-panel">
        {/* ── Header ── */}
        <div className="tdd-header">
          <span className={`tdd-pill ${STATUS_PILL[statusLabel] ?? ""}`}>{statusLabel}</span>
          <h2 className="tdd-title">{task.name}</h2>
          <button className="tdd-close" onClick={onClose}><Icon name="x" size={15} /></button>
        </div>

        {/* ── Body ── */}
        <div className="tdd-body">

          {/* 创建信息 */}
          <section className="tdd-block">
            <div className="tdd-block__head">
              <h3>创建信息</h3>
            </div>
            <div className="tdd-grid tdd-grid--2col">
              <div className="tdd-kv"><label>创建人姓名</label><span>{task.createdByName || "—"}</span></div>
              <div className="tdd-kv"><label>电话号码</label><span>{task.createdByPhone || "—"}</span></div>
            </div>
          </section>

          {/* 任务区概况 */}
          <section className="tdd-block">
            <div className="tdd-block__head">
              <h3>任务区概况</h3>
              <span className="tdd-block__badge">
                {pointProgress.completed}/{pointProgress.total} 已完成
              </span>
            </div>
            <div className="tdd-bar"><span style={{ width: `${pct}%` }} /></div>

            <div className="tdd-grid tdd-grid--2col">
              <div className="tdd-kv"><label>点位总数</label><span>{task.pointCount} 个</span></div>
              <div className="tdd-kv"><label>完成进度</label><span>{pct}%</span></div>
              <div className="tdd-kv"><label>创建时间</label><span>{fmt(task.createdAt)}</span></div>
              <div className="tdd-kv"><label>完成时间</label><span>{fmtOr(task.finishedAt, "—")}</span></div>
            </div>

            <div className="tdd-divider" />

            <div className="tdd-grid tdd-grid--2col">
              <div className="tdd-kv"><label>派发对象</label><span>{task.dispatchedTo || "—"}</span></div>
              <div className="tdd-kv"><label>联系电话</label><span>{task.dispatchedPhone || "—"}</span></div>
              <div className="tdd-kv tdd-kv--full"><label>服务中心</label><span>{task.dispatchedServiceCenter || "—"}</span></div>
            </div>
          </section>

          {/* 点位触客进度 */}
          <section className="tdd-block">
            <div className="tdd-block__head">
              <h3>点位触客进度</h3>
              <span className="tdd-block__badge">{task.pointCoords.length} 个点位</span>
            </div>

            {loading ? (
              <p className="tdd-empty">加载中…</p>
            ) : error ? (
              <p className="tdd-empty" role="alert">
                触客记录加载失败，<button className="tdd-retry" type="button" onClick={() => setRetryVersion((value) => value + 1)}>重新加载</button>
              </p>
            ) : detail && task.pointCoords.length > 0 ? (
              <ul className="tdd-points">
                {task.pointCoords.map((p) => {
                  const visits = detail[String(p.id)];
                  const hasVisits = visits && Object.keys(visits).length > 0;
                  const isCompleted = visits && Object.values(visits).some((v) => visitStatusOf(v) === "已完成");
                  const expanded = expandedPoints.has(p.id);
                  const toggle = () => setExpandedPoints((prev) => {
                    const next = new Set(prev);
                    next.has(p.id) ? next.delete(p.id) : next.add(p.id);
                    return next;
                  });
                  const op = operatorLabel.get(p.id);
                  return (
                    <li key={p.id} className={`tdd-point${expanded ? " is-expanded" : ""}`}>
                      <div className="tdd-point__header">
                        <button
                          className="tdd-point__id"
                          onClick={() => onLocatePoint?.(p.lat, p.lng)}
                          type="button"
                          title="定位到此点位"
                        >
                          #{p.id}
                        </button>
                        {isCompleted && <span className="tdd-point__done">已完成</span>}
                        {op && <span className="tdd-point__op" style={{ color: op.color, borderColor: op.color, border: `1px solid ${op.color}20`, background: `${op.color}10` }}>{op.label}</span>}
                        {!op && missingPointIds.has(p.id) && (
                          <span
                            className="tdd-point__missing"
                            title="该点位在WiFi数据中已不存在（点位ID已变化，无法显示运营商），建议重新派单"
                          >
                            点位失效
                          </span>
                        )}
                        <span className="tdd-point__summary">
                          {hasVisits
                            ? `${Object.keys(visits!).length} 条记录`
                            : "暂无记录"}
                        </span>
                        <button className="tdd-point__toggle" onClick={toggle} type="button"
                          aria-label={expanded ? "收起" : "展开"}>
                          <Icon name="chevron" size={12} />
                        </button>
                      </div>
                      {expanded && (
                        <span className="tdd-point__tags">
                          {hasVisits
                            ? Object.entries(visits!).map(([k, v]) => (
                                <span key={k} className="tdd-tag tdd-tag--visit">
                                  <span>{k}：{formatProgressVisitStatus(visitStatusOf(v), p.id, wifiRows)}</span>
                                  <VisitTime className="tdd-tag__time" value={visitTimeOf(v)} />
                                </span>
                              ))
                            : <span className="tdd-tag tdd-tag--muted">暂无触客记录</span>}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="tdd-empty">暂无触客记录</p>
            )}
          </section>
        </div>

        {/* ── Footer ── */}
        <div className="tdd-footer">
          <button className="tdd-btn" onClick={() => onLocateTask(task.id)}>
            <Icon name="map" size={14} /> 定位任务
          </button>
        </div>
      </aside>
    </>
  );
}

function fmt(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v || "—";
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
function fmtOr(v: string | null | undefined, fallback: string): string {
  return v ? fmt(v) : fallback;
}
