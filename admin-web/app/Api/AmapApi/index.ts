import { getAmapGlobal, loadAmapSdk } from "../../MapManagement/core/AmapSdk";
import type { LatLngPoint } from "../../MapManagement/core/MapTypes";

/** 地点搜索建议结果 */
export type PlaceSuggestion = {
  id: string;
  title: string;
  address: string;
  location: { lat: number; lng: number };
};

export type ReverseGeocodeResult = {
  name: string;
  address: string;
};

export type AmapDistrictBoundary = {
  id: string;
  name: string;
  center: LatLngPoint;
  polygons: LatLngPoint[][];
};

type DistrictBoundaryCacheEntry = {
  cachedAt: number;
  value: AmapDistrictBoundary;
};

const AMAP_SERVICE_TIMEOUT_MS = 8_000;
const AMAP_SERVICE_MAX_ATTEMPTS = 2;
const AMAP_SERVICE_RETRY_DELAY_MS = 300;
const DISTRICT_BOUNDARY_CACHE_PREFIX = "map-management:amap-district:v1:";
const DISTRICT_BOUNDARY_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const districtBoundaryMemoryCache = new Map<string, AmapDistrictBoundary>();
const districtBoundaryRequests = new Map<string, Promise<AmapDistrictBoundary>>();

/** 通过高德 JS API AutoComplete 插件获取地点输入提示。 */
export async function fetchPlaceSuggestion(
  keyword: string,
  region?: string,
): Promise<PlaceSuggestion[]> {
  if (!keyword.trim()) return [];
  const amap = await requireAmap();

  return requestAmapService("地点搜索", () => (
    new Promise<PlaceSuggestion[]>((resolve, reject) => {
      const autoComplete = new amap.AutoComplete({
        city: region ?? "遂宁市",
        citylimit: true,
      });
      autoComplete.search(keyword.trim(), (status: string, result: any) => {
        if (status !== "complete") {
          reject(new Error(result?.info || "高德地点搜索失败"));
          return;
        }

        const suggestions = (result?.tips ?? [])
          .map((tip: any, index: number) => {
            const location = readLngLat(tip.location);
            if (!location) return null;
            return {
              id: String(tip.id || `${tip.name || "place"}-${index}`),
              title: String(tip.name || ""),
              address: normalizeAddress(tip.address, tip.district),
              location,
            } satisfies PlaceSuggestion;
          })
          .filter((item: PlaceSuggestion | null): item is PlaceSuggestion => item !== null);
        resolve(suggestions);
      });
    })
  ));
}

/** 通过高德 JS API Geocoder 插件把 GCJ-02 经纬度解析为地点。 */
export async function fetchReverseGeocode(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult | null> {
  const amap = await requireAmap();

  return requestAmapService("逆地址解析", () => (
    new Promise<ReverseGeocodeResult | null>((resolve, reject) => {
      const geocoder = new amap.Geocoder({ radius: 1000, extensions: "all" });
      geocoder.getAddress([lng, lat], (status: string, result: any) => {
        if (status !== "complete") {
          reject(new Error(result?.info || "高德逆地址解析失败"));
          return;
        }

        const regeocode = result?.regeocode;
        if (!regeocode) {
          resolve(null);
          return;
        }

        const address = String(regeocode.formattedAddress || "").trim();
        const component = regeocode.addressComponent ?? {};
        const firstPoi = Array.isArray(regeocode.pois) ? regeocode.pois[0] : undefined;
        const name = firstNonEmpty(
          firstPoi?.name,
          component.building,
          component.neighborhood,
          component.street,
          component.township,
          address,
        );

        resolve(name || address ? { name: name || address, address: address || name } : null);
      });
    })
  ));
}

/** 通过高德 JS API DistrictSearch 插件获取指定行政区完整边界。 */
export async function fetchAmapDistrictBoundary(adcode: string): Promise<AmapDistrictBoundary> {
  const memoryValue = districtBoundaryMemoryCache.get(adcode);
  if (memoryValue) return memoryValue;

  const cached = readDistrictBoundaryCache(adcode);
  if (cached && Date.now() - cached.cachedAt <= DISTRICT_BOUNDARY_CACHE_TTL_MS) {
    districtBoundaryMemoryCache.set(adcode, cached.value);
    return cached.value;
  }

  const pending = districtBoundaryRequests.get(adcode);
  if (pending) return pending;

  const request = fetchFreshDistrictBoundary(adcode)
    .then((value) => {
      districtBoundaryMemoryCache.set(adcode, value);
      writeDistrictBoundaryCache(adcode, value);
      return value;
    })
    .catch((error) => {
      if (cached) {
        console.warn("高德行政区边界请求失败，已使用本地缓存", error);
        districtBoundaryMemoryCache.set(adcode, cached.value);
        return cached.value;
      }
      throw error;
    })
    .finally(() => {
      districtBoundaryRequests.delete(adcode);
    });

  districtBoundaryRequests.set(adcode, request);
  return request;
}

async function fetchFreshDistrictBoundary(adcode: string): Promise<AmapDistrictBoundary> {
  const amap = await requireAmap();
  return requestAmapService("行政区边界查询", () => (
    new Promise<AmapDistrictBoundary>((resolve, reject) => {
      const districtSearch = new amap.DistrictSearch({
        subdistrict: 0,
        extensions: "all",
      });
      districtSearch.search(adcode, (status: string, result: any) => {
        if (status !== "complete") {
          reject(new Error(result?.info || "高德行政区边界查询失败"));
          return;
        }

        const item = result?.districtList?.[0];
        const center = readLngLat(item?.center);
        const polygons = normalizeAmapBoundaries(item?.boundaries);
        if (!item || !center || polygons.length === 0) {
          reject(new Error(`未找到行政区 ${adcode} 的高德边界数据`));
          return;
        }

        resolve({
          id: String(item.adcode || adcode),
          name: String(item.name || adcode),
          center,
          polygons,
        });
      });
    })
  ));
}

async function requestAmapService<T>(label: string, request: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= AMAP_SERVICE_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await withTimeout(request(), AMAP_SERVICE_TIMEOUT_MS, `${label}请求超时`);
    } catch (error) {
      lastError = error;
      if (attempt < AMAP_SERVICE_MAX_ATTEMPTS) {
        await delay(AMAP_SERVICE_RETRY_DELAY_MS);
      }
    }
  }

  const reason = lastError instanceof Error ? lastError.message : "未知错误";
  throw new Error(`${label}失败，已自动重试：${reason}`);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timeoutId);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeoutId);
        reject(error);
      },
    );
  });
}

function delay(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function readDistrictBoundaryCache(adcode: string): DistrictBoundaryCacheEntry | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${DISTRICT_BOUNDARY_CACHE_PREFIX}${adcode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DistrictBoundaryCacheEntry>;
    const value = normalizeCachedBoundary(parsed.value);
    return value && Number.isFinite(parsed.cachedAt)
      ? { cachedAt: Number(parsed.cachedAt), value }
      : null;
  } catch {
    return null;
  }
}

function writeDistrictBoundaryCache(adcode: string, value: AmapDistrictBoundary): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entry: DistrictBoundaryCacheEntry = { cachedAt: Date.now(), value };
    localStorage.setItem(`${DISTRICT_BOUNDARY_CACHE_PREFIX}${adcode}`, JSON.stringify(entry));
  } catch (error) {
    console.warn("行政区边界缓存写入失败", error);
  }
}

function normalizeCachedBoundary(value: unknown): AmapDistrictBoundary | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Partial<AmapDistrictBoundary>;
  const center = readLngLat(source.center);
  const polygons = normalizeAmapBoundaries(source.polygons);
  if (!center || polygons.length === 0) return null;
  return {
    id: String(source.id || ""),
    name: String(source.name || ""),
    center,
    polygons,
  };
}

export function resetAmapServiceStateForTests(): void {
  districtBoundaryMemoryCache.clear();
  districtBoundaryRequests.clear();
}

async function requireAmap(): Promise<Record<string, any>> {
  await loadAmapSdk();
  const amap = getAmapGlobal();
  if (!amap) throw new Error("高德 JS API 尚未就绪");
  return amap;
}

function normalizeAmapBoundaries(boundaries: unknown): LatLngPoint[][] {
  if (!Array.isArray(boundaries)) return [];
  return boundaries
    .map((boundary) => Array.isArray(boundary)
      ? boundary.map(readLngLat).filter((point): point is LatLngPoint => point !== null)
      : [])
    .filter((polygon) => polygon.length >= 3);
}

function readLngLat(value: any): LatLngPoint | null {
  if (!value) return null;
  const lng = typeof value.getLng === "function" ? value.getLng() : Array.isArray(value) ? value[0] : value.lng;
  const lat = typeof value.getLat === "function" ? value.getLat() : Array.isArray(value) ? value[1] : value.lat;
  const parsedLng = Number(lng);
  const parsedLat = Number(lat);
  return Number.isFinite(parsedLat) && Number.isFinite(parsedLng)
    ? { lat: parsedLat, lng: parsedLng }
    : null;
}

function normalizeAddress(address: unknown, district: unknown): string {
  const addressText = typeof address === "string" ? address.trim() : "";
  const districtText = typeof district === "string" ? district.trim() : "";
  return addressText || districtText;
}

function firstNonEmpty(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}
