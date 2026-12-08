// 与 AMap.Geolocation 默认定位标记使用相同的官方图片及像素偏移。
export const AMAP_LOCATION_DOT_URL = "https://a.amap.com/jsapi/static/image/plugin/point.png";

export function getLocationMarkerContent(stale = false) {
  const label = stale ? "上次定位位置，等待更新" : "当前位置";
  return `<span class="mobile-task-map__location-beacon" data-stale="${stale}" role="img" aria-label="${label}" title="${label}"><img class="amap-geolocation-marker mobile-task-map__location-dot" src="${AMAP_LOCATION_DOT_URL}" alt="" /></span>`;
}

export function getLocationMarkerOptions(amap: Record<string, any>) {
  return {
    zIndex: 300,
    offset: new amap.Pixel(-10, -10),
    content: getLocationMarkerContent(),
  };
}
