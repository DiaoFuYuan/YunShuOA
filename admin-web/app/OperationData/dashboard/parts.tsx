import type { ReactNode } from "react";
import { DASHBOARD_DISTRICTS, type DashboardFilters } from "./aggregate";

/** 分段切换控件（口径 / 单元共用，样式保持完全一致） */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string; count?: number }>;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div aria-label={label} className="operation-segmented" role="tablist">
      {options.map((option) => (
        <button
          aria-selected={value === option.value}
          className={value === option.value ? "is-active" : ""}
          key={option.value}
          onClick={() => onChange(option.value)}
          role="tab"
          type="button"
        >
          {option.label}
          {typeof option.count === "number" ? (
            <em>{formatCount(option.count)}</em>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** 顶部工具条筛选区：统计区间 + 区县 */
export function DashboardFilters({
  filters,
  onChange,
}: {
  filters: DashboardFilters;
  onChange: (next: Partial<DashboardFilters>) => void;
}) {
  const hasRange = Boolean(filters.beginTime || filters.endTime || filters.district);

  return (
    <div className="operation-toolbar__filters">
      <label className="operation-filter-field">
        <input
          aria-label="开始日期"
          max={filters.endTime || undefined}
          onChange={(event) => onChange({ beginTime: event.target.value })}
          type="date"
          value={filters.beginTime}
        />
      </label>
      <span aria-hidden="true" className="operation-filter-sep">~</span>
      <label className="operation-filter-field">
        <input
          aria-label="结束日期"
          min={filters.beginTime || undefined}
          onChange={(event) => onChange({ endTime: event.target.value })}
          type="date"
          value={filters.endTime}
        />
      </label>
      <label className="operation-filter-field">
        <select
          aria-label="区县"
          onChange={(event) => onChange({ district: event.target.value })}
          value={filters.district}
        >
          <option value="">全部区县</option>
          {DASHBOARD_DISTRICTS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      </label>
      {hasRange ? (
        <button
          className="operation-filter-clear"
          onClick={() => onChange({ beginTime: "", endTime: "", district: "" })}
          type="button"
        >
          重置
        </button>
      ) : null}
    </div>
  );
}

/** 关键指标卡片 */
export function KpiCard({
  label,
  value,
  hint,
  tone = "blue",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "blue" | "green" | "orange" | "red" | "purple" | "cyan";
}) {
  return (
    <div className="operation-kpi">
      <span className="operation-kpi__label">{label}</span>
      <strong
        className={`operation-kpi__value${tone === "blue" ? "" : ` is-${tone}`}`}
      >
        {value}
      </strong>
      {hint ? <em className="operation-kpi__hint">{hint}</em> : null}
    </div>
  );
}

/** 图表卡片 */
export function ChartCard({
  title,
  subtitle,
  action,
  className = "",
  children,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`operation-chart-card ${className}`.trim()}>
      <header className="operation-chart-card__head">
        <h3>{title}</h3>
        {subtitle ? <p>{subtitle}</p> : null}
        {action ? <div className="operation-chart-card__action">{action}</div> : null}
      </header>
      <div className="operation-chart-card__body">{children}</div>
    </section>
  );
}

/** 看板加载 / 错误提示条 */
export function DashboardState({
  loading,
  error,
}: {
  loading: boolean;
  error: string;
}) {
  if (error) {
    return (
      <div className="operation-dashboard-state is-error" role="alert">
        {error}
      </div>
    );
  }
  if (loading) {
    return (
      <div className="operation-dashboard-state" role="status">
        加载中…
      </div>
    );
  }
  return null;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export function formatRate(value: number): string {
  return `${value.toFixed(1)}%`;
}
