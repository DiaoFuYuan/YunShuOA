import { useState } from "react";
import type { DashboardFilters } from "./aggregate";
import { DashboardFilters as FilterControls, SegmentedControl } from "./parts";
import { NonScenarioDashboard } from "./NonScenarioDashboard";
import { ScenarioDashboard } from "./ScenarioDashboard";

/** 运营数据口径：场景化（含派单） / 非场景化（仅上传结果） */
export type OperationScope = "scenario" | "nonScenario";

/** 展示单元：总体 / 蓄水 / 弃降 */
export type DashboardUnit = "all" | "storage" | "abandon";

export const OPERATION_SCOPE_LABELS: Record<OperationScope, string> = {
  scenario: "场景化",
  nonScenario: "非场景化",
};

const SCOPES: Array<{ value: OperationScope; label: string }> = [
  { value: "scenario", label: "场景化" },
  { value: "nonScenario", label: "非场景化" },
];

const UNITS: Array<{ value: DashboardUnit; label: string }> = [
  { value: "all", label: "总体" },
  { value: "storage", label: "蓄水" },
  { value: "abandon", label: "弃降" },
];

/**
 * 运营数据看板容器
 *
 * 顶部一行完成口径切换、单元切换与筛选，下方只渲染当前单元。
 */
export function OperationDashboard({
  scope,
  filters,
  onFilterChange,
  onScopeChange,
}: {
  scope: OperationScope;
  filters: DashboardFilters;
  onFilterChange: (next: Partial<DashboardFilters>) => void;
  onScopeChange: (next: OperationScope) => void;
}) {
  const [unit, setUnit] = useState<DashboardUnit>("all");

  return (
    <section className="operation-dashboard-shell">
      <div className="operation-toolbar">
        <SegmentedControl
          label="统计口径"
          onChange={onScopeChange}
          options={SCOPES}
          value={scope}
        />
        <span className="operation-toolbar__spacer" />
        <SegmentedControl
          label="展示单元"
          onChange={setUnit}
          options={UNITS}
          value={unit}
        />
        <FilterControls filters={filters} onChange={onFilterChange} />
      </div>

      {scope === "scenario" ? (
        <ScenarioDashboard filters={filters} unit={unit} />
      ) : (
        <NonScenarioDashboard filters={filters} unit={unit} />
      )}
    </section>
  );
}

export type { DashboardFilters };
export { EMPTY_DASHBOARD_FILTERS } from "./aggregate";
