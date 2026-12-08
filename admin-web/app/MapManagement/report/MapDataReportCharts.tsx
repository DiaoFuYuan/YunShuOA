import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { LineChart, PieChart } from "echarts/charts";
import { GridComponent, LegendComponent, TitleComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { LineSeriesOption, PieSeriesOption } from "echarts/charts";
import type {
  GridComponentOption,
  LegendComponentOption,
  TitleComponentOption,
  TooltipComponentOption,
} from "echarts/components";
import type { ComposeOption } from "echarts/core";
import type {
  DailyTaskTrendRow,
  VisitDistributionRow,
} from "./MapDataReportModel";

const CHART_COLORS = ["#2f6fec", "#22a06b", "#e68a17", "#d94b56", "#7c5ce0", "#1493a7"];
type EChartsOption = ComposeOption<
  | LineSeriesOption
  | PieSeriesOption
  | GridComponentOption
  | LegendComponentOption
  | TitleComponentOption
  | TooltipComponentOption
>;

echarts.use([LineChart, PieChart, GridComponent, LegendComponent, TitleComponent, TooltipComponent, SVGRenderer]);

export function VisitDistributionChart({ rows }: { rows: VisitDistributionRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const donutCenterX = "50%";

  const option = useMemo<EChartsOption>(() => ({
    color: CHART_COLORS,
    title: {
      text: String(total),
      subtext: "次触客",
      left: donutCenterX,
      top: "30%",
      textAlign: "center",
      textStyle: { color: "#13213c", fontSize: 28, fontWeight: 700 },
      subtextStyle: { color: "#7d899a", fontSize: 11, lineHeight: 19 },
    },
    tooltip: { trigger: "item", valueFormatter: (value) => `${value} 次` },
    legend: {
      type: "scroll",
      orient: "horizontal",
      left: "center",
      bottom: 18,
      align: "auto",
      itemWidth: 9,
      itemHeight: 9,
      itemGap: 20,
      pageIconSize: 10,
      pageButtonItemGap: 4,
      pageButtonGap: 8,
      pageTextStyle: { color: "#8190a5", fontSize: 10 },
      textStyle: {
        color: "#526179",
        fontSize: 11,
      },
    },
    series: [{
      type: "pie",
      radius: ["46%", "65%"],
      center: [donutCenterX, "43%"],
      avoidLabelOverlap: true,
      label: { show: false },
      labelLine: { show: false },
      itemStyle: { borderColor: "#fff", borderWidth: 3, borderRadius: 4 },
      emphasis: { scale: true, scaleSize: 6, label: { show: false } },
      data: rows.map((row) => ({ name: row.label, value: row.value })),
    }],
  }), [donutCenterX, rows, total]);

  if (total === 0) return <ChartEmpty text="当前任务还没有触客记录。" />;
  return <EChart ariaLabel="点位触客情况占比" height={272} option={option} />;
}

export function DailyTaskTrendChart({ rows }: { rows: DailyTaskTrendRow[] }) {
  const option = useMemo<EChartsOption>(() => ({
    color: ["#2f6fec", "#e68a17", "#22a06b", "#7c5ce0", "#1493a7"],
    tooltip: { trigger: "axis", axisPointer: { type: "line", lineStyle: { color: "#9aa9bd", type: "dashed" } } },
    legend: { top: 0, left: 36, itemWidth: 10, itemHeight: 10, itemGap: 16, textStyle: { color: "#5c6a80", fontSize: 11 } },
    grid: { top: 48, right: 24, bottom: 30, left: 45, containLabel: true },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: rows.map((row) => row.label),
      axisLine: { lineStyle: { color: "#dbe3ee" } },
      axisTick: { show: false },
      axisLabel: { color: "#8794a7", fontSize: 10, interval: 4 },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLabel: { color: "#8794a7", fontSize: 10 },
      splitLine: { lineStyle: { color: "#e7edf5", type: "dashed" } },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [
      {
        name: "点位次数",
        type: "line",
        data: rows.map((row) => row.pointCount),
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 3 },
        emphasis: { focus: "series" },
      },
      {
        name: "任务区数",
        type: "line",
        data: rows.map((row) => row.taskAreaCount),
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 3 },
        emphasis: { focus: "series" },
      },
      {
        name: "已蓄水",
        type: "line",
        data: rows.map((row) => row.waterStorageCount),
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 2, type: "dashed" },
        emphasis: { focus: "series" },
      },
      {
        name: "已起降",
        type: "line",
        data: rows.map((row) => row.abandonmentCount),
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 2, type: "dotted" },
        emphasis: { focus: "series" },
      },
      {
        name: "已完成",
        type: "line",
        data: rows.map((row) => row.completionCount),
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 2, type: "dashed" },
        emphasis: { focus: "series" },
      },
    ],
  }), [rows]);

  if (rows.length === 0) return <ChartEmpty text="暂无可用于计算时间趋势的任务创建日期。" />;
  return <EChart ariaLabel="近30日点位、任务区与场景化办理趋势图" height={286} option={option} />;
}

type MapDataReportChartsProps = {
  visitDistribution: VisitDistributionRow[];
  dailyTaskTrend: DailyTaskTrendRow[];
};

export function MapDataReportCharts({
  visitDistribution,
  dailyTaskTrend,
}: MapDataReportChartsProps) {
  const totalVisitCount = visitDistribution.reduce((sum, row) => sum + row.value, 0);
  const latestTrendDate = dailyTaskTrend[dailyTaskTrend.length - 1]?.date ?? "暂无日期";
  const notAtHomeDistribution = visitDistribution.find((row) => row.key === "不在家");
  const [isVisitDetailOpen, setIsVisitDetailOpen] = useState(false);

  return (
    <>
      <section className="map-data-report__visualization-grid" aria-label="触客数据可视化">
        <section className="panel-block map-data-report__chart-panel">
          <div className="panel-block__heading">
            <div>
              <h2>点位触客情况占比</h2>
              <p>按全部点位触客记录汇总；同一点位的多次触客分别计入。</p>
            </div>
            <div className="map-data-report__chart-actions">
              {notAtHomeDistribution && (
                <button
                  className="map-data-report__chart-detail-button"
                  onClick={() => setIsVisitDetailOpen(true)}
                  type="button"
                >
                  查看详情
                </button>
              )}
              <span className="panel-block__summary">{formatNumber(totalVisitCount)} 次触客</span>
            </div>
          </div>
          <VisitDistributionChart rows={visitDistribution} />
        </section>

        <section className="panel-block map-data-report__chart-panel">
          <div className="panel-block__heading">
            <div>
              <h2>近 30 天点位、任务区与状态趋势</h2>
              <p>点位数、任务区数、已蓄水、已起降、已完成数据实时更新</p>
            </div>
            <span className="panel-block__summary">{latestTrendDate} 截止</span>
          </div>
          <DailyTaskTrendChart rows={dailyTaskTrend} />
        </section>
      </section>
      {isVisitDetailOpen && notAtHomeDistribution && (
        <div
          className="map-data-report__visit-detail-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsVisitDetailOpen(false);
          }}
        >
          <section aria-modal="true" aria-label="不在家触客原因详情" className="map-data-report__visit-detail" role="dialog">
            <header>
              <div>
                <h2>不在家原因详情</h2>
                <p>{formatNumber(notAtHomeDistribution.value)} 次触客</p>
              </div>
              <button aria-label="关闭不在家原因详情" onClick={() => setIsVisitDetailOpen(false)} type="button">×</button>
            </header>
            <div className="map-data-report__visit-detail-list">
              {notAtHomeDistribution.details.map((detail) => (
                <div key={detail.label}>
                  <span>{detail.label}</span>
                  <strong>{formatNumber(detail.value)} 次</strong>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function EChart({ ariaLabel, height, option }: { ariaLabel: string; height: number; option: EChartsOption }) {
  const elementRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return undefined;
    const chart = echarts.init(element, undefined, { renderer: "svg" });
    chart.setOption(option);
    const resizeObserver = new ResizeObserver(() => chart.resize());
    resizeObserver.observe(element);
    return () => {
      resizeObserver.disconnect();
      chart.dispose();
    };
  }, [option]);

  return <div aria-label={ariaLabel} className="map-data-report__echart" ref={elementRef} role="img" style={{ height }} />;
}

function ChartEmpty({ text }: { text: string }) {
  return <div className="map-data-report__chart-empty">{text}</div>;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}
