import { exportRowsToXlsx } from "../export";
import {
  fetchNonScenarioBranchStats,
  type NonScenarioOrderType,
} from "../../Api/ScOperationStatsApi";
import {
  buildNonScenarioRows,
  filterNonScenarioByOrderType,
  type NonScenarioAggregateRow,
} from "./aggregate";

const ORDER_TYPE_LABELS: Record<NonScenarioOrderType, string> = {
  ckxs: "触客蓄水",
  qjgl: "弃降管理",
};

/** 单元中文名：用作工作表名与文件名（总体 / 蓄水 / 弃降）。 */
export const NON_SCENARIO_UNIT_LABELS = {
  all: "总体",
  storage: "蓄水",
  abandon: "弃降",
} as const;

/**
 * 导出非场景化「上传明细」
 *
 * 数据直接来自看板已加载到内存的行，因此不需要额外请求接口：
 * 导出的是当前单元（总体 / 蓄水 / 弃降）与当前筛选下的全部行，
 * 不受明细表分页影响。
 */
export async function exportNonScenarioRows(
  rows: NonScenarioAggregateRow[],
  options: { unitLabel: string; showOrderType?: boolean },
): Promise<number> {
  const showOrderType = options.showOrderType ?? false;

  const records = rows.map((row) => {
    const record: Record<string, string | number> = { 区县: row.district };
    if (showOrderType) record["工单类型"] = ORDER_TYPE_LABELS[row.orderType];
    record["服务中心"] = row.serviceCenter;
    record["归属路径"] = row.branchName;
    record["总上传量"] = row.upload;
    record["成功量"] = row.success;
    record["失败量"] = row.fail;
    record["待审批"] = row.audit;
    record["成功率"] = `${row.successRate.toFixed(1)}%`;
    return record;
  });

  if (records.length === 0) {
    throw new Error("当前单元暂无可导出的上传明细");
  }

  await exportRowsToXlsx(
    records,
    `上传明细-${options.unitLabel}`,
    `上传明细-${options.unitLabel}`,
  );
  return records.length;
}

/** 导出区间说明：用于文件名与工作表名，便于区分不同日期的导出文件。 */
export function describeExportRange(beginTime?: string, endTime?: string): string {
  if (beginTime && endTime) return `${beginTime}至${endTime}`;
  if (beginTime) return `${beginTime}起`;
  if (endTime) return `截至${endTime}`;
  return "全部日期";
}

/**
 * 按用户选择的日期区间导出非场景化「上传明细」
 *
 * 与 `exportNonScenarioRows` 的区别：这里会按日期区间（以及区县）重新请求
 * 后端聚合接口，因此导出内容可以不同于看板当前展示的区间。
 */
export async function exportNonScenarioRangeRows(params: {
  beginTime?: string;
  endTime?: string;
  district?: string;
  orderType: NonScenarioOrderType | "all";
  unitLabel: string;
}): Promise<number> {
  const branchRows = await fetchNonScenarioBranchStats({
    beginTime: params.beginTime || undefined,
    endTime: params.endTime || undefined,
    district: params.district || undefined,
  });
  const rows = filterNonScenarioByOrderType(
    buildNonScenarioRows(branchRows),
    params.orderType,
  );
  const range = describeExportRange(params.beginTime, params.endTime);
  return exportNonScenarioRows(rows, {
    // 全部日期时不必在文件名里重复「全部日期」，保持与原文件名一致
    unitLabel: range === "全部日期" ? params.unitLabel : `${params.unitLabel}-${range}`,
    showOrderType: params.orderType === "all",
  });
}
