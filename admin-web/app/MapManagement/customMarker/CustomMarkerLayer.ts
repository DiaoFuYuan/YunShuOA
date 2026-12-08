import type { CustomMarkerPoint } from "./CustomMarkerTypes";
import { DEFAULT_CUSTOM_MARKER_ICON } from "./CustomMarkerTypes";

export function renderCustomMarkerLayer(
  map: MapEngine.Map,
  points: CustomMarkerPoint[],
  onMarkerClick: (point: CustomMarkerPoint) => void,
): MapEngine.MultiMarker | null {
  if (points.length === 0) return null;

  const styles: Record<string, MapEngine.MarkerStyle> = {};
  const geometries: MapEngine.MarkerGeometry[] = [];

  for (const point of points) {
    const styleId = `custom-${point.id}`;
    const size = point.markerSize ?? 38;
    styles[styleId] = new MapEngine.MarkerStyle({
      width: size,
      height: size,
      anchor: { x: size / 2, y: size },
      src: getCustomMarkerIconUrl(point),
    });
    geometries.push({
      id: point.id,
      styleId,
      position: new MapEngine.LatLng(point.latitude, point.longitude),
      properties: { point },
    });
  }

  const layer = new MapEngine.MultiMarker({ map, styles, geometries });
  layer.on("click", (event) => {
    event.originalEvent?.stopPropagation();
    const point = event.geometry?.properties?.point as CustomMarkerPoint | undefined;
    if (point) onMarkerClick(point);
  });
  return layer;
}

function getCustomMarkerIconUrl(point: CustomMarkerPoint): string {
  if (point.iconUrl && point.iconUrl !== DEFAULT_CUSTOM_MARKER_ICON) return point.iconUrl;
  return createLocationPinDataUrl(point.color);
}

function createLocationPinDataUrl(color: string): string {
  const svg = `<svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg"><path d="M511.99769563 32A328.5984 328.5984 0 0 0 281.29049563 592.2752L511.99769563 824.384l230.7648-232.1088A328.5984 328.5984 0 0 0 511.99769563 32.0576z m0 474.0288a145.4304 145.4304 0 0 1-145.0656-145.7952v-0.1248a145.3728 145.3728 0 0 1 144.96-145.7952h0.05759999a145.4304 145.4304 0 0 1 145.1136 145.7952v0.1248a145.3728 145.3728 0 0 1-144.88319999 145.7376h-0.1824zM366.93209562 931.0496c0 33.6672 64.944 60.9504 145.0656 60.9504s145.0656-27.2928 145.0656-60.9504-64.9536-60.9504-145.0656-60.9504-145.0656 27.2832-145.0656 60.9504z" fill="${escapeSvgColor(color)}"/></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function escapeSvgColor(color: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#1a66ff";
}
