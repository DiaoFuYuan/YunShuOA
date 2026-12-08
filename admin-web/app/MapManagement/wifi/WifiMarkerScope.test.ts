import { describe, expect, it } from "vitest";
import { getDistrictMapCard } from "../core/DistrictMapConfig";
import {
  getWifiCacheKey,
  getWifiDatabaseScopeQueries,
} from "./WifiMarkerScope";

describe("WiFi marker database scope", () => {
  it("所有地图共用同一份完整点位缓存", () => {
    expect(getWifiCacheKey(getDistrictMapCard("map-chuanshan")!)).toBe("wifi:full-dataset:v1");
    expect(getWifiCacheKey(getDistrictMapCard("map-shehong")!)).toBe("wifi:full-dataset:v1");
  });

  it.each([
    ["map-daying", "大英县", "大英"],
    ["map-shehong", "射洪市", "射洪"],
    ["map-anju", "安居区", "安居"],
    ["map-chuanshan", "船山区", "船山"],
    ["map-pengxi", "蓬溪县", "蓬溪"],
  ])("%s 同时提供完整区县名和包含匹配短名", (mapId, fullName, keyword) => {
    expect(getWifiDatabaseScopeQueries(getDistrictMapCard(mapId)!)).toEqual([
      { city: "遂宁", district: fullName },
      { city: "遂宁", district: keyword },
    ]);
  });
});
