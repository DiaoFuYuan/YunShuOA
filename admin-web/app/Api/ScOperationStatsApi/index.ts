import {
  buildQueryString,
  fetchJsonResponse,
} from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_operation_stats";

type ApiEnvelope<T> = {
  code: number;
  success?: boolean;
  msg?: string;
  message?: string;
  data?: T;
};

/** 看板统计筛选条件 */
export type OperationStatsQuery = {
  /** 统计开始日期（YYYY-MM-DD） */
  beginTime?: string;
  /** 统计结束日期（YYYY-MM-DD） */
  endTime?: string;
  /**
   * 区县关键字（短名，如「射洪」）。
   * 场景化按 sc_wifi_data.district 模糊匹配，非场景化按 branch_name 模糊匹配。
   */
  district?: string;
};

/** 非场景化工单类型：ckxs=触客蓄水，qjgl=弃降管理 */
export type NonScenarioOrderType = "ckxs" | "qjgl";

/** 非场景化：按归属路径（区县 / 服务中心）汇总 */
export type NonScenarioBranchRow = {
  order_type: NonScenarioOrderType;
  branch_name: string;
  upload_count: number;
  success_count: number;
  fail_count: number;
  pending_count: number;
  audit_count: number;
  latest_time: string | null;
};

/** 非场景化：按天汇总 */
export type NonScenarioDailyRow = {
  order_type: NonScenarioOrderType;
  stat_date: string;
  upload_count: number;
  success_count: number;
  fail_count: number;
  audit_count: number;
};

/** 场景化：按天汇总 */
export type ScenarioDailyRow = {
  stat_date: string;
  dispatch_count: number;
  dispatch_a_count: number;
  dispatch_a_poor_count: number;
  dispatch_b_count: number;
  dispatch_b_poor_count: number;
  checkin_count: number;
  storage_count: number;
  abandon_count: number;
  onsite_done_count: number;
};

async function fetchStats<T>(
  path: string,
  query: OperationStatsQuery,
  fallbackMessage: string,
  signal?: AbortSignal,
): Promise<T[]> {
  const queryString = buildQueryString({
    begin_time: query.beginTime,
    end_time: query.endTime,
    district: query.district,
  });
  const url = queryString ? `${path}?${queryString}` : path;
  const payload = await fetchJsonResponse<ApiEnvelope<T[]>>(url, { signal });
  if (payload.code !== 200 || payload.success === false) {
    throw new Error(payload.msg || payload.message || fallbackMessage);
  }
  return Array.isArray(payload.data) ? payload.data : [];
}

/** 非场景化：区县 / 服务中心维度的上传与审核结果 */
export function fetchNonScenarioBranchStats(
  query: OperationStatsQuery,
  options?: { signal?: AbortSignal },
): Promise<NonScenarioBranchRow[]> {
  return fetchStats<NonScenarioBranchRow>(
    `${BASE_PATH}/non_scenario_branch`,
    query,
    "查询非场景化上传汇总失败",
    options?.signal,
  );
}

/** 非场景化：按天的上传 / 成功 / 失败折线数据 */
export function fetchNonScenarioDailyStats(
  query: OperationStatsQuery,
  options?: { signal?: AbortSignal },
): Promise<NonScenarioDailyRow[]> {
  return fetchStats<NonScenarioDailyRow>(
    `${BASE_PATH}/non_scenario_daily`,
    query,
    "查询非场景化趋势失败",
    options?.signal,
  );
}

/** 场景化：按天的派单 / 打卡 / 蓄水 / 弃降 / 办结折线数据 */
export function fetchScenarioDailyStats(
  query: OperationStatsQuery,
  options?: { signal?: AbortSignal },
): Promise<ScenarioDailyRow[]> {
  return fetchStats<ScenarioDailyRow>(
    `${BASE_PATH}/scenario_daily`,
    query,
    "查询场景化趋势失败",
    options?.signal,
  );
}
