import { useMemo } from "react";
import {
  buildNonScenarioRows,
  buildNonScenarioTrendSeries,
  buildNonScenarioTypeTrend,
  filterNonScenarioByOrderType,
  filterNonScenarioDailyByOrderType,
  groupNonScenarioByDistrict,
  mergeNonScenarioDailyTotals,
  rankNonScenarioCenters,
  sumNonScenarioTotals,
  toRate,
  type DashboardFilters,
} from "./aggregate";
import {
  buildDonutOption,
  buildMultiLineOption,
  buildRankBarOption,
  buildStackedBarOption,
} from "./chartOptions";
import { OperationChart } from "./EChart";
import { ExportDetailButton } from "./ExportDetailButton";
import { NON_SCENARIO_UNIT_LABELS } from "./exportNonScenario";
import type { DashboardUnit } from "./index";
import { NonScenarioSummaryTable } from "./NonScenarioSummaryTable";
import { ChartCard, KpiCard, DashboardState, formatCount, formatRate } from "./parts";
import { useNonScenarioDashboardData } from "./useDashboardData";

const STORAGE_COLOR = "#22a06b";
const ABANDON_COLOR = "#e68a17";
const FAIL_COLOR = "#d94b56";

/**
 * 非场景化看板
 *
 * 口径：`wifi_data_id` 为空的上传记录，只统计上传与审核结果。
 * 按 unit 只渲染当前单元：总体 = 蓄水 + 弃降。
 */
export function NonScenarioDashboard({
  filters,
  unit,
}: {
  filters: DashboardFilters;
  unit: DashboardUnit;
}) {
  const state = useNonScenarioDashboardData(filters);

  const allRows = useMemo(
    () => buildNonScenarioRows(state.data.branchRows),
    [state.data.branchRows],
  );

  const orderType = unit === "storage" ? "ckxs" : unit === "abandon" ? "qjgl" : "all";

  const rows = useMemo(
    () => filterNonScenarioByOrderType(allRows, orderType),
    [allRows, orderType],
  );
  const totals = useMemo(() => sumNonScenarioTotals(rows), [rows]);

  const trend = useMemo(() => {
    if (orderType === "all") {
      return buildNonScenarioTrendSeries(
        mergeNonScenarioDailyTotals(state.data.dailyRows),
      );
    }
    return buildNonScenarioTrendSeries(
      filterNonScenarioDailyByOrderType(state.data.dailyRows, orderType),
    );
  }, [state.data.dailyRows, orderType]);

  const typeTrend = useMemo(
    () => buildNonScenarioTypeTrend(state.data.dailyRows),
    [state.data.dailyRows],
  );
  const districtRows = useMemo(() => groupNonScenarioByDistrict(rows), [rows]);
  const topCenters = useMemo(
    () => rankNonScenarioCenters(rows, 8),
    [rows],
  );

  const storageTotals = useMemo(
    () => sumNonScenarioTotals(allRows.filter((row) => row.orderType === "ckxs")),
    [allRows],
  );
  const abandonTotals = useMemo(
    () => sumNonScenarioTotals(allRows.filter((row) => row.orderType === "qjgl")),
    [allRows],
  );

  const successRate = toRate(totals.success, totals.upload);
  const failRate = toRate(totals.fail, totals.upload);
  const accent =
    unit === "abandon" ? ABANDON_COLOR : unit === "storage" ? STORAGE_COLOR : "#2f6fec";

  const reviewPie = [
    { name: "成功", value: totals.success },
    { name: "失败", value: totals.fail },
    { name: "待审批", value: totals.audit },
  ].filter((item) => item.value > 0);

  return (
    <>
      <DashboardState error={state.error} loading={state.loading} />

      <div className="operation-kpi-grid">
        <KpiCard
          hint={
            unit === "all"
              ? `蓄水 ${formatCount(storageTotals.upload)} · 弃降 ${formatCount(abandonTotals.upload)}`
              : undefined
          }
          label={unit === "all" ? "总上传" : "上传量"}
          tone="blue"
          value={formatCount(totals.upload)}
        />
        <KpiCard
          hint={`${formatRate(successRate)}`}
          label="成功"
          tone="green"
          value={formatCount(totals.success)}
        />
        <KpiCard
          hint={`${formatRate(failRate)}`}
          label="失败"
          tone="red"
          value={formatCount(totals.fail)}
        />
        <KpiCard label="待审批" tone="orange" value={formatCount(totals.audit)} />
        <KpiCard
          label="通过率"
          tone="cyan"
          value={formatRate(successRate)}
        />
      </div>

      <div className="operation-chart-grid">
        <ChartCard className="is-wide" title="上传趋势">
          <OperationChart
            ariaLabel="上传趋势"
            empty={trend.labels.length === 0}
            emptyText="暂无数据"
            height={270}
            option={buildMultiLineOption(trend.labels, [
              { name: "上传", data: trend.upload, area: true, color: accent },
              { name: "成功", data: trend.success },
              { name: "失败", data: trend.fail, color: FAIL_COLOR },
            ])}
          />
        </ChartCard>

        {unit === "all" ? (
          <ChartCard title="蓄水 / 弃降趋势">
            <OperationChart
              ariaLabel="蓄水弃降趋势"
              empty={typeTrend.labels.length === 0}
              emptyText="暂无数据"
              height={260}
              option={buildMultiLineOption(typeTrend.labels, [
                { name: "蓄水", data: typeTrend.storage, color: STORAGE_COLOR },
                { name: "弃降", data: typeTrend.abandon, color: ABANDON_COLOR },
              ])}
            />
          </ChartCard>
        ) : null}

        <ChartCard title="审核结果">
          <OperationChart
            ariaLabel="审核结果构成"
            empty={reviewPie.length === 0}
            emptyText="暂无数据"
            height={260}
            option={buildDonutOption(reviewPie, {
              centerTitle: formatCount(totals.upload),
              centerSubtext: "总上传",
            })}
          />
        </ChartCard>

        <ChartCard title="区县分布">
          <OperationChart
            ariaLabel="区县上传分布"
            empty={districtRows.length === 0}
            emptyText="暂无数据"
            height={260}
            option={buildStackedBarOption(
              districtRows.map((row) => row.district),
              [
                {
                  name: "成功",
                  data: districtRows.map((row) => row.success),
                  color: STORAGE_COLOR,
                },
                {
                  name: "失败",
                  data: districtRows.map((row) => row.fail),
                  color: FAIL_COLOR,
                },
                {
                  name: "待审批",
                  data: districtRows.map((row) => row.audit),
                  color: ABANDON_COLOR,
                },
              ],
            )}
          />
        </ChartCard>

        <ChartCard title="服务中心 Top 8">
          <OperationChart
            ariaLabel="服务中心上传排行"
            empty={topCenters.length === 0}
            emptyText="暂无数据"
            height={260}
            option={buildRankBarOption(topCenters, {
              color: accent,
              name: "上传量",
            })}
          />
        </ChartCard>
      </div>

      <ChartCard
        action={
          <ExportDetailButton
            beginTime={filters.beginTime}
            district={filters.district}
            endTime={filters.endTime}
            orderType={orderType}
            unitLabel={NON_SCENARIO_UNIT_LABELS[unit]}
          />
        }
        className="is-wide"
        title="上传明细"
      >
        <NonScenarioSummaryTable rows={rows} showOrderType={unit === "all"} />
      </ChartCard>
    </>
  );
}
