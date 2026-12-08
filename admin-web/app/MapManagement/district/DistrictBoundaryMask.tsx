import { useEffect, useMemo, useRef, useState } from "react";
import { fetchAmapDistrictBoundary } from "../../Api/AmapApi";
import type { LatLngPoint } from "../core/MapTypes";
import {
  clampPointToDistrictBounds,
  getDistrictBounds,
  type DistrictBoundary,
  type DistrictBounds,
  type DistrictMapCard,
} from "../core/DistrictMapConfig";
import { fitDistrictViewport } from "./DistrictViewport";

type DistrictBoundaryMaskProps = {
  map: MapEngine.Map | null;
  mapCard: DistrictMapCard;
};

type ProjectedMask = {
  width: number;
  height: number;
  visiblePath: string;
};

export function DistrictBoundaryMask({ map, mapCard }: DistrictBoundaryMaskProps) {
  const [boundary, setBoundary] = useState<DistrictBoundary | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [projectedMask, setProjectedMask] = useState<ProjectedMask | null>(null);
  const boundsRef = useRef<DistrictBounds | null>(null);
  const initializedMapRef = useRef<MapEngine.Map | null>(null);
  const isClampingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoadState("loading");
    setBoundary(null);
    setProjectedMask(null);
    boundsRef.current = null;
    initializedMapRef.current = null;

    fetchAmapDistrictBoundary(mapCard.districtId)
      .then((result) => {
        if (cancelled) return;
        if (result.polygons.length === 0) {
          throw new Error(`未找到${mapCard.title}行政区边界`);
        }
        setBoundary({
          id: result.id,
          name: result.name,
          center: result.center,
          polygons: result.polygons,
        });
        setLoadState("ready");
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn("行政区边界加载失败", error);
        setLoadState("error");
      });

    return () => {
      cancelled = true;
    };
  }, [mapCard, loadAttempt]);

  const bounds = useMemo(() => (
    boundary ? getDistrictBounds(boundary.polygons) : null
  ), [boundary]);

  useEffect(() => {
    boundsRef.current = bounds;
  }, [bounds]);

  useEffect(() => {
    if (!map || !boundary || !bounds || boundary.id !== mapCard.districtId) return;
    let active = true;

    function projectMask() {
      const container = map!.getContainer();
      const width = container.clientWidth;
      const height = container.clientHeight;
      const visiblePath = boundary!.polygons
        .map((polygon) => polygonToSvgPath(map!, polygon))
        .filter(Boolean)
        .join(" ");
      setProjectedMask({ width, height, visiblePath });
    }

    function clampCenter() {
      if (isClampingRef.current || !boundsRef.current) return;
      const center = map!.getCenter();
      const clamped = clampPointToDistrictBounds({ lat: center.lat, lng: center.lng }, boundsRef.current);
      if (Math.abs(center.lat - clamped.lat) < 0.000001 && Math.abs(center.lng - clamped.lng) < 0.000001) {
        return;
      }
      isClampingRef.current = true;
      map!.setCenter(new MapEngine.LatLng(clamped.lat, clamped.lng));
      window.setTimeout(() => {
        isClampingRef.current = false;
      }, 0);
    }

    function syncMask() {
      if (!active || map!.isDestroyed()) return;
      clampCenter();
      projectMask();
    }

    if (initializedMapRef.current !== map) {
      fitDistrictViewport(map, bounds);
      initializedMapRef.current = map;
    }

    syncMask();
    map.on("move", syncMask);
    map.on("zoom", syncMask);
    window.addEventListener("resize", syncMask);

    return () => {
      active = false;
      window.removeEventListener("resize", syncMask);
    };
  }, [map, boundary, bounds, mapCard.districtId]);

  if (loadState === "error") {
    return (
      <div className="district-mask-status district-mask-status--error">
        <span>边界服务暂不可用，地图可继续使用</span>
        <button type="button" onClick={() => setLoadAttempt((current) => current + 1)}>
          重试边界
        </button>
      </div>
    );
  }

  if (!projectedMask || !projectedMask.visiblePath) {
    return (
      <div className="district-mask-status">
        正在加载{mapCard.title}边界
      </div>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className="district-cloud-mask"
      height={projectedMask.height}
      viewBox={`0 0 ${projectedMask.width} ${projectedMask.height}`}
      width={projectedMask.width}
    >
      <path
        className="district-cloud-mask__edge district-cloud-mask__edge--halo"
        d={projectedMask.visiblePath}
        fill="none"
      />
      <path
        className="district-cloud-mask__edge district-cloud-mask__edge--line"
        d={projectedMask.visiblePath}
        fill="none"
      />
    </svg>
  );
}

function polygonToSvgPath(map: MapEngine.Map, polygon: LatLngPoint[]): string {
  const points = polygon
    .map((point) => map.projectToContainer(new MapEngine.LatLng(point.lat, point.lng)))
    .filter(Boolean);
  if (points.length < 3) return "";

  if (points.length >= 6) {
    return polygonToSmoothClosedPath(points);
  }

  const [first, ...rest] = points;
  return [
    `M ${formatSvgNumber(first.x)} ${formatSvgNumber(first.y)}`,
    ...rest.map((point) => `L ${formatSvgNumber(point.x)} ${formatSvgNumber(point.y)}`),
    "Z",
  ].join(" ");
}

function polygonToSmoothClosedPath(points: Array<{ x: number; y: number }>): string {
  const smoothing = 0.16;
  const [first] = points;
  const segments = [`M ${formatSvgNumber(first.x)} ${formatSvgNumber(first.y)}`];

  for (let index = 0; index < points.length; index++) {
    const previous = points[(index - 1 + points.length) % points.length];
    const current = points[index];
    const next = points[(index + 1) % points.length];
    const afterNext = points[(index + 2) % points.length];

    const cp1 = {
      x: current.x + (next.x - previous.x) * smoothing,
      y: current.y + (next.y - previous.y) * smoothing,
    };
    const cp2 = {
      x: next.x - (afterNext.x - current.x) * smoothing,
      y: next.y - (afterNext.y - current.y) * smoothing,
    };

    segments.push([
      "C",
      formatSvgNumber(cp1.x),
      formatSvgNumber(cp1.y),
      formatSvgNumber(cp2.x),
      formatSvgNumber(cp2.y),
      formatSvgNumber(next.x),
      formatSvgNumber(next.y),
    ].join(" "));
  }

  segments.push("Z");
  return segments.join(" ");
}

function formatSvgNumber(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "0";
}
