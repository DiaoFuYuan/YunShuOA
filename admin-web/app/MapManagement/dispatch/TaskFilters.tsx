import { useState } from "react";
import type { OperatorKey } from "../wifi/OperatorFilter";
import type { WifiMarkerQuality } from "../wifi/WifiMarkers";
import type { FilterConditions } from "./TaskSelection";

export type TaskFilterConditions = {
  operators: Set<OperatorKey>;
  qualities: Set<WifiMarkerQuality>;
};

type TaskFiltersProps = {
  selectedOperators: Set<OperatorKey>;
  selectedQualities: Set<WifiMarkerQuality>;
  onOperatorChange: (operators: Set<OperatorKey>) => void;
  onQualityChange: (qualities: Set<WifiMarkerQuality>) => void;
};

const OPERATOR_OPTIONS: { key: OperatorKey; label: string; color: string }[] = [
  { key: "电信", label: "A-电信", color: "#1A66FF" },
  { key: "联通", label: "B-联通", color: "#FF4D4D" },
];

const QUALITY_OPTIONS: { key: WifiMarkerQuality; label: string; tone: string }[] = [
  { key: "normal", label: "正常", tone: "#52C41A" },
  { key: "single-poor", label: "单差", tone: "#FAAD14" },
  { key: "double-poor", label: "双差", tone: "#FF4D4D" },
];

export function TaskFilters({
  selectedOperators,
  selectedQualities,
  onOperatorChange,
  onQualityChange,
}: TaskFiltersProps) {
  const [isOpen, setIsOpen] = useState(false);

  function handleToggleOperator(key: OperatorKey) {
    const next = new Set(selectedOperators);
    if (next.has(key)) {
      if (next.size > 1) {
        next.delete(key);
      }
    } else {
      next.add(key);
    }
    onOperatorChange(next);
  }

  function handleToggleQuality(key: WifiMarkerQuality) {
    const next = new Set(selectedQualities);
    if (next.has(key)) {
      if (next.size > 1) {
        next.delete(key);
      }
    } else {
      next.add(key);
    }
    onQualityChange(next);
  }

  function handleReset() {
    onOperatorChange(new Set<OperatorKey>(["电信", "联通"]));
    onQualityChange(new Set<WifiMarkerQuality>(["normal", "single-poor", "double-poor"]));
  }

  const activeFilterCount =
    (selectedOperators.size < 2 ? 1 : 0) +
    (selectedQualities.size < 3 ? 1 : 0);

  return (
    <div className="task-filters">
      <button
        className="task-filters__trigger"
        onClick={() => setIsOpen(!isOpen)}
        title="任务筛选"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
        {activeFilterCount > 0 && (
          <span className="task-filters__badge">{activeFilterCount}</span>
        )}
      </button>

      {isOpen && (
        <div className="task-filters__dropdown">
          <div className="task-filters__section">
            <div className="task-filters__section-title">运营商</div>
            <div className="task-filters__options">
              {OPERATOR_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  className={`task-filters__option ${selectedOperators.has(option.key) ? "task-filters__option--active" : ""}`}
                  onClick={() => handleToggleOperator(option.key)}
                  style={{
                    "--option-color": option.color,
                  } as React.CSSProperties}
                >
                  <span
                    className="task-filters__option-dot"
                    style={{ backgroundColor: option.color }}
                  />
                  <span className="task-filters__option-label">{option.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="task-filters__section">
            <div className="task-filters__section-title">质量等级</div>
            <div className="task-filters__options">
              {QUALITY_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  className={`task-filters__option ${selectedQualities.has(option.key) ? "task-filters__option--active" : ""}`}
                  onClick={() => handleToggleQuality(option.key)}
                  style={{
                    "--option-color": option.tone,
                  } as React.CSSProperties}
                >
                  <span
                    className="task-filters__option-dot"
                    style={{ backgroundColor: option.tone }}
                  />
                  <span className="task-filters__option-label">{option.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="task-filters__footer">
            <button className="task-filters__reset" onClick={handleReset}>
              重置
            </button>
            <button className="task-filters__confirm" onClick={() => setIsOpen(false)}>
              确认
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 根据筛选条件过滤任务列表
 * @param currentDistrictMapId 当前打开的地图 ID（如 "map-chuanshan"），用于区县归属过滤
 */
export function filterTasksByConditions<T extends { filterConditions?: FilterConditions }>(
  tasks: T[],
  selectedOperators: Set<OperatorKey>,
  selectedQualities: Set<WifiMarkerQuality>,
  currentDistrictMapId?: string,
): T[] {
  return tasks.filter((task) => {
    if (!task.filterConditions) {
      return true; // 没有筛选条件的任务始终显示
    }

    // 区县归属过滤：有 districts 的任务，只在其归属地图显示；没有 districts 的老任务所有地图可见
    if (currentDistrictMapId && task.filterConditions.districts && task.filterConditions.districts.length > 0) {
      if (!task.filterConditions.districts.includes(currentDistrictMapId)) {
        return false;
      }
    }

    const hasMatchingOperator = task.filterConditions.operators.some((op) =>
      selectedOperators.has(op),
    );
    const hasMatchingQuality = task.filterConditions.qualities.some((q) =>
      selectedQualities.has(q),
    );

    return hasMatchingOperator && hasMatchingQuality;
  });
}

/** 任务区域只随地图归属变化，不受点位筛选开关影响。 */
export function filterTaskAreasByMap<T extends { filterConditions?: FilterConditions }>(
  tasks: T[],
  mapId: string,
): T[] {
  return tasks.filter((task) => {
    const districts = task.filterConditions?.districts;
    return !districts?.length || districts.includes(mapId);
  });
}
