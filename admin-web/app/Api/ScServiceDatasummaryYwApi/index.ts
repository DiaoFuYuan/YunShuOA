import {
  fetchPageRows,
  type PageRowsResult,
} from "../shared/ApiBaseClient";
import type { ScDatasummaryYwMetrics } from "../ScDatasummaryYwApi";

const BASE_PATH = "/api/sc/system/sc_service_datasummary_yw";

export type ScServiceDatasummaryYwRow = ScDatasummaryYwMetrics & {
  id: number;
  district: string;
  service_center: string;
};

export type ScServiceDatasummaryYwPageQuery = {
  page_num: number;
  page_size: number;
  keyword?: string;
  district?: string;
  service_center?: string;
  begin_time?: string;
  end_time?: string;
};

export function fetchScServiceDatasummaryYwPage(
  query: ScServiceDatasummaryYwPageQuery,
  options?: { signal?: AbortSignal },
): Promise<PageRowsResult<ScServiceDatasummaryYwRow>> {
  return fetchPageRows<ScServiceDatasummaryYwRow>(
    `${BASE_PATH}/list`,
    query,
    "查询服务中心运营数据汇总失败",
    options,
  );
}
