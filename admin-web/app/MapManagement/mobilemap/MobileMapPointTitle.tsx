import { useEffect, useState } from "react";
import { getAmapGlobal } from "../core/AmapSdk";
import type { MobileMapDataset, MobileMapPoint } from "./MobileMapApi";
import { buildMobileMapTaskAreas } from "./MobileMapTaskAreas";
import { routePointKey } from "./MobileMapRoute";

export function getWorkorderPointNumber(point: MobileMapPoint, dataset: MobileMapDataset) {
  const key = routePointKey(point);
  const areas = buildMobileMapTaskAreas(dataset.tasks, dataset.points);
  const matching = areas.filter(area => area.points.some(item => routePointKey(item) === key));
  const area = matching.find(item => item.taskIds.includes(point.taskId)) ?? matching[0];
  if (area) return area.points.findIndex(item => routePointKey(item) === key) + 1;
  return dataset.points.filter(item => item.taskId === point.taskId).findIndex(item => routePointKey(item) === key) + 1;
}

// 与小程序 map_services 的地点提取优先级、200 米查询半径一致。
export function extractWorkorderPlaceName(regeocode: any): string {
  if (Array.isArray(regeocode?.pois) && regeocode.pois.length) return String(regeocode.pois[0].name || "").trim();
  const component = regeocode?.addressComponent ?? {};
  return [component.neighborhood?.name, component.building?.name, component.township]
    .map(value => Array.isArray(value) ? "" : String(value ?? "").trim()).find(Boolean) || "";
}

const placeNameCache = new Map<string, string>();
const placeNameRequests = new Map<string, Promise<string>>();

export function resolveWorkorderPlaceName(point: MobileMapPoint, timeoutMs = 8000): Promise<string> {
  const key = routePointKey(point);
  const cached = placeNameCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = placeNameRequests.get(key);
  if (pending) return pending;
  const amap = getAmapGlobal();
  if (!amap?.Geocoder) return Promise.resolve(String(point.placeName || "").trim());
  const request = new Promise<string>((resolve) => {
    let settled = false;
    const finish = (name = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const value = name.trim();
      if (value) placeNameCache.set(key, value);
      resolve(value);
    };
    const timer = setTimeout(() => finish(String(point.placeName || "")), timeoutMs);
    try {
      const geocoder = new amap.Geocoder({ radius: 200, extensions: "all" });
      geocoder.getAddress([point.longitude, point.latitude], (status: string, result: any) => {
        finish(status === "complete" ? extractWorkorderPlaceName(result?.regeocode) : String(point.placeName || ""));
      });
    } catch { finish(String(point.placeName || "")); }
  }).finally(() => { placeNameRequests.delete(key); });
  placeNameRequests.set(key, request);
  return request;
}

export function MobileMapPointTitle({ point, dataset }: { point: MobileMapPoint; dataset: MobileMapDataset }) {
  const [resolved, setResolved] = useState<{ key: string; name: string } | null>(null);
  const key = routePointKey(point);
  useEffect(() => {
    let active = true;
    void resolveWorkorderPlaceName(point).then(name => { if (active && name) setResolved({ key, name }); });
    return () => { active = false; };
  }, [key, point.longitude, point.latitude]);
  const name = (resolved?.key === key ? resolved.name : "") || point.placeName || "地点识别中";
  return <h1>#{getWorkorderPointNumber(point, dataset)} {name}</h1>;
}
