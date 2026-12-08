/**
 * 运营数据看板 —— ECharts 配置构建器
 *
 * 统一字体、网格、图例与提示框风格，避免每个图表各写一套。
 */
import type { EChartsOption } from "echarts";
import { OPERATION_CHART_COLORS } from "./EChart";

const AXIS_LABEL_COLOR = "#8794a7";
const AXIS_LINE_COLOR = "#dbe3ee";
const SPLIT_LINE_COLOR = "#e7edf5";
const LEGEND_TEXT_COLOR = "#5c6a80";

const BASE_TEXT_STYLE = {
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
};

export type LineSeriesInput = {
  name: string;
  data: number[];
  /** 只画线不填充点；默认 true */
  smooth?: boolean;
  /** 是否使用面积渐变 */
  area?: boolean;
  color?: string;
};

/** 多折线（场景化 / 非场景化趋势） */
export function buildMultiLineOption(
  labels: string[],
  series: LineSeriesInput[],
): EChartsOption {
  return {
    color: OPERATION_CHART_COLORS,
    textStyle: BASE_TEXT_STYLE,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: "#9aa9bd", type: "dashed" } },
    },
    legend: {
      show: series.length > 1,
      top: 0,
      left: 8,
      itemWidth: 10,
      itemHeight: 10,
      itemGap: 16,
      textStyle: { color: LEGEND_TEXT_COLOR, fontSize: 11 },
    },
    grid: {
      top: series.length > 1 ? 40 : 14,
      right: 16,
      bottom: 20,
      left: 10,
      containLabel: true,
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: labels,
      axisLine: { lineStyle: { color: AXIS_LINE_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10, hideOverlap: true },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10 },
      splitLine: { lineStyle: { color: SPLIT_LINE_COLOR, type: "dashed" } },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: series.map((item, index) => ({
      name: item.name,
      type: "line",
      data: item.data,
      smooth: item.smooth ?? true,
      showSymbol: labels.length <= 45,
      symbolSize: 5,
      lineStyle: { width: 2.4, color: item.color ?? OPERATION_CHART_COLORS[index % OPERATION_CHART_COLORS.length] },
      itemStyle: { color: item.color ?? OPERATION_CHART_COLORS[index % OPERATION_CHART_COLORS.length] },
      areaStyle: item.area ? { opacity: series.length > 1 ? 0.08 : 0.16 } : undefined,
      emphasis: { focus: "series" },
    })),
  };
}

export type PieDatum = { name: string; value: number };

/** 环形占比图（构成 / 成功失败占比） */
export function buildDonutOption(
  data: PieDatum[],
  options: { centerTitle?: string; centerSubtext?: string; unit?: string } = {},
): EChartsOption {
  const { centerSubtext = "", centerTitle = "", unit = "" } = options;
  return {
    color: OPERATION_CHART_COLORS,
    textStyle: BASE_TEXT_STYLE,
    title: {
      text: centerTitle,
      subtext: centerSubtext,
      left: "50%",
      top: "36%",
      textAlign: "center",
      textStyle: { color: "#13213c", fontSize: 24, fontWeight: 700 },
      subtextStyle: { color: "#7d899a", fontSize: 11, lineHeight: 18 },
    },
    tooltip: {
      trigger: "item",
      valueFormatter: (value) =>
        `${Number(value).toLocaleString("zh-CN")}${unit}`,
    },
    legend: {
      type: "scroll",
      bottom: 4,
      left: "center",
      itemWidth: 9,
      itemHeight: 9,
      itemGap: 14,
      textStyle: { color: LEGEND_TEXT_COLOR, fontSize: 11 },
      pageIconSize: 10,
    },
    series: [
      {
        type: "pie",
        radius: ["46%", "66%"],
        center: ["50%", "48%"],
        avoidLabelOverlap: true,
        label: { show: false },
        labelLine: { show: false },
        itemStyle: { borderColor: "#fff", borderWidth: 3, borderRadius: 4 },
        emphasis: { scale: true, scaleSize: 6, label: { show: false } },
        data,
      },
    ],
  };
}

export type BarLineInput = {
  categories: string[];
  barName: string;
  barData: number[];
  lines: Array<{ name: string; data: number[]; color?: string }>;
};

/** 柱状 + 折线双轴（区县派单量与转化） */
export function buildBarLineOption(input: BarLineInput): EChartsOption {
  const { categories, barName, barData, lines } = input;
  return {
    color: ["#2f6fec", "#22a06b", "#e68a17", "#d94b56"],
    textStyle: BASE_TEXT_STYLE,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow", shadowStyle: { color: "rgba(47,111,236,0.06)" } },
    },
    legend: {
      top: 0,
      left: 8,
      itemWidth: 10,
      itemHeight: 10,
      itemGap: 16,
      textStyle: { color: LEGEND_TEXT_COLOR, fontSize: 11 },
    },
    grid: { top: 44, right: 16, bottom: 20, left: 12, containLabel: true },
    xAxis: {
      type: "category",
      data: categories,
      axisLine: { lineStyle: { color: AXIS_LINE_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 11 },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10 },
      splitLine: { lineStyle: { color: SPLIT_LINE_COLOR, type: "dashed" } },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [
      {
        name: barName,
        type: "bar",
        data: barData,
        barMaxWidth: 38,
        itemStyle: { color: "#2f6fec", borderRadius: [4, 4, 0, 0] },
      },
      ...lines.map((line, index) => ({
        name: line.name,
        type: "line" as const,
        data: line.data,
        smooth: true,
        showSymbol: true,
        symbolSize: 6,
        lineStyle: {
          width: 2.4,
          color: line.color ?? OPERATION_CHART_COLORS[(index + 1) % OPERATION_CHART_COLORS.length],
        },
        itemStyle: {
          color: line.color ?? OPERATION_CHART_COLORS[(index + 1) % OPERATION_CHART_COLORS.length],
        },
      })),
    ],
  };
}

export type StackedSeries = { name: string; data: number[]; color?: string };

/** 堆叠柱状（区县成功 / 失败 / 待审批） */
export function buildStackedBarOption(
  categories: string[],
  series: StackedSeries[],
  options: { horizontal?: boolean } = {},
): EChartsOption {
  const horizontal = options.horizontal ?? false;
  const categoryAxis = {
    type: "category" as const,
    data: categories,
    axisLine: { lineStyle: { color: AXIS_LINE_COLOR } },
    axisTick: { show: false },
    axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10, hideOverlap: true },
  };
  const valueAxis = {
    type: "value" as const,
    minInterval: 1,
    axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10 },
    splitLine: {
      lineStyle: { color: SPLIT_LINE_COLOR, type: "dashed" as const },
    },
    axisLine: { show: false },
    axisTick: { show: false },
  };

  return {
    color: OPERATION_CHART_COLORS,
    textStyle: BASE_TEXT_STYLE,
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    legend: {
      top: 0,
      left: 8,
      itemWidth: 10,
      itemHeight: 10,
      itemGap: 16,
      textStyle: { color: LEGEND_TEXT_COLOR, fontSize: 11 },
    },
    grid: { top: 44, right: 16, bottom: 20, left: 12, containLabel: true },
    xAxis: horizontal ? valueAxis : categoryAxis,
    yAxis: horizontal ? categoryAxis : valueAxis,
    series: series.map((item, index) => ({
      name: item.name,
      type: "bar" as const,
      stack: "total",
      data: item.data,
      barMaxWidth: 26,
      itemStyle: {
        color: item.color ?? OPERATION_CHART_COLORS[index % OPERATION_CHART_COLORS.length],
        borderRadius: 2,
      },
    })),
  };
}

/** 单指标柱状（区县蓄水量 / 弃降量分开绘图时使用） */
export function buildCategoryBarOption(
  categories: string[],
  name: string,
  data: number[],
  options: { color?: string; unit?: string } = {},
): EChartsOption {
  const color = options.color ?? "#2f6fec";
  return {
    textStyle: BASE_TEXT_STYLE,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      valueFormatter: (value) =>
        `${Number(value).toLocaleString("zh-CN")}${options.unit ?? ""}`,
    },
    grid: { top: 34, right: 16, bottom: 20, left: 12, containLabel: true },
    xAxis: {
      type: "category",
      data: categories,
      axisLine: { lineStyle: { color: AXIS_LINE_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 11 },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10 },
      splitLine: {
        lineStyle: { color: SPLIT_LINE_COLOR, type: "dashed" as const },
      },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [
      {
        name,
        type: "bar",
        data,
        barMaxWidth: 40,
        itemStyle: { color, borderRadius: [4, 4, 0, 0] },
        label: {
          show: true,
          position: "top",
          color: "#526179",
          fontSize: 10,
          formatter: ({ value }) => Number(value).toLocaleString("zh-CN"),
        },
      },
    ],
  };
}

/** 横向排行榜（服务中心 Top N） */
export function buildRankBarOption(
  rows: Array<{ name: string; value: number }>,
  options: { name: string; color?: string; unit?: string } = { name: "数量" },
): EChartsOption {
  const color = options.color ?? "#2f6fec";
  const ordered = [...rows].reverse();
  return {
    textStyle: BASE_TEXT_STYLE,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      valueFormatter: (value) =>
        `${Number(value).toLocaleString("zh-CN")}${options.unit ?? ""}`,
    },
    grid: { top: 12, right: 34, bottom: 12, left: 8, containLabel: true },
    xAxis: {
      type: "value",
      minInterval: 1,
      axisLabel: { color: AXIS_LABEL_COLOR, fontSize: 10 },
      splitLine: { lineStyle: { color: SPLIT_LINE_COLOR, type: "dashed" } },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: "category",
      data: ordered.map((row) => row.name),
      axisLine: { lineStyle: { color: AXIS_LINE_COLOR } },
      axisTick: { show: false },
      axisLabel: { color: "#526179", fontSize: 11 },
    },
    series: [
      {
        name: options.name,
        type: "bar",
        data: ordered.map((row) => row.value),
        barMaxWidth: 16,
        itemStyle: { color, borderRadius: [0, 4, 4, 0] },
        label: {
          show: true,
          position: "right",
          color: "#526179",
          fontSize: 10,
          formatter: ({ value }) => Number(value).toLocaleString("zh-CN"),
        },
      },
    ],
  };
}

/** 转化漏斗（派单 → 打卡 → 蓄水 → 办结） */
export function buildFunnelOption(
  steps: Array<{ name: string; value: number }>,
): EChartsOption {
  return {
    color: OPERATION_CHART_COLORS,
    textStyle: BASE_TEXT_STYLE,
    tooltip: {
      trigger: "item",
      formatter: "{b}：{c}（{d}%）",
    },
    legend: {
      bottom: 0,
      left: "center",
      itemWidth: 9,
      itemHeight: 9,
      itemGap: 12,
      textStyle: { color: LEGEND_TEXT_COLOR, fontSize: 11 },
    },
    series: [
      {
        type: "funnel",
        top: 12,
        bottom: 36,
        left: "8%",
        right: "8%",
        minSize: "18%",
        maxSize: "100%",
        sort: "descending",
        gap: 3,
        label: {
          show: true,
          position: "inside",
          color: "#fff",
          fontSize: 11,
          formatter: ({ name, value }) =>
            `${name} ${Number(value).toLocaleString("zh-CN")}`,
        },
        itemStyle: { borderColor: "#fff", borderWidth: 2 },
        data: steps,
      },
    ],
  };
}
