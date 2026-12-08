import type { DistrictMapCard } from "../core/DistrictMapConfig";
import type {
  CEndpointQuality,
  ConnectedDeviceRange,
  EndpointQuality,
  OperatorKey,
} from "./OperatorFilter";
import {
  getWifiMarkerOperatorPrefix,
  type WifiMarkerRow,
} from "./WifiMarkers";

export function filterWifiByOperators(
  rows: WifiMarkerRow[],
  selected: Set<OperatorKey>,
): WifiMarkerRow[] {
  return rows.filter((row) => {
    const prefix = getWifiMarkerOperatorPrefix(row.wifi_operator ?? "");
    if (prefix === "A") return selected.has("电信");
    if (prefix === "B") return selected.has("联通");
    return false;
  });
}

const ALL_ENDPOINT_QUALITY_KEYS = new Set<EndpointQuality>([
  "poor",
  "good",
  "excellent",
]);

export function filterWifiByCEndpointQualities(
  rows: WifiMarkerRow[],
  selected: Set<CEndpointQuality>,
): WifiMarkerRow[] {
  return rows.filter((row) => selected.has(getCEndpointFilterQuality(row)));
}

export type WifiPointFilterControls = {
  cQualities: Set<CEndpointQuality>;
  coverage: Set<EndpointQuality>;
  periods: Set<string>;
  devices: ConnectedDeviceRange;
};

/** 运营商范围内的 C端、覆盖、时段和设备数按 OR 合并；全部关闭时不显示点位。 */
export function filterWifiByAnyPointCondition(
  rows: WifiMarkerRow[],
  controls: WifiPointFilterControls,
): WifiMarkerRow[] {
  const min = normalizeConnectedDeviceCount(controls.devices.min);
  const max = normalizeConnectedDeviceCount(controls.devices.max);
  const hasDeviceRange = min !== null || max !== null;
  const hasActiveCondition = controls.cQualities.size > 0 ||
    controls.coverage.size > 0 ||
    controls.periods.size > 0 ||
    hasDeviceRange;

  if (!hasActiveCondition) return [];

  return rows.filter((row) => {
    const matchesCEndpoint = controls.cQualities.has(getCEndpointFilterQuality(row));
    const coverageQuality = getWifiCoverageQuality(row);
    const matchesCoverage = coverageQuality !== null && controls.coverage.has(coverageQuality);
    const matchesPeriod = controls.periods.has(row.concentration_period?.trim() ?? "");
    const connectedDevices = row.connected_devices ?? 0;
    const matchesDeviceRange = hasDeviceRange &&
      (min === null || connectedDevices >= min) &&
      (max === null || connectedDevices <= max);

    return matchesCEndpoint || matchesCoverage || matchesPeriod || matchesDeviceRange;
  });
}

export function filterWifiByCoverageQualities(
  rows: WifiMarkerRow[],
  selected: Set<EndpointQuality>,
): WifiMarkerRow[] {
  if (selected.size === ALL_ENDPOINT_QUALITY_KEYS.size) return rows;

  return rows.filter((row) => {
    const quality = getWifiCoverageQuality(row);
    return quality !== null && selected.has(quality);
  });
}

export function filterWifiByConcentrationPeriods(
  rows: WifiMarkerRow[],
  selected: Set<string>,
): WifiMarkerRow[] {
  if (selected.size === 0) return rows;

  return rows.filter((row) => selected.has(row.concentration_period?.trim() ?? ""));
}

export function filterWifiByConnectedDeviceRange(
  rows: WifiMarkerRow[],
  range: ConnectedDeviceRange,
): WifiMarkerRow[] {
  const min = normalizeConnectedDeviceCount(range.min);
  const max = normalizeConnectedDeviceCount(range.max);
  if (min === null && max === null) return rows;

  return rows.filter((row) => {
    const connectedDevices = row.connected_devices ?? 0;
    return (min === null || connectedDevices >= min) &&
      (max === null || connectedDevices <= max);
  });
}

export function getCEndpointQuality(
  row: Pick<WifiMarkerRow, "grid_id">,
): EndpointQuality | null {
  const value = normalizeQualityText(row.grid_id);
  if (!value) return null;
  // 部门字段中的“CH端均差”属于 C 端差，C 端差筛选必须包含它。
  if (value.includes("CH端均差")) return "poor";

  const match = value.match(/C端(?:为|[:：])?(差|良|优)/u);
  return match ? qualityTextToKey(match[1]) : null;
}

export function getCEndpointFilterQuality(
  row: Pick<WifiMarkerRow, "grid_id">,
): CEndpointQuality {
  return getCEndpointQuality(row) === "poor" ? "poor" : "no_issue";
}

export function getWifiCoverageQuality(
  row: Pick<WifiMarkerRow, "micro_grid_id">,
): EndpointQuality | null {
  const match = normalizeQualityText(row.micro_grid_id)
    .match(/WIFI覆盖(?:质量)?(?:为|[:：])?(差|良|优)/u);
  return match ? qualityTextToKey(match[1]) : null;
}

function qualityTextToKey(value: string): EndpointQuality {
  if (value === "差") return "poor";
  if (value === "良") return "good";
  return "excellent";
}

function normalizeQualityText(value?: string): string {
  return (value ?? "").replace(/\s+/gu, "").toUpperCase();
}

function normalizeConnectedDeviceCount(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value >= 0 && value <= 99
    ? value
    : null;
}

export function filterWifiByServiceCenters(
  rows: WifiMarkerRow[],
  names: Set<string>,
): WifiMarkerRow[] {
  if (names.size === 0) return [];

  return rows.filter((row) => {
    const serviceCenter = (row.service_center ?? "").trim();
    return names.has(serviceCenter);
  });
}

export function filterWifiByMapCard(
  rows: WifiMarkerRow[],
  mapCard: DistrictMapCard | null,
): WifiMarkerRow[] {
  if (!mapCard) return rows;

  const cityKey = normalizeRegionName(mapCard.city);
  const districtKey = normalizeRegionName(mapCard.searchRegion);
  return rows.filter((row) => {
    const rowCity = normalizeRegionName(row.city);
    const rowDistrict = normalizeRegionName(row.district ?? "");
    const rowServiceCenter = normalizeRegionName(row.service_center ?? "");
    const belongsToCity = rowCity.length === 0 || rowCity.includes(cityKey);
    const belongsToDistrict = [rowDistrict, rowServiceCenter].some((region) => (
      region.length > 0 && (
        region === districtKey ||
        region.includes(districtKey) ||
        districtKey.includes(region)
      )
    ));
    return belongsToCity && belongsToDistrict;
  });
}

function normalizeRegionName(value: string): string {
  return value
    .trim()
    .replace(/地图$/u, "")
    .replace(/分公司$/u, "")
    .replace(/[省市区县\s/／-]/gu, "");
}
