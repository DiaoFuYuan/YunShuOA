import {
  fetchPageRows,
  type PageRowsResult,
} from "../shared/ApiBaseClient";
import type { ScDatasummaryYwMetrics } from "../ScDatasummaryYwApi";

const BASE_PATH = "/api/sc/system/sc_service_village_datasummary_yw";

export type ScServiceVillageDatasummaryYwRow = ScDatasummaryYwMetrics & {
  id: number;
  district: string;
  service_center: string;
  village_id: string;
};

export type ScServiceVillageDatasummaryYwPageQuery = {
  page_num: number;
  page_size: number;
  keyword?: string;
  district?: string;
  service_center?: string;
  begin_time?: string;
  end_time?: string;
};

export function fetchScServiceVillageDatasummaryYwPage(
  query: ScServiceVillageDatasummaryYwPageQuery,
  options?: { signal?: AbortSignal },
): Promise<PageRowsResult<ScServiceVillageDatasummaryYwRow>> {
  return fetchPageRows<ScServiceVillageDatasummaryYwRow>(
    `${BASE_PATH}/list`,
    query,
    "查询自然村运营数据汇总失败",
    options,
  );
}
