import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../../common/Icon";
import { getWifiMarkerIcon, type WifiMarkerRow } from "./WifiMarkers";

export type OperatorKey = "联通" | "电信";
export type EndpointQuality = "poor" | "good" | "excellent";
export type CEndpointQuality = "poor" | "no_issue";

export type ConnectedDeviceRange = {
  min: number | null;
  max: number | null;
};

export type OperatorOption = {
  key: OperatorKey;
  label: string;
  icon: string;
};

export const OPERATOR_OPTIONS: OperatorOption[] = [
  {
    key: "联通",
    label: "B",
    icon: getWifiMarkerIcon({ wifi_operator: "中国联通" }),
  },
  {
    key: "电信",
    label: "A",
    icon: getWifiMarkerIcon({ wifi_operator: "中国电信" }),
  },
];

type QualityOption<T extends string> = {
  key: T;
  label: string;
  tone: "normal" | "warning" | "danger";
};

export const ENDPOINT_QUALITY_OPTIONS: Array<QualityOption<EndpointQuality>> = [
  { key: "poor", label: "差", tone: "danger" },
  { key: "good", label: "良", tone: "warning" },
  { key: "excellent", label: "优", tone: "normal" },
];

// C 端点位严格归入“差”或“无问题”之一；CH端均差属于“差”，其余属于“无问题”。
export const C_ENDPOINT_QUALITY_OPTIONS: Array<QualityOption<CEndpointQuality>> = [
  { key: "poor", label: "差", tone: "danger" },
  { key: "no_issue", label: "无问题", tone: "normal" },
];

const ALL_OPERATOR_KEYS = new Set<OperatorKey>(["联通", "电信"]);
const ALL_ENDPOINT_QUALITY_KEYS = new Set<EndpointQuality>([
  "poor",
  "good",
  "excellent",
]);
const DEFAULT_ENDPOINT_QUALITY_KEYS = new Set<EndpointQuality>([
  "poor",
]);
const DEFAULT_C_ENDPOINT_QUALITY_KEYS = new Set<CEndpointQuality>();

export function getDefaultOperatorKeys(): Set<OperatorKey> {
  return getAllOperatorKeys();
}

export function getAllOperatorKeys(): Set<OperatorKey> {
  return new Set(ALL_OPERATOR_KEYS);
}

export function getAllEndpointQualityKeys(): Set<EndpointQuality> {
  return new Set(ALL_ENDPOINT_QUALITY_KEYS);
}

/** 地图默认只聚焦 WiFi 覆盖差点位；良、优由用户按需开启。 */
export function getDefaultEndpointQualityKeys(): Set<EndpointQuality> {
  return new Set(DEFAULT_ENDPOINT_QUALITY_KEYS);
}

export function getDefaultCEndpointQualityKeys(): Set<CEndpointQuality> {
  return new Set(DEFAULT_C_ENDPOINT_QUALITY_KEYS);
}

export function toggleFilterKey<T>(selected: Set<T>, key: T): Set<T> {
  const next = new Set(selected);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export function isPointFilterAvailable(
  selectedServiceCenters: ReadonlySet<string>,
): boolean {
  return selectedServiceCenters.size > 0;
}

type OperatorFilterProps = {
  disabled?: boolean;
  selected: Set<OperatorKey>;
  onChange: (selected: Set<OperatorKey>) => void;
  selectedCEndpointQualities: Set<CEndpointQuality>;
  onCEndpointQualityChange: (selected: Set<CEndpointQuality>) => void;
  selectedWifiCoverageQualities: Set<EndpointQuality>;
  onWifiCoverageQualityChange: (selected: Set<EndpointQuality>) => void;
  selectedConcentrationPeriods: Set<string>;
  onConcentrationPeriodChange: (selected: Set<string>) => void;
  connectedDeviceRange: ConnectedDeviceRange;
  onConnectedDeviceRangeChange: (range: ConnectedDeviceRange) => void;
  wifiRows: WifiMarkerRow[];
};

export function OperatorFilter({
  disabled = false,
  selected,
  onChange,
  selectedCEndpointQualities,
  onCEndpointQualityChange,
  selectedWifiCoverageQualities,
  onWifiCoverageQualityChange,
  selectedConcentrationPeriods,
  onConcentrationPeriodChange,
  connectedDeviceRange,
  onConnectedDeviceRangeChange,
  wifiRows,
}: OperatorFilterProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const concentrationPeriods = useMemo(
    () => getConcentrationPeriods(wifiRows),
    [wifiRows],
  );

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    const availablePeriods = new Set(concentrationPeriods);
    const linkedSelection = new Set(
      [...selectedConcentrationPeriods].filter((period) => availablePeriods.has(period)),
    );
    if (linkedSelection.size !== selectedConcentrationPeriods.size) {
      onConcentrationPeriodChange(linkedSelection);
    }
  }, [concentrationPeriods, onConcentrationPeriodChange, selectedConcentrationPeriods]);

  function handleReset() {
    onChange(getDefaultOperatorKeys());
    onCEndpointQualityChange(getDefaultCEndpointQualityKeys());
    onWifiCoverageQualityChange(getDefaultEndpointQualityKeys());
    onConcentrationPeriodChange(new Set());
    onConnectedDeviceRangeChange({ min: null, max: null });
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  function handleOperatorToggle(operator: OperatorKey) {
    onChange(toggleFilterKey(selected, operator));
  }

  function handleEndpointQualityToggle<T extends string>(
    quality: T,
    current: Set<T>,
    onQualityChange: (selected: Set<T>) => void,
  ) {
    onQualityChange(toggleFilterKey(current, quality));
  }

  function handleConcentrationPeriodToggle(period: string) {
    onConcentrationPeriodChange(toggleFilterKey(selectedConcentrationPeriods, period));
  }

  function handleConnectedDeviceRangeChange(
    key: keyof ConnectedDeviceRange,
    rawValue: string,
  ) {
    // 仅保留前两位半角阿拉伯数字，粘贴内容同样会被规整为 0～99。
    const digits = rawValue.replace(/[^0-9]/gu, "").slice(0, 2);
    if (digits === "") {
      onConnectedDeviceRangeChange({ ...connectedDeviceRange, [key]: null });
      return;
    }

    onConnectedDeviceRangeChange({ ...connectedDeviceRange, [key]: Number(digits) });
  }

  const activeFilterCount =
    Number(selected.size > 0) +
    Number(selectedCEndpointQualities.size > 0) +
    Number(selectedWifiCoverageQualities.size > 0) +
    Number(selectedConcentrationPeriods.size > 0) +
    Number(connectedDeviceRange.min !== null || connectedDeviceRange.max !== null);

  return (
    <div className="operator-filter" ref={containerRef}>
      <button
        className="operator-filter__btn"
        onClick={() => setOpen(true)}
        type="button"
        aria-label={disabled ? "请先选择服务中心" : "点位筛选"}
        disabled={disabled}
        title={disabled ? "请先选择服务中心" : "点位筛选"}
      >
        <Icon name="filter" size={18} />
        {!disabled && activeFilterCount > 0 && (
          <span className="operator-filter__badge">{activeFilterCount}</span>
        )}
      </button>

      {open && (
        <div className="operator-filter__popup">
          <div className="operator-filter__arrow" />
          <div className="operator-filter__title">
            点位筛选
            <button
              className="operator-filter__close"
              onClick={() => setOpen(false)}
              type="button"
              aria-label="关闭"
            >
              ✕
            </button>
          </div>
          <div className="operator-filter__hint">仅显示已开启的运营商，其他条件满足任一项即显示</div>
          <div className="operator-filter__body">
            <div className="operator-filter__section-title">运营商</div>
            <div className="operator-filter__list">
              {OPERATOR_OPTIONS.map((operator) => (
                <FilterItem
                  key={operator.key}
                  checked={selected.has(operator.key)}
                  onClick={() => handleOperatorToggle(operator.key)}
                >
                  <img className="operator-filter__icon" src={operator.icon} alt={operator.label} />
                  <span className="operator-filter__label">{operator.label}</span>
                </FilterItem>
              ))}
            </div>

            <EndpointQualitySection
              title="C端"
              options={C_ENDPOINT_QUALITY_OPTIONS}
              selected={selectedCEndpointQualities}
              onToggle={(quality) => handleEndpointQualityToggle(
                quality,
                selectedCEndpointQualities,
                onCEndpointQualityChange,
              )}
            />
            <EndpointQualitySection
              title="WiFi覆盖"
              options={ENDPOINT_QUALITY_OPTIONS}
              selected={selectedWifiCoverageQualities}
              onToggle={(quality) => handleEndpointQualityToggle(
                quality,
                selectedWifiCoverageQualities,
                onWifiCoverageQualityChange,
              )}
            />

            <div className="operator-filter__section-title operator-filter__section-title--divided">
              WiFi时段
            </div>
            <div className="operator-filter__list">
              {concentrationPeriods.length > 0 ? concentrationPeriods.map((period) => (
                <FilterItem
                  key={period}
                  checked={selectedConcentrationPeriods.has(period)}
                  onClick={() => handleConcentrationPeriodToggle(period)}
                >
                  <span className="operator-filter__label">{period}</span>
                </FilterItem>
              )) : (
                <div className="operator-filter__empty">当前区县暂无 WiFi 时段数据</div>
              )}
            </div>

            <div className="operator-filter__section-title operator-filter__section-title--divided">
              最大手机链接数
            </div>
            <div className="operator-filter__connection-range">
              <input
                aria-label="最小手机链接数"
                inputMode="numeric"
                maxLength={2}
                onChange={(event) => handleConnectedDeviceRangeChange("min", event.target.value)}
                pattern="[0-9]*"
                placeholder="请输入0到99的阿拉伯数字"
                title="仅支持0到99的阿拉伯数字"
                type="text"
                value={connectedDeviceRange.min ?? ""}
              />
              <span>至</span>
              <input
                aria-label="最大手机链接数"
                inputMode="numeric"
                maxLength={2}
                onChange={(event) => handleConnectedDeviceRangeChange("max", event.target.value)}
                pattern="[0-9]*"
                placeholder="请输入0到99的阿拉伯数字"
                title="仅支持0到99的阿拉伯数字"
                type="text"
                value={connectedDeviceRange.max ?? ""}
              />
            </div>
          </div>
          <div className="operator-filter__actions">
            <button className="operator-filter__reset-btn" onClick={handleReset} type="button">
              重置
            </button>
            <button
              className="operator-filter__confirm-btn"
              onClick={() => setOpen(false)}
              type="button"
            >
              确认
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function EndpointQualitySection<T extends string>({
  title,
  options,
  selected,
  onToggle,
}: {
  title: string;
  options: Array<QualityOption<T>>;
  selected: Set<T>;
  onToggle: (quality: T) => void;
}) {
  return (
    <>
      <div className="operator-filter__section-title operator-filter__section-title--divided">
        {title}
      </div>
      <div className="operator-filter__list">
        {options.map((option) => (
          <FilterItem
            key={option.key}
            checked={selected.has(option.key)}
            onClick={() => onToggle(option.key)}
          >
            <span
              className={`operator-filter__quality-dot operator-filter__quality-dot--${option.tone}`}
              aria-hidden="true"
            />
            <span className="operator-filter__label">{option.label}</span>
          </FilterItem>
        ))}
      </div>
    </>
  );
}

function FilterItem({
  checked,
  children,
  onClick,
}: {
  checked: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <div
      className={`operator-filter__item${checked ? " is-checked" : ""}`}
      onClick={onClick}
    >
      {children}
      <span className="operator-filter__toggle">
        <span className="operator-filter__toggle-knob" />
      </span>
    </div>
  );
}

function getConcentrationPeriods(rows: WifiMarkerRow[]): string[] {
  return [...new Set(
    rows
      .map((row) => row.concentration_period?.trim() ?? "")
      .filter(Boolean),
  )].sort((left, right) => (
    getPeriodStart(left) - getPeriodStart(right) || left.localeCompare(right, "zh-CN")
  ));
}

function getPeriodStart(period: string): number {
  const match = period.match(/^(\d{1,2})\s*[~～-]/u);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}
