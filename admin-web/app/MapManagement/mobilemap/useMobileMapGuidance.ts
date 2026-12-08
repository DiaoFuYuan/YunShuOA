import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { getAmapGlobal } from "../core/AmapSdk";
import type { MobileMapPoint } from "./MobileMapApi";
import type { attachMobileMapLocation } from "./MobileMapLocation";
import { createMobileMapGuide, initialGuideState } from "./MobileMapGuide";
import { routePointKey, searchRouteLeg, type RouteMode } from "./MobileMapRoute";

export function useMobileMapGuidance(mapRef: MutableRefObject<any>, locationRef: MutableRefObject<ReturnType<typeof attachMobileMapLocation> | null>, target: MobileMapPoint | undefined, mode: RouteMode) {
  const [active, setActive] = useState(false);
  const [state, setState] = useState(initialGuideState);
  const controller = useRef<ReturnType<typeof createMobileMapGuide> | null>(null);
  const targetKey = target ? routePointKey(target) : "";
  const stop = useCallback(() => { controller.current?.dispose(); controller.current = null; setActive(false); }, []);
  useEffect(() => {
    if (!active) return;
    if (!target) { stop(); return; }
    const map = mapRef.current, location = locationRef.current, amap = getAmapGlobal();
    if (!map || !location || !amap) { setState({ ...initialGuideState, status: "error", message: "地图尚未就绪，请停止引导后重试" }); return; }
    let line: any = null;
    const guide = createMobileMapGuide({
      target: [target.longitude, target.latitude], mode, location, visibility: document, onState: setState,
      search: (from, to, signal) => searchRouteLeg(amap, mode, from, to, signal),
      render: leg => {
        if (line) { map.remove(line); line = null; }
        if (leg) {
          line = new amap.Polyline({ path: leg.path, isOutline: true, outlineColor: "#fff", borderWeight: 2,
            strokeWeight: 7, strokeColor: "#007aff", strokeOpacity: 0.95, lineJoin: "round", lineCap: "round", showDir: true, zIndex: 110 });
          map.add(line);
        }
      },
      center: (position, initial) => {
        if (initial) map.setZoomAndCenter(Math.max(map.getZoom(), 16), position, true);
        // 定位点放在操作条上方的可见区域，小屏展开顺序时也不被遮挡。
        const bounds = map.getContainer().getBoundingClientRect();
        const dock = document.querySelector(".mobile-route-dock")?.getBoundingClientRect();
        const visibleHeight = dock ? Math.max(0, Math.min(bounds.height, dock.top - bounds.top)) : bounds.height;
        const pixel = map.lngLatToContainer(position);
        const center = map.containerToLngLat(new amap.Pixel(pixel.x, pixel.y + (bounds.height - visibleHeight) / 2));
        map.setCenter(center, true);
      },
    });
    controller.current = guide;
    map.on("dragstart", guide.unfollow);
    return () => { map.off("dragstart", guide.unfollow); guide.dispose(); if (controller.current === guide) controller.current = null; };
    // target identity includes database ID, MAC and both coordinates.
  }, [active, targetKey, mode, mapRef, locationRef, stop]);
  return { active, state, start: () => { setState(initialGuideState); setActive(true); }, stop,
    follow: () => controller.current?.follow(), retry: () => controller.current?.retry() };
}
