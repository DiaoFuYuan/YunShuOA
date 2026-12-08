import { describe, expect, it } from "vitest";
import { WIFI_MARKER_LEGEND_ITEMS } from "./WifiMarkerLegend";

describe("WiFi marker legend", () => {
  it("按实际水滴资源说明四种颜色状态", () => {
    expect(WIFI_MARKER_LEGEND_ITEMS).toEqual([
      { label: "正常", color: "#10C81D" },
      { label: "单差", color: "#F59E0B" },
      { label: "双差", color: "#EF4444" },
      { label: "已蓄水", color: "#3B82F6" },
    ]);
  });
});
