import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import {
  BarChart,
  FunnelChart,
  LineChart,
  PieChart,
} from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";

/** 看板统一使用的图表色板（与地图数据报表保持一致） */
export const OPERATION_CHART_COLORS = [
  "#2f6fec",
  "#22a06b",
  "#e68a17",
  "#d94b56",
  "#7c5ce0",
  "#1493a7",
  "#c2410c",
  "#0f766e",
];

echarts.use([
  BarChart,
  FunnelChart,
  LineChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
  SVGRenderer,
]);

type OperationChartProps = {
  ariaLabel: string;
  height?: number;
  option: EChartsOption;
  /** 数据为空时显示的占位文案 */
  empty?: boolean;
  emptyText?: string;
};

/**
 * 轻量 ECharts 容器：使用 SVG 渲染 + ResizeObserver，
 * 避免看板在侧边栏折叠 / 窗口缩放时图表尺寸错乱。
 */
export function OperationChart({
  ariaLabel,
  empty = false,
  emptyText = "当前条件下暂无数据",
  height = 260,
  option,
}: OperationChartProps) {
  const elementRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (empty) return undefined;
    const element = elementRef.current;
    if (!element) return undefined;
    const chart = echarts.init(element, undefined, { renderer: "svg" });
    chart.setOption(option, true);
    const resizeObserver = new ResizeObserver(() => chart.resize());
    resizeObserver.observe(element);
    return () => {
      resizeObserver.disconnect();
      chart.dispose();
    };
  }, [empty, option]);

  if (empty) {
    return (
      <div className="operation-chart-empty" role="status">
        {emptyText}
      </div>
    );
  }

  return (
    <div
      aria-label={ariaLabel}
      className="operation-chart-canvas"
      ref={elementRef}
      role="img"
      style={{ height }}
    />
  );
}
