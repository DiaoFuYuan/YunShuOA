import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Search } from "lucide-react";
import {
  fetchScDatasummaryYwPage,
  fetchScServiceDatasummaryYwPage,
  fetchScServiceVillageDatasummaryYwPage,
  type ScDatasummaryYwMetrics,
  type ScDatasummaryYwRow,
  type ScServiceDatasummaryYwRow,
  type ScServiceVillageDatasummaryYwRow,
} from "../Api/Api";
import { DataAdminPagination } from "../../common/DataAdminPagination";
import {
  exportDistrictSummaryFull,
  exportServiceCenterSummaryFull,
  exportVillageSummaryFull,
} from "./export";
import "./styles.css";
import { OperationDashboard, type OperationScope } from "./dashboard";
import {
  EMPTY_DASHBOARD_FILTERS,
  type DashboardFilters,
} from "./dashboard/aggregate";

const DISTRICT_PAGE_SIZE = 20;
const DEFAULT_PAGE_SIZE = 20;
const REFRESH_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 15_000;
const DISTRICT_LOADING_ROWS = ["射洪县", "安居区", "大英县", "船山区", "蓬溪县", "全市"];
const DISTRICT_FILTERS = ["", "射洪县", "安居区", "大英县", "船山区", "蓬溪县"] as const;

type DistrictFilter = typeof DISTRICT_FILTERS[number];

type OperationDataProps = {
  currentUserDepartment?: string | null;
  currentUserIdentity?: string | null;
};

type SummaryPageQuery = {
  page_num: number;
  page_size: number;
  district?: string;
  keyword?: string;
  begin_time?: string;
  end_time?: string;
};

type DetailQueryFilters = {
  district: DistrictFilter;
  keyword: string;
  beginTime: string;
  endTime: string;
};

const EMPTY_FILTERS: DetailQueryFilters = {
  district: "",
  keyword: "",
  beginTime: "",
  endTime: "",
};

type TimestampedRow = {
  updated_at: string | null;
};

type FetchSummaryPage<T> = (
  query: SummaryPageQuery,
  options?: { signal?: AbortSignal },
) => Promise<{ rows: T[]; total: number }>;

type SummaryPageState<T> = {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  loading: boolean;
  error: string;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  retry: () => void;
};

export function OperationData(_props: OperationDataProps) {
  const [scope, setScope] = useState<OperationScope>("scenario");
  const [filters, setFilters] = useState<DashboardFilters>(
    EMPTY_DASHBOARD_FILTERS,
  );

  const handleFilterChange = useCallback((next: Partial<DashboardFilters>) => {
    setFilters((current) => ({ ...current, ...next }));
  }, []);

  return (
    <section className="operation-data">
      <OperationDashboard
        filters={filters}
        onFilterChange={handleFilterChange}
        onScopeChange={setScope}
        scope={scope}
      />

      {scope === "scenario" ? (
        <>
          <DistrictSummarySection />
          <ServiceCenterSummarySection />
          <VillageSummarySection />
        </>
      ) : null}
    </section>
  );
}

function DistrictSummarySection() {
  const [filters, setFilters] = useState<DetailQueryFilters>(EMPTY_FILTERS);
  const state = useSummaryPage(
    fetchScDatasummaryYwPage,
    DISTRICT_PAGE_SIZE,
    filters,
  );
  const applyFilters = (nextFilters: DetailQueryFilters) => {
    state.setPage(1);
    setFilters(nextFilters);
  };

  return (
    <SummarySection
      action={<SummaryExportButton onExport={exportDistrictSummaryFull} />}
      description="汇总射洪、安居、大英、船山、蓬溪及全市的派单、质差、打卡与办理结果。"
      title="区县运营数据汇总"
    >
      <DistrictSummaryTable
        beginTime={filters.beginTime}
        controls={(
          <DateRangeControls
            beginTime={filters.beginTime}
            endTime={filters.endTime}
            label="区县汇总统计区间"
            onChange={(range) => applyFilters({ ...filters, ...range })}
          />
        )}
        endTime={filters.endTime}
        state={state}
      />
    </SummarySection>
  );
}

function ServiceCenterSummarySection() {
  const [filters, setFilters] = useState<DetailQueryFilters>(EMPTY_FILTERS);
  const state = useSummaryPage(fetchScServiceDatasummaryYwPage, DEFAULT_PAGE_SIZE, filters);
  const applyFilters = (nextFilters: DetailQueryFilters) => {
    state.setPage(1);
    setFilters(nextFilters);
  };
  return (
    <SummarySection
      action={<SummaryExportButton onExport={exportServiceCenterSummaryFull} />}
      description="按区县和服务中心查看运营指标，可使用区县按钮筛选，并通过分页浏览全部服务中心。"
      title="服务中心运营数据汇总"
    >
      <ServiceCenterSummaryTable
        beginTime={filters.beginTime}
        controls={(

          <DetailTableControls
            filters={filters}
            label="服务中心汇总查询条件"
            onChange={applyFilters}
            searchPlaceholder="搜索区县或服务中心"
          />
        )}
        endTime={filters.endTime}
        state={state}
      />
    </SummarySection>
  );
}

function VillageSummarySection() {
  const [filters, setFilters] = useState<DetailQueryFilters>(EMPTY_FILTERS);
  const state = useSummaryPage(fetchScServiceVillageDatasummaryYwPage, DEFAULT_PAGE_SIZE, filters);
  const applyFilters = (nextFilters: DetailQueryFilters) => {
    state.setPage(1);
    setFilters(nextFilters);
  };
  return (
    <SummarySection
      action={<SummaryExportButton onExport={exportVillageSummaryFull} />}
      description="下钻到自然村 ID 查看点位运营指标，可按区县筛选并分页查看自然村明细。"
      title="自然村运营数据汇总"
    >
      <VillageSummaryTable
        beginTime={filters.beginTime}
        controls={(

          <DetailTableControls
            filters={filters}
            label="自然村汇总查询条件"
            onChange={applyFilters}
            searchPlaceholder="搜索区县、服务中心或自然村ID"
          />
        )}
        endTime={filters.endTime}
        state={state}
      />
    </SummarySection>
  );
}

function DateRangeControls({
  beginTime,
  endTime,
  label,
  onChange,
}: {
  beginTime: string;
  endTime: string;
  label: string;
  onChange: (range: { beginTime: string; endTime: string }) => void;
}) {
  const hasRange = Boolean(beginTime || endTime);

  return (
    <div aria-label={label} className="operation-date-range" role="group">
      <label>
        <span>开始日期</span>
        <input
          max={endTime || undefined}
          onChange={(event) =>
            onChange({ beginTime: event.target.value, endTime })
          }
          type="date"
          value={beginTime}
        />
      </label>
      <span aria-hidden="true" className="operation-date-range__separator">至</span>
      <label>
        <span>结束日期</span>
        <input
          min={beginTime || undefined}
          onChange={(event) =>
            onChange({ beginTime, endTime: event.target.value })
          }
          type="date"
          value={endTime}
        />
      </label>
      {hasRange ? (
        <button
          className="operation-tool-button"
          onClick={() => onChange({ beginTime: "", endTime: "" })}
          type="button"
        >
          清除
        </button>
      ) : null}
    </div>
  );
}

function DetailTableControls({
  filters,
  label,
  onChange,
  searchPlaceholder,
}: {
  filters: DetailQueryFilters;
  label: string;
  onChange: (filters: DetailQueryFilters) => void;
  searchPlaceholder: string;
}) {
  const [keywordInput, setKeywordInput] = useState(filters.keyword);

  const applyKeyword = () => {
    onChange({ ...filters, keyword: keywordInput.trim() });
  };

  return (
    <div aria-label={label} className="operation-table-controls">
      <DistrictFilterSelect
        district={filters.district}
        label={`${label}区县筛选`}
        onChange={(district) => onChange({ ...filters, district })}
      />
      <DateRangeControls
        beginTime={filters.beginTime}
        endTime={filters.endTime}
        label={`${label}统计区间`}
        onChange={(range) => onChange({ ...filters, ...range })}
      />
      <form
        className="operation-search-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          applyKeyword();
        }}
      >
        <input
          aria-label={searchPlaceholder}
          onChange={(event) => setKeywordInput(event.target.value)}
          placeholder={searchPlaceholder}
          value={keywordInput}
        />
        <button
          className={`operation-tool-button${filters.keyword ? " has-value" : ""}`}
          type="submit"
        >
          <Search aria-hidden="true" size={15} />
          查询
        </button>
      </form>
    </div>
  );
}

function SummarySection({
  action,
  children,
  description,
  title,
}: {
  action?: React.ReactNode;
  children: React.ReactNode;
  description: string;
  title: string;
}) {
  return (
    <section className="operation-summary-section">
      <header className="operation-summary-heading">
        <div className="operation-summary-heading__text">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {action ? <div className="operation-summary-heading__action">{action}</div> : null}
      </header>
      {children}
    </section>
  );
}

/**
 * 汇总表「导出全部」按钮：导出全表数据（不受页面筛选影响，也不只是当前页）。
 */
function SummaryExportButton({ onExport }: { onExport: () => Promise<number> }) {
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  // 导出结果提示 5 秒后自动消失，避免长期占用标题栏空间。
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 5000);
    return () => window.clearTimeout(timer);
  }, [result]);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setResult(null);
    try {
      const count = await onExport();
      setResult({ tone: "success", text: `已导出 ${count} 条` });
    } catch (exportError: unknown) {
      const message = exportError instanceof Error ? exportError.message : "导出失败";
      setResult({ tone: "error", text: message });
    } finally {
      setExporting(false);
    }
  };

  return (
    <span className="operation-export">
      <button
        className="operation-tool-button"
        disabled={exporting}
        onClick={() => void handleExport()}
        title="导出全表数据（不受当前筛选和分页影响）"
        type="button"
      >
        <Download aria-hidden="true" size={15} />
        {exporting ? "导出中…" : "导出全部"}
      </button>
      {result ? (
        <em className={`operation-export-result is-${result.tone}`} role="status">
          {result.text}
        </em>
      ) : null}
    </span>
  );
}

function DistrictFilterSelect({
  district,
  label,
  onChange,
}: {
  district: DistrictFilter;
  label: string;
  onChange: (district: DistrictFilter) => void;
}) {
  return (
    <label className="operation-district-select">
      <span>区县</span>
      <select
        aria-label={label}
        onChange={(event) => onChange(event.target.value as DistrictFilter)}
        value={district}
      >
        {DISTRICT_FILTERS.map((option) => (
          <option key={option || "all"} value={option}>
            {option || "全部"}
          </option>
        ))}
      </select>
    </label>
  );
}

function DistrictSummaryTable({
  beginTime,
  controls,
  endTime,
  state,
}: {
  beginTime: string;
  controls: React.ReactNode;
  endTime: string;
  state: SummaryPageState<ScDatasummaryYwRow>;
}) {
  return (
    <SummaryPanel state={state}>
      <table className="operation-summary-table operation-summary-table--district">
        <SummaryCaption beginTime={beginTime} controls={controls} endTime={endTime} error={state.error} rows={state.rows} />
        <thead>
          <tr>
            <th>区县</th>
            <MetricHeaders />
          </tr>
        </thead>
        <tbody>
          <SummaryBody columnCount={10} loadingLabels={DISTRICT_LOADING_ROWS} state={state}>
            {state.rows.map((row) => (
              <tr className={row.district === "全市" ? "is-total" : ""} key={row.id}>
                <th scope="row">{row.district}</th>
                <MetricCells row={row} />
              </tr>
            ))}
          </SummaryBody>
        </tbody>
      </table>
    </SummaryPanel>
  );
}

function ServiceCenterSummaryTable({
  beginTime,
  controls,
  endTime,
  state,
}: {
  beginTime: string;
  controls: React.ReactNode;
  endTime: string;
  state: SummaryPageState<ScServiceDatasummaryYwRow>;
}) {
  return (
    <SummaryPanel paginated state={state}>
      <table className="operation-summary-table operation-summary-table--service">
        <SummaryCaption beginTime={beginTime} controls={controls} endTime={endTime} error={state.error} rows={state.rows} />
        <thead>
          <tr>
            <th>区县</th>
            <th className="operation-dimension-column">服务中心</th>
            <MetricHeaders />
          </tr>
        </thead>
        <tbody>
          <SummaryBody columnCount={11} state={state}>
            {state.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">{row.district}</th>
                <td className="operation-dimension-cell" title={row.service_center}>{row.service_center}</td>
                <MetricCells row={row} />
              </tr>
            ))}
          </SummaryBody>
        </tbody>
      </table>
    </SummaryPanel>
  );
}

function VillageSummaryTable({
  beginTime,
  controls,
  endTime,
  state,
}: {
  beginTime: string;
  controls: React.ReactNode;
  endTime: string;
  state: SummaryPageState<ScServiceVillageDatasummaryYwRow>;
}) {
  return (
    <SummaryPanel paginated state={state}>
      <table className="operation-summary-table operation-summary-table--village">
        <SummaryCaption beginTime={beginTime} controls={controls} endTime={endTime} error={state.error} rows={state.rows} />
        <thead>
          <tr>
            <th>区县</th>
            <th className="operation-dimension-column">服务中心</th>
            <th className="operation-village-column">自然村ID</th>
            <MetricHeaders />
          </tr>
        </thead>
        <tbody>
          <SummaryBody columnCount={12} state={state}>
            {state.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">{row.district}</th>
                <td className="operation-dimension-cell" title={row.service_center}>{row.service_center}</td>
                <td className="operation-village-cell" title={row.village_id}>{row.village_id}</td>
                <MetricCells row={row} />
              </tr>
            ))}
          </SummaryBody>
        </tbody>
      </table>
    </SummaryPanel>
  );
}

function SummaryPanel<T extends TimestampedRow>({
  children,
  paginated = false,
  state,
}: {
  children: React.ReactNode;
  paginated?: boolean;
  state: SummaryPageState<T>;
}) {
  return (
    <section className="operation-summary-panel" aria-busy={state.loading}>
      <div className="operation-summary-table-scroll">{children}</div>
      {paginated ? (
        <DataAdminPagination
          currentPage={state.page}
          disabled={state.loading}
          onPageChange={state.setPage}
          onPageSizeChange={state.setPageSize}
          pageCount={state.pageCount}
          pageSize={state.pageSize}
          pageSizeOptions={[20, 50, 100]}
          total={state.total}
        />
      ) : null}
    </section>
  );
}

function SummaryCaption<T extends TimestampedRow>({
  beginTime,
  controls,
  endTime,
  error,
  rows,
}: {
  beginTime?: string;
  controls?: React.ReactNode;
  endTime?: string;
  error: string;
  rows: T[];
}) {
  const updatedAt = useMemo(() => getLatestUpdatedAt(rows), [rows]);
  const rangeText =
    beginTime || endTime
      ? `统计区间：${beginTime || "不限"} ~ ${endTime || "不限"}`
      : null;
  return (
    <caption>
      <span className="operation-table-caption">
        <span>{controls}</span>
        <span>
          {rangeText ??
            (updatedAt
              ? `数据截至 ${formatUpdatedAt(updatedAt)}`
              : "后台每 30 秒更新一次")}
          {error && rows.length > 0 ? <em>本次自动刷新失败，将继续重试</em> : null}
        </span>
      </span>
    </caption>
  );
}

function SummaryBody<T extends TimestampedRow>({
  children,
  columnCount,
  loadingLabels,
  state,
}: {
  children: React.ReactNode;
  columnCount: number;
  loadingLabels?: string[];
  state: SummaryPageState<T>;
}) {
  if (state.error && state.rows.length === 0 && !state.loading) {
    return (
      <tr className="operation-table-state is-error">
        <td colSpan={columnCount}>
          <span>数据加载失败：{state.error}</span>
          <button onClick={state.retry} type="button">重新加载</button>
        </td>
      </tr>
    );
  }

  if (state.loading && state.rows.length === 0) {
    return (
      <>
        {(loadingLabels ?? Array.from({ length: 5 }, () => "")).map((label, index) => (
          <LoadingRow columnCount={columnCount} key={`${label}-${index}`} label={label} />
        ))}
      </>
    );
  }

  if (state.rows.length === 0) {
    return (
      <tr className="operation-table-state">
        <td colSpan={columnCount}>暂无数据</td>
      </tr>
    );
  }

  return <>{children}</>;
}

function MetricHeaders() {
  return (
    <>
      <th>派单量</th>
      <th>A类派单</th>
      <th>其中A类质差</th>
      <th>B类派单</th>
      <th>其中B类质差</th>
      <th>已打卡量</th>
      <th>蓄水量</th>
      <th>弃降量</th>
      <th>现场办结量</th>
    </>
  );
}

function MetricCells({ row }: { row: ScDatasummaryYwMetrics }) {
  return (
    <>
      <td>{row.dispatch_count}</td>
      <td>{row.dispatch_a_count}</td>
      <td>{row.dispatch_a_poor_count}</td>
      <td>{row.dispatch_b_count}</td>
      <td>{row.dispatch_b_poor_count}</td>
      <td>{row.checkin_count}</td>
      <td>{row.storage_count}</td>
      <td>{row.abandon_count}</td>
      <td>{row.onsite_done_count}</td>
    </>
  );
}

function LoadingRow({ columnCount, label }: { columnCount: number; label: string }) {
  return (
    <tr className="is-loading">
      {Array.from({ length: columnCount }, (_, index) => (
        index === 0
          ? <th key={index} scope="row">{label || <span />}</th>
          : <td key={index}><span /></td>
      ))}
    </tr>
  );
}

function useSummaryPage<T extends TimestampedRow>(
  fetchPage: FetchSummaryPage<T>,
  initialPageSize: number,
  filters: Partial<DetailQueryFilters> = {},
): SummaryPageState<T> {
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const requestInFlight = useRef(false);
  const district = filters.district ?? "";
  const keyword = filters.keyword ?? "";
  const beginTime = filters.beginTime ?? "";
  const endTime = filters.endTime ?? "";

  useEffect(() => {
    let active = true;
    let currentController: AbortController | null = null;

    async function loadPage(showLoading: boolean) {
      if (requestInFlight.current) return;
      requestInFlight.current = true;
      currentController = new AbortController();
      const timeoutId = window.setTimeout(() => currentController?.abort(), REQUEST_TIMEOUT_MS);
      if (showLoading) {
        setRows([]);
        setLoading(true);
      }

      try {
        const result = await fetchPage(
          {
            page_num: page,
            page_size: pageSize,
            ...(district ? { district } : {}),
            ...(keyword ? { keyword } : {}),
            ...(beginTime ? { begin_time: beginTime } : {}),
            ...(endTime ? { end_time: endTime } : {}),
          },
          { signal: currentController.signal },
        );
        if (!active) return;
        setRows(result.rows);
        setTotal(result.total);
        setError("");
      } catch (requestError: unknown) {
        if (!active) return;
        const message = requestError instanceof Error ? requestError.message : "查询运营数据汇总失败";
        setError(currentController.signal.aborted ? "运营数据汇总接口响应超时" : message);
      } finally {
        window.clearTimeout(timeoutId);
        requestInFlight.current = false;
        if (active && showLoading) setLoading(false);
      }
    }

    void loadPage(true);
    const intervalId = window.setInterval(() => void loadPage(false), REFRESH_INTERVAL_MS);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      currentController?.abort();
      requestInFlight.current = false;
    };
  }, [beginTime, district, endTime, fetchPage, keyword, page, pageSize, retryKey]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return {
    rows,
    total,
    page,
    pageSize,
    pageCount,
    loading,
    error,
    setPage,
    setPageSize: (nextPageSize) => {
      setPage(1);
      setPageSizeState(nextPageSize);
    },
    retry: () => setRetryKey((key) => key + 1),
  };
}

function getLatestUpdatedAt(rows: TimestampedRow[]): string | null {
  const updateTimes = rows
    .map((row) => row.updated_at)
    .filter((value): value is string => Boolean(value))
    .sort();
  return updateTimes[updateTimes.length - 1] ?? null;
}

function formatUpdatedAt(value: string): string {
  return value.replace("T", " ").slice(0, 16);
}
