/**
 * ServiceCenterPolygons.ts — 服务中心区域多边形管理
 *
 * 职责：
 * - 按 service_center 分组 WiFi 标记点
 * - 用 DBSCAN 将同一服务中心的离散点群拆成多个片区
 * - 用带缓冲凸包生成覆盖区域，确保服务中心点位不会被裁掉
 * - 创建 MapEngine.MultiPolygon 图层并管理生命周期
 */

import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import type { LatLngPoint } from "../core/MapTypes";
import {
  clipPolygonToHull,
  computeConvexHull,
  computeVoronoiCells,
  pointInPolygon,
} from "../core/MapGeometry";

const SERVICE_CENTER_CLUSTER_EPS_METERS = 2500;
const SERVICE_CENTER_CLUSTER_MIN_POINTS = 3;
const SERVICE_CENTER_HULL_PADDING_METERS = 160;
const SERVICE_CENTER_HULL_PADDING_SEGMENTS = 8;
const METERS_PER_DEGREE_LAT = 111_320;

export type ServiceCenterGroup = {
  id: string;
  name: string;
  regionIndex: number;
  regionCount: number;
  markerCount: number;
  /** 最终渲染的多边形顶点（有序闭合前路径） */
  points: LatLngPoint[];
  /** 一个片区被去重叠裁剪后可能拆成多个多边形 */
  polygons: LatLngPoint[][];
  centroid: LatLngPoint;
};

export type ServiceCenterLayerInfo = {
  id: string;
  name: string;
  layer: MapEngine.MultiPolygon;
  colorIndex: number;
  visible: boolean;
  centroid: LatLngPoint;
};

/* ---------- 调色板 ---------- */

const SERVICE_CENTER_COLORS = [
  { fill: "rgba(255, 77, 77, 0.12)", stroke: "rgba(255, 77, 77, 0.55)" },
  { fill: "rgba(26, 102, 255, 0.12)", stroke: "rgba(26, 102, 255, 0.55)" },
  { fill: "rgba(32, 178, 107, 0.12)", stroke: "rgba(32, 178, 107, 0.55)" },
  { fill: "rgba(244, 122, 35, 0.12)", stroke: "rgba(244, 122, 35, 0.55)" },
  { fill: "rgba(153, 51, 255, 0.12)", stroke: "rgba(153, 51, 255, 0.55)" },
  { fill: "rgba(0, 180, 180, 0.12)", stroke: "rgba(0, 180, 180, 0.55)" },
  { fill: "rgba(220, 50, 140, 0.12)", stroke: "rgba(220, 50, 140, 0.55)" },
  { fill: "rgba(100, 140, 50, 0.12)", stroke: "rgba(100, 140, 50, 0.55)" },
];

/* ==================================================================
 * 第 4 步：综合分组与区域生成
 * ================================================================== */

/**
 * 按 service_center 分组，为每组生成覆盖区域多边形。
 *
 * 流程：
 *   1. 按 service_center 分组，过滤空值
 *   2. 对每个服务中心内部做 DBSCAN 空间聚类，噪声点保留为独立小片区
 *   3. 计算每个片区的带缓冲覆盖凸包 + 质心
 *   4. 基于所有质心做 Voronoi 空间划分，裁剪到对应凸包
 *   5. 验证裁剪后所有自身点位仍在区域内，若被切掉则回退到原始凸包。
 *      宁可接受少量重叠，也不丢失本服务中心的点位。
 */
export function groupByServiceCenter(rows: WifiMarkerRow[]): ServiceCenterGroup[] {
  // ---- 第 1 步：分组 ----
  const groupMap = new Map<string, LatLngPoint[]>();
  for (const row of rows) {
    const name = (row.service_center ?? "").trim();
    if (!name) continue;
    let pts = groupMap.get(name);
    if (!pts) {
      pts = [];
      groupMap.set(name, pts);
    }
    pts.push({ lat: row.latitude, lng: row.longitude });
  }

  // 没有 service_center 数据：可能是后端未重启或缓存数据是旧格式
  if (groupMap.size === 0) {
    console.warn("服务中心区域：数据中没有 service_center 字段，请确认后端已重启");
    return [];
  }

  // 对每个服务中心内部做 DBSCAN 聚类，避免离散点群被一个大凸包强行连起来
  const validEntries: {
    id: string;
    name: string;
    points: LatLngPoint[];
    regionIndex: number;
    regionCount: number;
    markerCount: number;
  }[] = [];
  for (const [name, points] of groupMap) {
    const clusters = clusterServiceCenterPoints(points).filter((cluster) => cluster.length > 0);
    clusters.forEach((cluster, index) => {
      validEntries.push({
        id: buildServiceCenterRegionId(name, index),
        name,
        points: cluster,
        regionIndex: index,
        regionCount: clusters.length,
        markerCount: cluster.length,
      });
    });
  }
  if (validEntries.length === 0) return [];

  // ---- 第 2 步：计算覆盖凸包 + 质心 ----
  type SiteInfo = {
    id: string;
    name: string;
    points: LatLngPoint[];
    hull: LatLngPoint[];
    centroid: LatLngPoint;
    regionIndex: number;
    regionCount: number;
    markerCount: number;
  };

  const sites: SiteInfo[] = [];
  for (const { id, name, points, regionIndex, regionCount, markerCount } of validEntries) {
    const hull = computeCoverageHull(points);
    if (hull.length < 3) continue;
    const centroid = computeCentroidLatLng(hull);
    sites.push({ id, name, points, hull, centroid, regionIndex, regionCount, markerCount });
  }
  if (sites.length === 0) return [];

  // ---- 第 3 步：Voronoi 空间划分 + 裁剪到覆盖凸包 ----
  // 基于所有片区质心做 Voronoi 划分，确保各区域不重叠；
  // 再将每个 Voronoi 单元裁剪到对应覆盖凸包内。
  // 关键：裁剪后必须验证该服务中心所有点位仍在区域内，
  // 若 Voronoi 边界切掉了自身点位，则回退到原始凸包（宁可接受重叠也不丢点）。

  const allHullVertices = sites.flatMap((s) => s.hull);
  const bounds = computeBoundingBox(allHullVertices);

  const voronoiSites = sites.map((s) => ({ name: s.id, centroid: s.centroid }));
  const voronoiCells = computeVoronoiCells(voronoiSites, bounds);

  return sites.map((site) => {
    const voronoiCell = voronoiCells.get(site.id);
    let finalPolygons: LatLngPoint[][] = [site.hull]; // 默认回退：原始凸包

    if (voronoiCell && voronoiCell.length >= 3) {
      const clipped = clipPolygonToHull(voronoiCell, site.hull);
      if (clipped.length >= 3) {
        // 验证：该服务中心所有点位是否都在裁剪后的区域内
        const allPointsInside = site.points.every((p) => pointInPolygon(p, clipped));
        if (allPointsInside) {
          finalPolygons = [clipped];
        }
        // 若不全部在内，说明 Voronoi 边界切割了自身点位分布，
        // 回退到原始凸包以保证点位不被排除
      }
    }

    return {
      id: site.id,
      name: site.name,
      regionIndex: site.regionIndex,
      regionCount: site.regionCount,
      markerCount: site.markerCount,
      points: finalPolygons[0],
      polygons: finalPolygons,
      centroid: site.centroid,
    };
  });
}

/* ---------- 辅助 ---------- */

function clusterServiceCenterPoints(points: LatLngPoint[]): LatLngPoint[][] {
  if (points.length === 0) return [];
  if (points.length < SERVICE_CENTER_CLUSTER_MIN_POINTS) return [points];

  const spatialIndex = buildSpatialIndex(points);
  const clusters: number[][] = [];
  const visited = new Set<number>();
  const assigned = new Set<number>();

  for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
    if (visited.has(pointIndex)) continue;

    visited.add(pointIndex);
    const neighbors = findNeighborIndexes(points, pointIndex, spatialIndex);
    if (neighbors.length < SERVICE_CENTER_CLUSTER_MIN_POINTS) continue;

    const cluster: number[] = [];
    expandDbscanCluster(points, spatialIndex, pointIndex, neighbors, cluster, visited, assigned);
    clusters.push(cluster);
  }

  const clustered = clusters.map((cluster) => cluster.map((index) => points[index]));

  for (let index = 0; index < points.length; index++) {
    if (!assigned.has(index)) clustered.push([points[index]]);
  }

  return clustered;
}

function expandDbscanCluster(
  points: LatLngPoint[],
  spatialIndex: SpatialIndex,
  pointIndex: number,
  neighbors: number[],
  cluster: number[],
  visited: Set<number>,
  assigned: Set<number>,
): void {
  cluster.push(pointIndex);
  assigned.add(pointIndex);

  const queue = [...neighbors];
  const queued = new Set(queue);

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
    const neighborIndex = queue[queueIndex];

    if (!visited.has(neighborIndex)) {
      visited.add(neighborIndex);
      const nextNeighbors = findNeighborIndexes(points, neighborIndex, spatialIndex);
      if (nextNeighbors.length >= SERVICE_CENTER_CLUSTER_MIN_POINTS) {
        for (const nextNeighbor of nextNeighbors) {
          if (!queued.has(nextNeighbor)) {
            queue.push(nextNeighbor);
            queued.add(nextNeighbor);
          }
        }
      }
    }

    if (!assigned.has(neighborIndex)) {
      cluster.push(neighborIndex);
      assigned.add(neighborIndex);
    }
  }
}

type SpatialIndex = {
  cells: Map<string, number[]>;
  latStep: number;
  lngStep: number;
};

function buildSpatialIndex(points: LatLngPoint[]): SpatialIndex {
  const meanLat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
  const lngMeters = Math.max(
    METERS_PER_DEGREE_LAT * Math.cos(degreesToRadians(meanLat)),
    1,
  );
  const latStep = SERVICE_CENTER_CLUSTER_EPS_METERS / METERS_PER_DEGREE_LAT;
  const lngStep = SERVICE_CENTER_CLUSTER_EPS_METERS / lngMeters;
  const cells = new Map<string, number[]>();

  points.forEach((point, index) => {
    const key = getSpatialCellKey(point, latStep, lngStep);
    const cell = cells.get(key);
    if (cell) {
      cell.push(index);
    } else {
      cells.set(key, [index]);
    }
  });

  return { cells, latStep, lngStep };
}

function findNeighborIndexes(
  points: LatLngPoint[],
  pointIndex: number,
  spatialIndex: SpatialIndex,
): number[] {
  const neighbors: number[] = [];
  const point = points[pointIndex];
  const latCell = Math.floor(point.lat / spatialIndex.latStep);
  const lngCell = Math.floor(point.lng / spatialIndex.lngStep);

  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLng = -1; dLng <= 1; dLng++) {
      const cell = spatialIndex.cells.get(`${latCell + dLat}:${lngCell + dLng}`);
      if (!cell) continue;

      for (const index of cell) {
        if (distanceMeters(point, points[index]) <= SERVICE_CENTER_CLUSTER_EPS_METERS) {
          neighbors.push(index);
        }
      }
    }
  }

  return neighbors;
}

function getSpatialCellKey(point: LatLngPoint, latStep: number, lngStep: number): string {
  return `${Math.floor(point.lat / latStep)}:${Math.floor(point.lng / lngStep)}`;
}

function distanceMeters(a: LatLngPoint, b: LatLngPoint): number {
  const earthRadiusMeters = 6371008.8;
  const lat1 = degreesToRadians(a.lat);
  const lat2 = degreesToRadians(b.lat);
  const dLat = degreesToRadians(b.lat - a.lat);
  const dLng = degreesToRadians(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;

  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function buildServiceCenterRegionId(name: string, index: number): string {
  return `${name}::${index + 1}`;
}

function computeCoverageHull(points: LatLngPoint[]): LatLngPoint[] {
  const unique = uniqueLatLngPoints(points);
  if (unique.length === 0) return [];

  const hullSeeds = unique.length >= 3 ? computeConvexHull(unique) : unique;
  if (hullSeeds.length === 0) return [];

  const bufferedPoints: LatLngPoint[] = [];
  for (const point of hullSeeds) {
    bufferedPoints.push(...createPointBuffer(point, SERVICE_CENTER_HULL_PADDING_METERS));
  }

  return computeConvexHull(bufferedPoints);
}

function uniqueLatLngPoints(points: LatLngPoint[]): LatLngPoint[] {
  const seen = new Set<string>();
  const unique: LatLngPoint[] = [];
  for (const point of points) {
    const key = `${point.lat}:${point.lng}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(point);
  }
  return unique;
}

function createPointBuffer(center: LatLngPoint, radiusMeters: number): LatLngPoint[] {
  const points: LatLngPoint[] = [];
  for (let i = 0; i < SERVICE_CENTER_HULL_PADDING_SEGMENTS; i++) {
    const angle = (Math.PI * 2 * i) / SERVICE_CENTER_HULL_PADDING_SEGMENTS;
    points.push(offsetLatLng(center, Math.cos(angle) * radiusMeters, Math.sin(angle) * radiusMeters));
  }
  return points;
}

function offsetLatLng(point: LatLngPoint, eastMeters: number, northMeters: number): LatLngPoint {
  const lngMeters = Math.max(
    METERS_PER_DEGREE_LAT * Math.cos(degreesToRadians(point.lat)),
    1,
  );
  return {
    lat: point.lat + northMeters / METERS_PER_DEGREE_LAT,
    lng: point.lng + eastMeters / lngMeters,
  };
}

/** 计算多边形顶点集的边界框 [minLng, minLat, maxLng, maxLat] */
function computeBoundingBox(points: LatLngPoint[]): [number, number, number, number] {
  let minLng = Infinity, minLat = Infinity;
  let maxLng = -Infinity, maxLat = -Infinity;
  for (const p of points) {
    if (p.lng < minLng) minLng = p.lng;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lng > maxLng) maxLng = p.lng;
    if (p.lat > maxLat) maxLat = p.lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

function computeCentroidLatLng(points: LatLngPoint[]): LatLngPoint {
  let sumLat = 0, sumLng = 0;
  for (const p of points) {
    sumLat += p.lat;
    sumLng += p.lng;
  }
  return { lat: sumLat / points.length, lng: sumLng / points.length };
}

export function computeCentroid(path: MapEngine.LatLng[]): LatLngPoint {
  let sumLat = 0, sumLng = 0;
  for (const p of path) {
    sumLat += p.lat;
    sumLng += p.lng;
  }
  return path.length > 0
    ? { lat: sumLat / path.length, lng: sumLng / path.length }
    : { lat: 0, lng: 0 };
}

/* ==================================================================
 * 第 5 步：多边形渲染
 * ================================================================== */

let _nextColorIndex = 0;

export function addServiceCenterPolygon(
  map: MapEngine.Map,
  name: string,
  hull: LatLngPoint[],
  colorIndex?: number,
  id = name,
  polygons: LatLngPoint[][] = [hull],
): ServiceCenterLayerInfo {
  const idx = colorIndex ?? (_nextColorIndex % SERVICE_CENTER_COLORS.length);
  if (colorIndex === undefined) _nextColorIndex += 1;

  const color = SERVICE_CENTER_COLORS[idx % SERVICE_CENTER_COLORS.length];
  const styleId = `sc-style-${idx}`;

  const styles: Record<string, MapEngine.PolygonStyle> = {
    [styleId]: new MapEngine.PolygonStyle({
      color: color.fill,
      strokeColor: "rgba(0, 0, 0, 0)",
      strokeWidth: 0,
      showBorder: false,
      zIndex: 50,
    }),
  };

  const geometries: MapEngine.PolygonGeometry[] = polygons
    .filter((polygon) => polygon.length >= 3)
    .map((polygon, polygonIndex) => {
      const path = polygon.map((p) => new MapEngine.LatLng(p.lat, p.lng));
      if (path.length > 0) path.push(path[0]);

      return {
        id: `sc-${idx}-${id}-${polygonIndex}`,
        styleId,
        paths: [path],
        properties: { name },
      };
    });

  const centroid = computeCentroid(
    polygons.flat().map((p) => new MapEngine.LatLng(p.lat, p.lng)),
  );

  const layer = new MapEngine.MultiPolygon({
    map,
    styles,
    geometries,
  });

  return { id, name, layer, colorIndex: idx, visible: true, centroid };
}

export function clearServiceCenterPolygons(layers: ServiceCenterLayerInfo[]): void {
  for (const info of layers) {
    info.layer.destroy();
  }
  layers.length = 0;
}
