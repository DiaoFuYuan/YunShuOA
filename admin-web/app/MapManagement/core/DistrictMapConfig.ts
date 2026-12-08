import type { LatLngPoint } from "./MapTypes";
import { img } from "../../../utils/assetPath";

export type DistrictMapScope = "district";

export const DEFAULT_DISTRICT_MAP_ID = "map-chuanshan";

export type DistrictMapCard = {
  id: string;
  title: string;
  parentTitle: string;
  province: "四川省";
  city: "遂宁市";
  districtId: string;
  scope: DistrictMapScope;
  searchRegion: string;
  cardImage: string;
  markers: number;
  members: number;
  createdAt: string;
};

export type DistrictBoundary = {
  id: string;
  name: string;
  center: LatLngPoint;
  polygons: LatLngPoint[][];
};

export type DistrictBounds = {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
};

const CHINA_TIME_ZONE = "Asia/Shanghai";

export function formatChinaDateTime(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: CHINA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${value("year")}/${value("month")}/${value("day")} ${value("hour")}:${value("minute")}`;
}

const createdAt = formatChinaDateTime();

export const DISTRICT_MAP_CARDS: DistrictMapCard[] = [
  {
    id: "map-pengxi",
    title: "蓬溪县地图",
    parentTitle: "四川省遂宁市",
    province: "四川省",
    city: "遂宁市",
    districtId: "510921",
    scope: "district",
    searchRegion: "蓬溪县",
    cardImage: img("map-card-route-bg.webp"),
    markers: 0,
    members: 1,
    createdAt,
  },
  {
    id: "map-shehong",
    title: "射洪市地图",
    parentTitle: "四川省遂宁市",
    province: "四川省",
    city: "遂宁市",
    districtId: "510981",
    scope: "district",
    searchRegion: "射洪市",
    cardImage: img("map-card-shehong.webp"),
    markers: 0,
    members: 1,
    createdAt,
  },
  {
    id: "map-anju",
    title: "安居区地图",
    parentTitle: "四川省遂宁市",
    province: "四川省",
    city: "遂宁市",
    districtId: "510904",
    scope: "district",
    searchRegion: "安居区",
    cardImage: img("map-card-anju.webp"),
    markers: 0,
    members: 1,
    createdAt,
  },
  {
    id: "map-daying",
    title: "大英县地图",
    parentTitle: "四川省遂宁市",
    province: "四川省",
    city: "遂宁市",
    districtId: "510923",
    scope: "district",
    searchRegion: "大英县",
    cardImage: img("map-card-route-bg.webp"),
    markers: 0,
    members: 1,
    createdAt,
  },
  {
    id: "map-chuanshan",
    title: "船山区地图",
    parentTitle: "四川省遂宁市",
    province: "四川省",
    city: "遂宁市",
    districtId: "510903",
    scope: "district",
    searchRegion: "船山区",
    cardImage: img("map-card-chuanshan.webp"),
    markers: 0,
    members: 1,
    createdAt,
  },
];

/** 区县名称 → 地图卡片 ID 映射（用于按用户所属区县控制地图入口可见性） */
export const DISTRICT_NAME_TO_CARD_ID: Record<string, string> = {
  "蓬溪": "map-pengxi",
  "射洪": "map-shehong",
  "安居": "map-anju",
  "大英": "map-daying",
  "船山": "map-chuanshan",
};

/** 根据用户部门名称提取区县名（去掉"分公司"等后缀） */
export function extractDistrictFromDept(deptName: string): string | null {
  if (!deptName) return null;
  // 匹配已知区县名
  for (const district of Object.keys(DISTRICT_NAME_TO_CARD_ID)) {
    if (deptName.includes(district)) return district;
  }
  return null;
}

export function getDistrictMapCard(id: string): DistrictMapCard | undefined {
  return DISTRICT_MAP_CARDS.find((card) => card.id === id);
}

export function normalizeDistrictPolygons(rawPolygon: unknown): LatLngPoint[][] {
  if (!Array.isArray(rawPolygon)) return [];

  if (isFlatCoordinateList(rawPolygon)) {
    const ring = parseFlatCoordinateList(rawPolygon);
    return ring.length >= 3 ? [ring] : [];
  }

  return rawPolygon
    .flatMap((item) => normalizeDistrictPolygons(item))
    .filter((polygon) => polygon.length >= 3);
}

export function getDistrictBounds(polygons: LatLngPoint[][]): DistrictBounds | null {
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLng = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;

  for (const polygon of polygons) {
    for (const point of polygon) {
      minLat = Math.min(minLat, point.lat);
      maxLat = Math.max(maxLat, point.lat);
      minLng = Math.min(minLng, point.lng);
      maxLng = Math.max(maxLng, point.lng);
    }
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return null;
  return { minLat, maxLat, minLng, maxLng };
}

export function clampPointToDistrictBounds(point: LatLngPoint, bounds: DistrictBounds): LatLngPoint {
  return {
    lat: clamp(point.lat, bounds.minLat, bounds.maxLat),
    lng: clamp(point.lng, bounds.minLng, bounds.maxLng),
  };
}

function parseFlatCoordinateList(values: unknown[]): LatLngPoint[] {
  const points: LatLngPoint[] = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    const lng = Number(values[index]);
    const lat = Number(values[index + 1]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      points.push({ lat, lng });
    }
  }
  return points;
}

function isFlatCoordinateList(value: unknown[]): boolean {
  return value.length > 0 && value.every((item) => typeof item === "number");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
