import { useMemo } from "react";
import {
  buildDistrictMetricSeries,
  buildDispatchComposition,
  buildScenarioTrendSeries,
  buildStorageAbandonShares,
  pickDistrictRows,
  rankServiceCentersByAbandon,
  rankServiceCentersByStorage,
  sumScenarioMetrics,
  toRate,
  type DashboardFilters,
} from "./aggregate";
import {
  buildBarLineOption,
  buildCategoryBarOption,
  buildDonutOption,
  buildFunnelOption,
  buildMultiLineOption,
  buildRankBarOption,
} from "./chartOptions";
import { OperationChart } from "./EChart";
import type { DashboardUnit } from "./index";
import { ChartCard, KpiCard, DashboardState, formatCount, formatRate } from "./parts";
import { useFilteredScenarioRows, useScenarioDashboardData } from "./useDashboardData";

const STORAGE_COLOR = "#22a06b";
const ABANDON_COLOR = "#e68a17";

/**
 * 场景化看板
 *
 * 口径：`sc_wifi_data` 关联点位，含派单 / 打卡 / 蓄水 / 弃降 / 办结。
 * 按 unit 只渲染当前单元（总体、蓄水、弃降）。
 */
export function ScenarioDashboard({
  filters,
  unit,
}: {
  filters: DashboardFilters;
  unit: DashboardUnit;
}) {
  const state = useScenarioDashboardData(filters);
  const filtered = useFilteredScenarioRows(state.data, filters.district);

  const metrics = useMemo(
    () => sumScenarioMetrics(pickDistrictRows(filtered.districtRows)),
    [filtered.districtRows],
  );
  const trend = useMemo(
    () => buildScenarioTrendSeries(filtered.dailyRows),
    [filtered.dailyRows],
  );
  const composition = useMemo(() => buildDispatchComposition(metrics), [metrics]);
  const districtRows = useMemo(
    () => pickDistrictRows(filtered.districtRows),
    [filtered.districtRows],
  );
  const storageSeries = useMemo(
    () => buildDistrictMetricSeries(filtered.districtRows, "storage"),
    [filtered.districtRows],
  );
  const abandonSeries = useMemo(
    () => buildDistrictMetricSeries(filtered.districtRows, "abandon"),
    [filtered.districtRows],
  );
  const storageRank = useMemo(
    () => rankServiceCentersByStorage(filtered.serviceRows, 8).reverse(),
    [filtered.serviceRows],
  );
  const abandonRank = useMemo(
    () => rankServiceCentersByAbandon(filtered.serviceRows, 8).reverse(),
    [filtered.serviceRows],
  );
  const shares = useMemo(() => buildStorageAbandonShares(metrics), [metrics]);

  const checkinRate = toRate(metrics.checkin_count, metrics.dispatch_count);
  const storageRate = toRate(metrics.storage_count, metrics.dispatch_count);
  const abandonRate = toRate(metrics.abandon_count, metrics.dispatch_count);
  const effectiveRate = toRate(
    metrics.storage_count + metrics.onsite_done_count,
    metrics.dispatch_count,
  );

  const hasTrend = trend.labels.length > 0;
  const storageCenters = filtered.serviceRows.filter(
    (row) => Number(row.storage_count) > 0,
  ).length;
  const abandonCenters = filtered.serviceRows.filter(
    (row) => Number(row.abandon_count) > 0,
  ).length;

  return (
    <>
      <DashboardState error={state.error} loading={state.loading} />

      {unit === "all" ? (
        <>
          <div className="operation-kpi-grid">
            <KpiCard
              label="派单量"
              tone="blue"
              value={formatCount(metrics.dispatch_count)}
            />
            <KpiCard
              hint={`打卡率 ${formatRate(checkinRate)}`}
              label="已打卡"
              tone="cyan"
              value={formatCount(metrics.checkin_count)}
            />
            <KpiCard
              hint={`转化 ${formatRate(storageRate)}`}
              label="触客蓄水"
              tone="green"
              value={formatCount(metrics.storage_count)}
            />
            <KpiCard
              hint={`占派单 ${formatRate(abandonRate)}`}
              label="弃降"
              tone="orange"
              value={formatCount(metrics.abandon_count)}
            />
            <KpiCard
              label="现场办结"
              tone="purple"
              value={formatCount(metrics.onsite_done_count)}
            />
            <KpiCard
              hint="转化率"
              label="有效成果"
              tone="red"
              value={formatRate(effectiveRate)}
            />
          </div>

          <div className="operation-chart-grid">
            <ChartCard
              className="is-wide"
              title="业务趋势"
            >
              <OperationChart
                ariaLabel="业务趋势"
                empty={!hasTrend}
                emptyText="暂无数据"
                height={270}
                option={buildMultiLineOption(trend.labels, [
                  { name: "派单", data: trend.dispatch, area: true },
                  { name: "打卡", data: trend.checkin },
                  { name: "蓄水", data: trend.storage },
                  { name: "弃降", data: trend.abandon },
                  { name: "办结", data: trend.onsite },
                ])}
              />
            </ChartCard>

            <ChartCard title="派单结构">
              <OperationChart
                ariaLabel="派单结构"
                empty={composition.every((item) => item.value === 0)}
                emptyText="暂无派单"
                height={260}
                option={buildDonutOption(composition, {
                  centerTitle: formatCount(metrics.dispatch_count),
                  centerSubtext: "派单点位",
                })}
              />
            </ChartCard>

            <ChartCard title="蓄水 / 弃降占比">
              <OperationChart
                ariaLabel="蓄水弃降占比"
                empty={shares.total === 0}
                emptyText="暂无处理结果"
                height={260}
                option={buildDonutOption(
                  [
                    { name: "触客蓄水", value: metrics.storage_count },
                    { name: "弃降", value: metrics.abandon_count },
                  ],
                  {
                    centerTitle: formatCount(shares.total),
                    centerSubtext: "合计",
                  },
                )}
              />
            </ChartCard>

            <ChartCard className="is-wide" title="区县派单与成果">
              <OperationChart
                ariaLabel="区县派单与成果"
                empty={districtRows.length === 0}
                emptyText="暂无数据"
                height={280}
                option={buildBarLineOption({
                  categories: districtRows.map((row) => row.district),
                  barName: "派单",
                  barData: districtRows.map((row) => Number(row.dispatch_count) || 0),
                  lines: [
                    {
                      name: "蓄水",
                      data: districtRows.map((row) => Number(row.storage_count) || 0),
                      color: STORAGE_COLOR,
                    },
                    {
                      name: "弃降",
                      data: districtRows.map((row) => Number(row.abandon_count) || 0),
                      color: ABANDON_COLOR,
                    },
                  ],
                })}
              />
            </ChartCard>

            <ChartCard className="is-wide" title="转化漏斗">
              <OperationChart
                ariaLabel="转化漏斗"
                empty={metrics.dispatch_count === 0}
                emptyText="暂无派单"
                height={240}
                option={buildFunnelOption([
                  { name: "派单", value: metrics.dispatch_count },
                  { name: "打卡", value: metrics.checkin_count },
                  { name: "蓄水", value: metrics.storage_count },
                  { name: "办结", value: metrics.onsite_done_count },
                ])}
              />
            </ChartCard>
          </div>
        </>
      ) : null}

      {unit === "storage" ? (
        <>
          <div className="operation-kpi-grid">
            <KpiCard
              label="蓄水总量"
              tone="green"
              value={formatCount(metrics.storage_count)}
            />
            <KpiCard
              label="蓄水转化率"
              tone="cyan"
              value={formatRate(storageRate)}
            />
            <KpiCard
              label="占处理结果"
              tone="blue"
              value={formatRate(shares.storageShare)}
            />
            <KpiCard
              label="覆盖服务中心"
              tone="purple"
              value={formatCount(storageCenters)}
            />
          </div>

          <div className="operation-chart-grid">
            <ChartCard className="is-wide" title="蓄水趋势">
              <OperationChart
                ariaLabel="蓄水趋势"
                empty={!hasTrend}
                emptyText="暂无数据"
                height={240}
                option={buildMultiLineOption(trend.labels, [
                  { name: "蓄水", data: trend.storage, area: true, color: STORAGE_COLOR },
                ])}
              />
            </ChartCard>

            <ChartCard title="区县蓄水">
              <OperationChart
                ariaLabel="区县蓄水"
                empty={metrics.storage_count === 0}
                emptyText="暂无数据"
                height={260}
                option={buildCategoryBarOption(
                  storageSeries.categories,
                  "蓄水量",
                  storageSeries.values,
                  { color: STORAGE_COLOR },
                )}
              />
            </ChartCard>

            <ChartCard title="服务中心 Top 8">
              <OperationChart
                ariaLabel="服务中心蓄水排行"
                empty={storageRank.length === 0}
                emptyText="暂无数据"
                height={260}
                option={buildRankBarOption(storageRank, {
                  color: STORAGE_COLOR,
                  name: "蓄水量",
                })}
              />
            </ChartCard>
          </div>
        </>
      ) : null}

      {unit === "abandon" ? (
        <>
          <div className="operation-kpi-grid">
            <KpiCard
              label="弃降总量"
              tone="orange"
              value={formatCount(metrics.abandon_count)}
            />
            <KpiCard label="弃降率" tone="red" value={formatRate(abandonRate)} />
            <KpiCard
              label="占处理结果"
              tone="purple"
              value={formatRate(shares.abandonShare)}
            />
            <KpiCard
              label="覆盖服务中心"
              tone="blue"
              value={formatCount(abandonCenters)}
            />
          </div>

          <div className="operation-chart-grid">
            <ChartCard className="is-wide" title="弃降趋势">
              <OperationChart
                ariaLabel="弃降趋势"
                empty={!hasTrend}
                emptyText="暂无数据"
                height={240}
                option={buildMultiLineOption(trend.labels, [
                  { name: "弃降", data: trend.abandon, area: true, color: ABANDON_COLOR },
                ])}
              />
            </ChartCard>

            <ChartCard title="区县弃降">
              <OperationChart
                ariaLabel="区县弃降"
                empty={metrics.abandon_count === 0}
                emptyText="暂无数据"
                height={260}
                option={buildCategoryBarOption(
                  abandonSeries.categories,
                  "弃降量",
                  abandonSeries.values,
                  { color: ABANDON_COLOR },
                )}
              />
            </ChartCard>

            <ChartCard title="服务中心 Top 8">
              <OperationChart
                ariaLabel="服务中心弃降排行"
                empty={abandonRank.length === 0}
                emptyText="暂无数据"
                height={260}
                option={buildRankBarOption(abandonRank, {
                  color: ABANDON_COLOR,
                  name: "弃降量",
                })}
              />
            </ChartCard>
          </div>
        </>
      ) : null}
    </>
  );
}
