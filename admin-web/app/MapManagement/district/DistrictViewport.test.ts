import { afterEach, expect, it, vi } from "vitest";
import { getDistrictBounds } from "../core/DistrictMapConfig";
import { fitDistrictViewport } from "./DistrictViewport";

afterEach(() => vi.unstubAllGlobals());

it("初始视野包含完整行政区和分离片区，并根据屏幕尺寸留出边距", () => {
  class LatLng {
    constructor(public lat: number, public lng: number) {}
  }
  class LatLngBounds {
    points: LatLng[] = [];
    extend(point: LatLng) { this.points.push(point); }
  }
  vi.stubGlobal("MapEngine", { LatLng, LatLngBounds });
  const district = getDistrictBounds([
    [{ lat: 30.5, lng: 105.2 }, { lat: 30.8, lng: 105.6 }, { lat: 30.6, lng: 105.5 }],
    [{ lat: 30.9, lng: 105.7 }, { lat: 31, lng: 105.8 }, { lat: 30.9, lng: 105.8 }],
  ])!;
  for (const [width, height, padding] of [[1200, 900, 80], [320, 640, 32]]) {
    const fitBounds = vi.fn();
    const map = { fitBounds, getContainer: () => ({ clientWidth: width, clientHeight: height }) } as unknown as MapEngine.Map;
    fitDistrictViewport(map, district);
    expect(fitBounds.mock.calls[0][0].points).toEqual([
      { lat: 30.5, lng: 105.2 }, { lat: 31, lng: 105.8 },
    ]);
    expect(fitBounds.mock.calls[0][1]).toEqual({ padding });
  }
});
