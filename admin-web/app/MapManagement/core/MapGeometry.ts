import type { LatLngPoint } from "./MapTypes";

type Vec2 = { x: number; y: number };

export function computeConvexHull(points: LatLngPoint[]): LatLngPoint[] {
  if (points.length < 3) return [];

  const sorted = [...points].sort((a, b) =>
    a.lng !== b.lng ? a.lng - b.lng : a.lat - b.lat
  );

  const unique: LatLngPoint[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].lng !== sorted[i - 1].lng || sorted[i].lat !== sorted[i - 1].lat) {
      unique.push(sorted[i]);
    }
  }
  if (unique.length < 3) return [];

  const lower: LatLngPoint[] = [];
  for (const point of unique) {
    while (lower.length >= 2 && cross2d(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }

  const upper: LatLngPoint[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const point = unique[i];
    while (upper.length >= 2 && cross2d(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function computeVoronoiCells(
  sites: { name: string; centroid: LatLngPoint }[],
  bounds: [number, number, number, number],
): Map<string, LatLngPoint[]> {
  const cells = new Map<string, LatLngPoint[]>();
  if (sites.length === 0) return cells;

  const [minLng, minLat, maxLng, maxLat] = bounds;
  const bboxPoly: Vec2[] = [
    { x: minLng, y: minLat },
    { x: maxLng, y: minLat },
    { x: maxLng, y: maxLat },
    { x: minLng, y: maxLat },
  ];

  const expandLng = (maxLng - minLng) * 0.5;
  const expandLat = (maxLat - minLat) * 0.5;
  const bigBbox: Vec2[] = [
    { x: minLng - expandLng, y: minLat - expandLat },
    { x: maxLng + expandLng, y: minLat - expandLat },
    { x: maxLng + expandLng, y: maxLat + expandLat },
    { x: minLng - expandLng, y: maxLat + expandLat },
  ];

  for (const site of sites) {
    let cell = bigBbox.map((vertex) => ({ ...vertex }));

    for (const other of sites) {
      if (other.name === site.name) continue;

      const mid = midPoint(site.centroid, other.centroid);
      const siteVec = toVec(site.centroid);
      const midVec = toVec(mid);
      const normal: Vec2 = { x: siteVec.x - midVec.x, y: siteVec.y - midVec.y };

      cell = clipConvexPolygon(cell, midVec, normal);
      if (cell.length < 3) break;
    }

    if (cell.length >= 3) {
      cells.set(
        site.name,
        cell.map((vertex) => ({ lat: vertex.y, lng: vertex.x })),
      );
    }
  }

  if (sites.length === 1 && cells.size === 0) {
    cells.set(
      sites[0].name,
      bboxPoly.map((vertex) => ({ lat: vertex.y, lng: vertex.x })),
    );
  }

  return cells;
}

export function clipPolygonToHull(
  subject: LatLngPoint[],
  clip: LatLngPoint[],
): LatLngPoint[] {
  if (clip.length < 3) return subject;
  if (subject.length < 3) return [];

  let output = subject.map((point) => toVec(point));
  const clipVecs = clip.map((point) => toVec(point));
  const clipArea = signedArea(clipVecs);
  if (clipArea === 0) return [];
  const isClockwise = clipArea < 0;

  for (let i = 0; i < clipVecs.length; i++) {
    const curr = clipVecs[i];
    const next = clipVecs[(i + 1) % clipVecs.length];
    const edge = sub(next, curr);
    const inwardNormal: Vec2 = isClockwise
      ? { x: edge.y, y: -edge.x }
      : { x: -edge.y, y: edge.x };

    output = clipConvexPolygon(output, curr, inwardNormal);
    if (output.length < 3) return [];
  }

  return output.map((vertex) => ({ lat: vertex.y, lng: vertex.x }));
}

export function pointInPolygon(point: LatLngPoint, polygon: LatLngPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (
      pi.lng > point.lng !== pj.lng > point.lng &&
      point.lat < ((pj.lat - pi.lat) * (point.lng - pi.lng)) / (pj.lng - pi.lng) + pi.lat
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function cross2d(origin: LatLngPoint, a: LatLngPoint, b: LatLngPoint): number {
  return (a.lng - origin.lng) * (b.lat - origin.lat) - (a.lat - origin.lat) * (b.lng - origin.lng);
}

function midPoint(a: LatLngPoint, b: LatLngPoint): LatLngPoint {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

function toVec(point: LatLngPoint): Vec2 {
  return { x: point.lng, y: point.lat };
}

function clipConvexPolygon(
  polygon: Vec2[],
  linePoint: Vec2,
  normal: Vec2,
): Vec2[] {
  const output: Vec2[] = [];
  const pointCount = polygon.length;
  if (pointCount === 0) return output;

  for (let i = 0; i < pointCount; i++) {
    const curr = polygon[i];
    const next = polygon[(i + 1) % pointCount];

    const dCurr = dot(sub(curr, linePoint), normal);
    const dNext = dot(sub(next, linePoint), normal);

    if (dCurr >= 0) {
      output.push(curr);
      if (dNext < 0) output.push(intersect(curr, next, linePoint, normal));
    } else if (dNext >= 0) {
      output.push(intersect(curr, next, linePoint, normal));
    }
  }

  return output;
}

function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function signedArea(points: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    area += curr.x * next.y - next.x * curr.y;
  }
  return area / 2;
}

function intersect(p0: Vec2, p1: Vec2, linePoint: Vec2, normal: Vec2): Vec2 {
  const d0 = dot(sub(p0, linePoint), normal);
  const d1 = dot(sub(p1, linePoint), normal);
  const t = d0 / (d0 - d1);
  return {
    x: p0.x + t * (p1.x - p0.x),
    y: p0.y + t * (p1.y - p0.y),
  };
}
