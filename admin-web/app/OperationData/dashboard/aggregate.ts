/**
 * 运营数据看板 —— 纯数据整形工具
 *
 * 把后端返回的汇总行 / 明细行整理成图表可直接消费的结构，
 * 保持无副作用，便于单测和复用。
 */
import type {
  NonScenarioBranchRow,
  NonScenarioDailyRow,
  NonScenarioOrderType,
  ScenarioDailyRow,
} from "../../Api/ScOperationStatsApi";
import type { ScDatasummaryYwRow } from "../../Api/ScDatasummaryYwApi";
import type { ScServiceDatasummaryYwRow } from "../../Api/ScServiceDatasummaryYwApi";

export type DashboardFilters = {
  beginTime: string;
  endTime: string;
  /** 区县短名（射洪 / 安居 / 大英 / 船山 / 蓬溪），空串表示全部 */
  district: string;
};

export const EMPTY_DASHBOARD_FILTERS: DashboardFilters = {
  beginTime: "",
  endTime: "",
  district: "",
};

/** 看板区县筛选项：value 用短名，后端 scene/non-scene 都按模糊匹配 */
export const DASHBOARD_DISTRICTS = [
  { value: "射洪", label: "射洪县" },
  { value: "安居", label: "安居区" },
  { value: "大英", label: "大英县" },
  { value: "船山", label: "船山区" },
  { value: "蓬溪", label: "蓬溪县" },
] as const;

const DISTRICT_LABEL_BY_BRANCH: Record<string, string> = {
  射洪分公司: "射洪县",
  安居分公司: "安居区",
  大英分公司: "大英县",
  船山分公司: "船山区",
  蓬溪分公司: "蓬溪县",
};

export const SCENARIO_METRIC_KEYS = [
  "dispatch_count",
  "dispatch_a_count",
  "dispatch_a_poor_count",
  "dispatch_b_count",
  "dispatch_b_poor_count",
  "checkin_count",
  "storage_count",
  "abandon_count",
  "onsite_done_count",
] as const;

export type ScenarioMetrics = Record<
  (typeof SCENARIO_METRIC_KEYS)[number],
  number
>;

const EMPTY_SCENARIO_METRICS: ScenarioMetrics = {
  dispatch_count: 0,
  dispatch_a_count: 0,
  dispatch_a_poor_count: 0,
  dispatch_b_count: 0,
  dispatch_b_poor_count: 0,
  checkin_count: 0,
  storage_count: 0,
  abandon_count: 0,
  onsite_done_count: 0,
};

/** 安全取整数（后端可能返回字符串 / null） */
export function toCount(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

/** 百分比，分母为 0 时返回 0 */
export function toRate(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

/** 汇总多行指标；默认排除「全市」行，避免重复计算 */
export function sumScenarioMetrics(
  rows: ScDatasummaryYwRow[] | ScServiceDatasummaryYwRow[],
  options: { excludeTotal?: boolean } = {},
): ScenarioMetrics {
  const excludeTotal = options.excludeTotal ?? true;
  const totals: ScenarioMetrics = { ...EMPTY_SCENARIO_METRICS };
  for (const row of rows) {
    if (excludeTotal && row.district === "全市") continue;
    for (const key of SCENARIO_METRIC_KEYS) {
      totals[key] += toCount(row[key]);
    }
  }
  return totals;
}

/** 取「全市」汇总行，取不到时退化为全表求和 */
export function getCityTotal(rows: ScDatasummaryYwRow[]): ScenarioMetrics {
  const totalRow = rows.find((row) => row.district === "全市");
  if (!totalRow) return sumScenarioMetrics(rows);
  const metrics: ScenarioMetrics = { ...EMPTY_SCENARIO_METRICS };
  for (const key of SCENARIO_METRIC_KEYS) {
    metrics[key] = toCount(totalRow[key]);
  }
  return metrics;
}

/** 去掉「全市」行，只保留 5 个区县 */
export function pickDistrictRows<T extends { district: string }>(
  rows: T[],
): T[] {
  return rows.filter((row) => row.district !== "全市");
}

/** 派单构成（A/B 类 × 是否质差） */
export function buildDispatchComposition(metrics: ScenarioMetrics) {
  const aPoor = metrics.dispatch_a_poor_count;
  const bPoor = metrics.dispatch_b_poor_count;
  const aNormal = Math.max(metrics.dispatch_a_count - aPoor, 0);
  const bNormal = Math.max(metrics.dispatch_b_count - bPoor, 0);
  return [
    { name: "A类·非质差", value: aNormal },
    { name: "A类·质差", value: aPoor },
    { name: "B类·非质差", value: bNormal },
    { name: "B类·质差", value: bPoor },
  ];
}

/** 业务构成（蓄水 / 弃降 / 现场办结） */
export function buildOutcomeComposition(metrics: ScenarioMetrics) {
  return [
    { name: "触客蓄水", value: metrics.storage_count },
    { name: "弃降", value: metrics.abandon_count },
    { name: "现场办结", value: metrics.onsite_done_count },
  ];
}

export type RankRow = { name: string; value: number };

/** 服务中心排行：按指定指标（蓄水 / 弃降）降序取前 N */
export function rankServiceCenters(
  rows: ScServiceDatasummaryYwRow[],
  metric: "storage" | "abandon" = "storage",
  limit = 10,
): RankRow[] {
  const field = metric === "abandon" ? "abandon_count" : "storage_count";
  return [...rows]
    .map((row) => ({
      name: row.service_center || "未命名服务中心",
      value: toCount(row[field]),
    }))
    .filter((row) => row.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, limit);
}

/** 服务中心蓄水排行榜（按蓄水量降序） */
export function rankServiceCentersByStorage(
  rows: ScServiceDatasummaryYwRow[],
  limit = 10,
): RankRow[] {
  return rankServiceCenters(rows, "storage", limit);
}

/** 服务中心弃降排行榜（按弃降量降序） */
export function rankServiceCentersByAbandon(
  rows: ScServiceDatasummaryYwRow[],
  limit = 10,
): RankRow[] {
  return rankServiceCenters(rows, "abandon", limit);
}

/** 场景化趋势折线所需的 x 轴与各指标序列 */
export function buildScenarioTrendSeries(rows: ScenarioDailyRow[]) {
  const labels = rows.map((row) => formatShortDate(row.stat_date));
  return {
    labels,
    dispatch: rows.map((row) => toCount(row.dispatch_count)),
    checkin: rows.map((row) => toCount(row.checkin_count)),
    storage: rows.map((row) => toCount(row.storage_count)),
    abandon: rows.map((row) => toCount(row.abandon_count)),
    onsite: rows.map((row) => toCount(row.onsite_done_count)),
  };
}

/** 非场景化趋势折线入参：只需要统计字段，合计视图可不带 order_type */
export type NonScenarioTrendSource = Pick<
  NonScenarioDailyRow,
  "stat_date" | "upload_count" | "success_count" | "fail_count" | "audit_count"
>;

/** 非场景化趋势折线所需的 x 轴与各指标序列 */
export function buildNonScenarioTrendSeries(rows: NonScenarioTrendSource[]) {
  const labels = rows.map((row) => formatShortDate(row.stat_date));
  return {
    labels,
    upload: rows.map((row) => toCount(row.upload_count)),
    success: rows.map((row) => toCount(row.success_count)),
    fail: rows.map((row) => toCount(row.fail_count)),
    audit: rows.map((row) => toCount(row.audit_count)),
  };
}

/** 把 YYYY-MM-DD 缩短为 MM-DD，避免 x 轴拥挤 */
export function formatShortDate(value: string): string {
  return value.length >= 10 ? value.slice(5, 10) : value;
}

export type BranchParts = { district: string; serviceCenter: string };

/**
 * 解析归属路径，例如
 * `遂宁分公司 / 射洪分公司 / 市场部 / 平安服务中心`
 * → { district: '射洪县', serviceCenter: '平安服务中心' }
 */
export function parseBranchName(branchName: string): BranchParts {
  const parts = (branchName || "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  const branchPart = parts.length >= 2 ? parts[1] : parts[0] ?? "";
  const district =
    (DISTRICT_LABEL_BY_BRANCH[branchPart] ?? branchPart) || "未归属";
  const serviceCenter =
    (parts.length >= 4 ? parts[parts.length - 1] : branchPart) || "未归属";
  return { district, serviceCenter };
}

export type NonScenarioAggregateRow = {
  orderType: NonScenarioOrderType;
  district: string;
  serviceCenter: string;
  branchName: string;
  upload: number;
  success: number;
  fail: number;
  audit: number;
  pending: number;
  successRate: number;
};

/** 非场景化明细行：把接口行展开成区县 / 服务中心可读结构 */
export function buildNonScenarioRows(
  rows: NonScenarioBranchRow[],
): NonScenarioAggregateRow[] {
  return rows.map((row) => {
    const parts = parseBranchName(row.branch_name);
    const upload = toCount(row.upload_count);
    const success = toCount(row.success_count);
    return {
      orderType: row.order_type,
      district: parts.district,
      serviceCenter: parts.serviceCenter,
      branchName: row.branch_name,
      upload,
      success,
      fail: toCount(row.fail_count),
      // 待处理已并入待审批（口径合并），pending 恒为 0，仅为类型兼容保留
      audit: toCount(row.audit_count) + toCount(row.pending_count),
      pending: 0,
      successRate: toRate(success, upload),
    };
  });
}

/** 非场景化：按区县汇总 */
export function groupNonScenarioByDistrict(rows: NonScenarioAggregateRow[]) {
  const map = new Map<
    string,
    { district: string; upload: number; success: number; fail: number; audit: number }
  >();
  for (const row of rows) {
    const current = map.get(row.district) ?? {
      district: row.district,
      upload: 0,
      success: 0,
      fail: 0,
      audit: 0,
    };
    current.upload += row.upload;
    current.success += row.success;
    current.fail += row.fail;
    current.audit += row.audit;
    map.set(row.district, current);
  }
  return [...map.values()].sort((left, right) => right.upload - left.upload);
}

/** 非场景化：服务中心上传量 Top N */
export function rankNonScenarioCenters(
  rows: NonScenarioAggregateRow[],
  limit = 10,
): RankRow[] {
  return [...rows]
    .sort((left, right) => right.upload - left.upload)
    .slice(0, limit)
    .map((row) => ({ name: row.serviceCenter, value: row.upload }));
}

/** 区县短名 → 区县全称（如 射洪 → 射洪县）；未匹配时原样返回 */
export function districtLabelOf(key: string): string {
  const matched = DASHBOARD_DISTRICTS.find((item) => item.value === key);
  return matched ? matched.label : key;
}

/** 按区县短名过滤行（行内 district 为全称） */
export function filterByDistrictKey<T extends { district: string }>(
  rows: T[],
  key: string,
): T[] {
  if (!key) return rows;
  const label = districtLabelOf(key);
  return rows.filter((row) => row.district === label);
}

/** 区县单指标序列（蓄水 / 弃降分开绘图时使用） */
export function buildDistrictMetricSeries(
  rows: ScDatasummaryYwRow[],
  metric: "storage" | "abandon",
): { categories: string[]; values: number[] } {
  const field = metric === "abandon" ? "abandon_count" : "storage_count";
  const districtRows = pickDistrictRows(rows);
  return {
    categories: districtRows.map((row) => row.district),
    values: districtRows.map((row) => toCount(row[field])),
  };
}

/** 蓄水 / 弃降 占「蓄水 + 弃降」的比例，用于对比环形图 */
export function buildStorageAbandonShares(metrics: ScenarioMetrics) {
  const total = metrics.storage_count + metrics.abandon_count;
  return {
    total,
    storageShare: toRate(metrics.storage_count, total),
    abandonShare: toRate(metrics.abandon_count, total),
  };
}

/** 非场景化视图范围：all=合计，ckxs=触客蓄水，qjgl=弃降 */
export type NonScenarioScope = NonScenarioOrderType | "all";

/** 非场景化：按工单类型过滤明细行（all 表示两类都保留） */
export function filterNonScenarioByOrderType(
  rows: NonScenarioAggregateRow[],
  orderType: NonScenarioScope,
): NonScenarioAggregateRow[] {
  if (orderType === "all") return rows;
  return rows.filter((row) => row.orderType === orderType);
}

/** 非场景化：按工单类型过滤按天趋势行（all 表示两类都保留） */
export function filterNonScenarioDailyByOrderType(
  rows: NonScenarioDailyRow[],
  orderType: NonScenarioScope,
): NonScenarioDailyRow[] {
  if (orderType === "all") return rows;
  return rows.filter((row) => row.order_type === orderType);
}

export type NonScenarioTotals = {
  upload: number;
  success: number;
  fail: number;
  audit: number;
  pending: number;
};

export const EMPTY_NON_SCENARIO_TOTALS: NonScenarioTotals = {
  upload: 0,
  success: 0,
  fail: 0,
  audit: 0,
  pending: 0,
};

/** 非场景化：汇总上传与审核结果 */
export function sumNonScenarioTotals(
  rows: NonScenarioAggregateRow[],
): NonScenarioTotals {
  return rows.reduce(
    (acc, row) => ({
      upload: acc.upload + row.upload,
      success: acc.success + row.success,
      fail: acc.fail + row.fail,
      audit: acc.audit + row.audit,
      pending: acc.pending + row.pending,
    }),
    { ...EMPTY_NON_SCENARIO_TOTALS },
  );
}

/** 非场景化：把按天趋势按日期合并，供「合计」视图使用 */
export function mergeNonScenarioDailyTotals(
  rows: NonScenarioDailyRow[],
): NonScenarioTrendSource[] {
  const map = new Map<string, NonScenarioDailyRow>();
  for (const row of rows) {
    const current = map.get(row.stat_date);
    if (!current) {
      map.set(row.stat_date, { ...row });
      continue;
    }
    current.upload_count += row.upload_count;
    current.success_count += row.success_count;
    current.fail_count += row.fail_count;
    current.audit_count += row.audit_count;
  }
  return [...map.values()].sort((left, right) =>
    left.stat_date.localeCompare(right.stat_date),
  );
}

/** 非场景化：按日期 + 工单类型展开的趋势序列（画分组柱/折线用） */
export function buildNonScenarioTypeTrend(rows: NonScenarioDailyRow[]) {
  const dates = [...new Set(rows.map((row) => row.stat_date))].sort();
  const pick = (type: NonScenarioOrderType) => {
    const map = new Map(
      rows
        .filter((row) => row.order_type === type)
        .map((row) => [row.stat_date, toCount(row.upload_count)]),
    );
    return dates.map((date) => map.get(date) ?? 0);
  };
  return {
    labels: dates.map(formatShortDate),
    storage: pick("ckxs"),
    abandon: pick("qjgl"),
  };
}
