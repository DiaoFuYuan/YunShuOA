import { fetchPageRows, type PageRowsResult } from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_datasummary_yw";

export type ScDatasummaryYwMetrics = {
  dispatch_count: number;
  dispatch_a_count: number;
  dispatch_a_poor_count: number;
  dispatch_b_count: number;
  dispatch_b_poor_count: number;
  checkin_count: number;
  storage_count: number;
  abandon_count: number;
  onsite_done_count: number;
  created_at: string | null;
  updated_at: string | null;
};

export type ScDatasummaryYwRow = ScDatasummaryYwMetrics & {
  id: number;
  district: string;
};

export type ScDatasummaryYwPageQuery = {
  page_num: number;
  page_size: number;
  keyword?: string;
  begin_time?: string;
  end_time?: string;
};

export function fetchScDatasummaryYwPage(
  query: ScDatasummaryYwPageQuery,
  options?: { signal?: AbortSignal },
): Promise<PageRowsResult<ScDatasummaryYwRow>> {
  return fetchPageRows<ScDatasummaryYwRow>(
    `${BASE_PATH}/list`,
    query,
    "查询运营数据汇总失败",
    options,
  );
}
