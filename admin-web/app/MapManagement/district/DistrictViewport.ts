import type { DistrictBounds } from "../core/DistrictMapConfig";

/** 仅在进入地图时调用；使用行政区范围，不依赖点位加载或服务中心选择。 */
export function fitDistrictViewport(map: MapEngine.Map, district: DistrictBounds): void {
  const bounds = new MapEngine.LatLngBounds();
  bounds.extend(new MapEngine.LatLng(district.minLat, district.minLng));
  bounds.extend(new MapEngine.LatLng(district.maxLat, district.maxLng));
  const container = map.getContainer();
  const padding = Math.min(80, Math.max(16, Math.floor(Math.min(container.clientWidth, container.clientHeight) * 0.1)));
  map.fitBounds(bounds, { padding });
}
