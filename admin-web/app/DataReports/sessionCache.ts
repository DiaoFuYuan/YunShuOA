type DataReportCacheTab =
  | "scenarioCkxs"
  | "scenarioAbandon"
  | "scenarioOnsite"
  | "nonScenarioCkxs"
  | "nonScenarioAbandon";

const dataReportSessionCache = new Map<string, unknown>();

type DataReportCacheParams = {
  tab: DataReportCacheTab;
  pageNum: number;
  pageSize: number;
  filters?: Record<string, string | number | boolean | null | undefined>;
};

function normalizeCacheFilters(
  filters: Record<string, string | number | boolean | null | undefined> = {},
): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(filters)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey)),
  ) as Record<string, string | number | boolean>;
}

function buildDataReportCacheKey(params: DataReportCacheParams): string {
  return JSON.stringify({
    tab: params.tab,
    pageNum: params.pageNum,
    pageSize: params.pageSize,
    filters: normalizeCacheFilters(params.filters),
  });
}

export function readDataReportSessionCache<T>(params: DataReportCacheParams): T | null {
  const key = buildDataReportCacheKey(params);
  return (dataReportSessionCache.get(key) as T | undefined) ?? null;
}

export function writeDataReportSessionCache<T>(params: DataReportCacheParams, value: T): void {
  const key = buildDataReportCacheKey(params);
  dataReportSessionCache.set(key, value);
}

export function clearDataReportSessionCache(tab?: DataReportCacheTab): void {
  if (!tab) {
    dataReportSessionCache.clear();
    return;
  }

  for (const key of dataReportSessionCache.keys()) {
    try {
      const parsed = JSON.parse(key) as { tab?: string };
      if (parsed.tab === tab) {
        dataReportSessionCache.delete(key);
      }
    } catch {
      dataReportSessionCache.delete(key);
    }
  }
}
