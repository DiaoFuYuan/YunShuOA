import type { DistrictMapCard } from "../core/DistrictMapConfig";
import type { WifiMarkerRow } from "./WifiMarkers";

const WIFI_FULL_DATASET_CACHE_KEY = "wifi:full-dataset:v1";

export function needsDistrictMetadataRefresh(rows: WifiMarkerRow[], mapCard: DistrictMapCard | null): boolean {
  if (!mapCard || rows.length === 0) return false;
  return rows.every((row) => !row.district?.trim());
}

export function getWifiCacheKey(_mapCard: DistrictMapCard | null): string {
  // 所有地图共用同一份完整数据，切换区县时只做本地筛选和渲染。
  return WIFI_FULL_DATASET_CACHE_KEY;
}

export function getWifiDatabaseScopeQuery(
  mapCard: DistrictMapCard | null,
): { city?: string; district?: string } | undefined {
  return getWifiDatabaseScopeQueries(mapCard)[0];
}

export function getWifiDatabaseScopeQueries(
  mapCard: DistrictMapCard | null,
): Array<{ city?: string; district?: string } | undefined> {
  if (!mapCard) return [undefined];
  const city = normalizeDatabaseCityQuery(mapCard.city);
  const districtNames = uniqueStrings([
    mapCard.searchRegion.trim(),
    normalizeDatabaseDistrictQuery(mapCard.searchRegion),
  ]);
  return districtNames.map((district) => ({ city, district }));
}

export function getWifiDatabaseFallbackScopeQueries(
  mapCard: DistrictMapCard | null,
): Array<{ city?: string; district?: string } | undefined> {
  if (!mapCard) return [];
  return [{ city: normalizeDatabaseCityQuery(mapCard.city) }];
}

function normalizeDatabaseCityQuery(city: string): string {
  return city.trim().replace(/市$/u, "");
}

function normalizeDatabaseDistrictQuery(district: string): string {
  return district
    .trim()
    .replace(/[区县市]$/u, "");
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}
