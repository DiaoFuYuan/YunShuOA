import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchNonScenarioBranchStats,
  fetchNonScenarioDailyStats,
  fetchScenarioDailyStats,
  type NonScenarioBranchRow,
  type NonScenarioDailyRow,
  type ScenarioDailyRow,
} from "../../Api/ScOperationStatsApi";
import { fetchScDatasummaryYwPage, type ScDatasummaryYwRow } from "../../Api/ScDatasummaryYwApi";
import {
  fetchScServiceDatasummaryYwPage,
  type ScServiceDatasummaryYwRow,
} from "../../Api/ScServiceDatasummaryYwApi";
import type { DashboardFilters } from "./aggregate";

const DASHBOARD_REFRESH_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const SERVICE_CENTER_PAGE_SIZE = 500;

type AsyncState<T> = {
  data: T;
  loading: boolean;
  error: string;
};

function useScopedRequest<T>(
  empty: T,
  load: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): AsyncState<T> {
  const [data, setData] = useState<T>(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    const run = async (showLoading: boolean) => {
      controller?.abort();
      controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller?.abort(),
        REQUEST_TIMEOUT_MS,
      );
      if (showLoading) setLoading(true);
      try {
        const result = await loadRef.current(controller.signal);
        if (!active) return;
        setData(result);
        setError("");
      } catch (requestError: unknown) {
        if (!active) return;
        const message =
          requestError instanceof Error ? requestError.message : "看板数据加载失败";
        setError(
          controller.signal.aborted ? "看板接口响应超时，正在重试…" : message,
        );
      } finally {
        window.clearTimeout(timeoutId);
        if (active && showLoading) setLoading(false);
      }
    };

    void run(true);
    const timer = window.setInterval(() => void run(false), DASHBOARD_REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
      controller?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error };
}

export type ScenarioDashboardData = {
  districtRows: ScDatasummaryYwRow[];
  serviceRows: ScServiceDatasummaryYwRow[];
  dailyRows: ScenarioDailyRow[];
};

/** 场景化看板数据：区县 / 服务中心汇总 + 按天趋势 */
export function useScenarioDashboardData(
  filters: DashboardFilters,
): AsyncState<ScenarioDashboardData> {
  const { beginTime, endTime, district } = filters;
  const result = useScopedRequest<ScenarioDashboardData>(
    { districtRows: [], serviceRows: [], dailyRows: [] },
    async (signal) => {
      const [districtPage, servicePage, dailyRows] = await Promise.all([
        fetchScDatasummaryYwPage(
          {
            page_num: 1,
            page_size: 50,
            begin_time: beginTime || undefined,
            end_time: endTime || undefined,
          },
          { signal },
        ),
        fetchScServiceDatasummaryYwPage(
          {
            page_num: 1,
            page_size: SERVICE_CENTER_PAGE_SIZE,
            begin_time: beginTime || undefined,
            end_time: endTime || undefined,
          },
          { signal },
        ),
        fetchScenarioDailyStats({ beginTime, endTime, district }, { signal }),
      ]);
      return {
        districtRows: districtPage.rows,
        serviceRows: servicePage.rows,
        dailyRows,
      };
    },
    [beginTime, endTime, district],
  );

  return result;
}

export type NonScenarioDashboardData = {
  branchRows: NonScenarioBranchRow[];
  dailyRows: NonScenarioDailyRow[];
};

/** 非场景化看板数据：归属路径汇总 + 按天趋势 */
export function useNonScenarioDashboardData(
  filters: DashboardFilters,
): AsyncState<NonScenarioDashboardData> {
  const { beginTime, endTime, district } = filters;
  return useScopedRequest<NonScenarioDashboardData>(
    { branchRows: [], dailyRows: [] },
    async (signal) => {
      const [branchRows, dailyRows] = await Promise.all([
        fetchNonScenarioBranchStats({ beginTime, endTime, district }, { signal }),
        fetchNonScenarioDailyStats({ beginTime, endTime, district }, { signal }),
      ]);
      return { branchRows, dailyRows };
    },
    [beginTime, endTime, district],
  );
}

/** 场景化看板的区县 / 服务中心行按区县短名过滤（汇总接口不支持短名） */
export function useFilteredScenarioRows(
  data: ScenarioDashboardData,
  districtKey: string,
): ScenarioDashboardData {
  return useMemo(() => {
    if (!districtKey) return data;
    const label = { 射洪: "射洪县", 安居: "安居区", 大英: "大英县", 船山: "船山区", 蓬溪: "蓬溪县" }[districtKey] ?? districtKey;
    return {
      districtRows: data.districtRows.filter(
        (row) => row.district === "全市" || row.district === label,
      ),
      serviceRows: data.serviceRows.filter((row) => row.district === label),
      dailyRows: data.dailyRows,
    };
  }, [data, districtKey]);
}
