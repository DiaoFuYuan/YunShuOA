import { describe, expect, it } from "vitest";
import {
  buildWifiMarkerLabel,
  buildWifiMarkerStatusLabel,
  findLatestWifiMarkerRow,
  getWifiMarkerIcon,
  getWifiMarkerIdentityKey,
  getWifiMarkerQuality,
  isGridQualityPoor,
  isMicroGridQualityPoor,
  normalizeWifiMarkerRows,
  WIFI_MARKER_FINISH_ICON,
} from "./WifiMarkers";
import {
  buildWifiCompositeMarkerVisual,
  getWifiMarkerDimensions,
  selectWifiMarkerLabelKeys,
  shouldRenderWifiMarkerLabels,
  WIFI_FINISH_MARKER_HEIGHT,
  WIFI_FINISH_MARKER_WIDTH,
  WIFI_MARKER_SIZE,
} from "./WifiMarkerRenderer";

describe("WiFi marker quality", () => {
  it.each(["H端差", "C端差", "CH端均差", "该点为 H 端差"])("识别 grid_id 质差文案: %s", (value) => {
    expect(isGridQualityPoor(value)).toBe(true);
  });

  it("不把 grid_id 普通内容误判为质差", () => {
    expect(isGridQualityPoor("G-1001")).toBe(false);
    expect(isGridQualityPoor("正常")).toBe(false);
  });

  it("不区分大小写和空格识别 micro_grid_id 的 WIFI覆盖差", () => {
    expect(isMicroGridQualityPoor("wifi 覆盖差")).toBe(true);
    expect(isMicroGridQualityPoor("MG-1001")).toBe(false);
  });

  it("按两个字段的质差命中数区分正常、单差和双差", () => {
    expect(getWifiMarkerQuality({ grid_id: "正常", micro_grid_id: "正常" })).toBe("normal");
    expect(getWifiMarkerQuality({ grid_id: "H端差", micro_grid_id: "正常" })).toBe("single-poor");
    expect(getWifiMarkerQuality({ grid_id: "正常", micro_grid_id: "WIFI覆盖差" })).toBe("single-poor");
    expect(getWifiMarkerQuality({ grid_id: "CH端均差", micro_grid_id: "WIFI覆盖差" })).toBe("double-poor");
  });
});

describe("WiFi marker icon", () => {
  it("完成任务优先使用 finish.svg", () => {
    expect(getWifiMarkerIcon({
      wifi_operator: "中国联通",
      task_status: "已完成",
      grid_id: "H端差",
      micro_grid_id: "WIFI覆盖差",
    })).toBe(WIFI_MARKER_FINISH_ICON);
  });

  it("保留运营商人物图层，仅按质量切换水滴颜色资源", () => {
    expect(getWifiMarkerIcon({ wifi_operator: "中国联通" })).toBe("/svg/map/LT/LT_completed.svg");
    expect(getWifiMarkerIcon({ wifi_operator: "中国联通", grid_id: "C端差" })).toBe("/svg/map/LT/LT_pending.svg");
    expect(getWifiMarkerIcon({
      wifi_operator: "中国电信",
      grid_id: "H端差",
      micro_grid_id: "WIFI覆盖差",
    })).toBe("/svg/map/DX/DX_danger.svg");
  });

  it.each([
    ["中国联通", "/svg/map/LT/LT_inprogress.svg"],
    ["中国电信", "/svg/map/DX/DX_inprogress.svg"],
  ])("已蓄水时仅切换为蓝色水滴并保留 %s 人物", (wifiOperator, expectedIcon) => {
    expect(getWifiMarkerIcon({
      wifi_operator: wifiOperator,
      task_status: "已蓄水",
      grid_id: "CH端均差",
      micro_grid_id: "WIFI覆盖差",
    })).toBe(expectedIcon);
  });

  it("仅缩小任务完成图标的宽度，高度保持不变", () => {
    expect(getWifiMarkerDimensions(WIFI_MARKER_FINISH_ICON)).toEqual({
      width: WIFI_FINISH_MARKER_WIDTH,
      height: WIFI_FINISH_MARKER_HEIGHT,
    });
    expect(WIFI_FINISH_MARKER_WIDTH).toBeLessThan(WIFI_FINISH_MARKER_HEIGHT);
    expect(getWifiMarkerDimensions("/svg/map/LT/LT_pending.svg")).toEqual({
      width: WIFI_MARKER_SIZE,
      height: WIFI_MARKER_SIZE,
    });
  });
});

describe("WiFi marker status label", () => {
  it("在原有数字与时段下方单独显示已蓄水", () => {
    const row = {
      wifi_operator: "中国联通",
      connected_devices: 3,
      concentration_period: "12~18点",
      task_status: "已蓄水",
    };

    expect(buildWifiMarkerLabel(row)).toBe("B3 12~18点");
    expect(buildWifiMarkerStatusLabel(row)).toBe("已蓄水");
    expect(buildWifiMarkerStatusLabel({ task_status: "已弃降" })).toBe("已弃降");
    expect(buildWifiMarkerStatusLabel({ task_status: "已完结" })).toBe("");
  });

  it("按 wifi_data_id 刷新已打开弹窗的点位状态", () => {
    const current = {
      id: 3,
      latitude: 30.5,
      longitude: 105.5,
      wifi_operator: "中国联通",
      wifi_mac: "old",
      city: "遂宁",
      task_status: "任务进行中",
    };
    const latest = {
      ...current,
      wifi_mac: "latest",
      task_status: "已蓄水",
    };

    expect(findLatestWifiMarkerRow(current, [latest])).toBe(latest);
  });
});

describe("WiFi marker identity", () => {
  it("按数据库 id、wifi_mac 和经纬度共同区分点位", () => {
    const rows = normalizeWifiMarkerRows([
      {
        id: 1,
        wifi_mac: "AA:BB:CC:DD:EE:01",
        longitude: 105.5,
        latitude: 30.5,
      },
      {
        id: 2,
        wifi_mac: "AA:BB:CC:DD:EE:01",
        longitude: 105.5,
        latitude: 30.5,
      },
      {
        id: 1,
        wifi_mac: "AA:BB:CC:DD:EE:02",
        longitude: 105.5,
        latitude: 30.5,
      },
      {
        id: 1,
        wifi_mac: "AA:BB:CC:DD:EE:01",
        longitude: 105.500001,
        latitude: 30.5,
      },
    ]);

    expect(rows).toHaveLength(4);
  });

  it("仅合并 id、wifi_mac 和经纬度完全一致的重复记录", () => {
    const rows = normalizeWifiMarkerRows([
      {
        id: 1,
        wifi_mac: "AA:BB:CC:DD:EE:01",
        longitude: 105.5,
        latitude: 30.5,
        connected_devices: 2,
      },
      {
        id: 1,
        wifi_mac: "AA:BB:CC:DD:EE:01",
        longitude: 105.5,
        latitude: 30.5,
        connected_devices: 5,
      },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].connected_devices).toBe(5);
  });
});

describe("WiFi marker overview performance", () => {
  it("把图标、主文字和状态文字合成同一张 MassMarks 图片", () => {
    const visual = buildWifiCompositeMarkerVisual({
      iconDataUrl: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E",
      iconWidth: 32,
      iconHeight: 32,
      label: "A2 18~24点",
      statusLabel: "已蓄水",
    });
    const svg = decodeURIComponent(visual.src.slice(visual.src.indexOf(",") + 1));

    expect(visual.anchor).toEqual({ x: visual.width / 2, y: 32 });
    expect(visual.height).toBe(61);
    expect(svg).toContain("<image");
    expect(svg).toContain("A2 18~24点");
    expect(svg).toContain("已蓄水");
    expect(svg.match(/fill="#E5E7EB"/gu)).toHaveLength(2);
    expect(svg.match(/font-size="9"/gu)).toHaveLength(2);
    expect(svg).toContain(`width="${visual.width * 2}" height="${visual.height * 2}"`);
    expect(svg).toContain('text-rendering="geometricPrecision"');
    expect(svg).not.toContain("font-weight=");
    expect(svg).not.toContain("stroke=");
    expect(svg).not.toContain("paint-order=");
  });

  it("文字覆盖层使用白灰色文字并保留与图标一致的锚点", () => {
    const visual = buildWifiCompositeMarkerVisual({
      iconDataUrl: "",
      iconWidth: 32,
      iconHeight: 32,
      label: "A2 18~24点",
      statusLabel: "已蓄水",
      includeIcon: false,
    });
    const svg = decodeURIComponent(visual.src.slice(visual.src.indexOf(",") + 1));

    expect(visual.anchor).toEqual({ x: visual.width / 2, y: 32 });
    expect(svg).not.toContain("<image");
    expect(svg.match(/fill="#E5E7EB"/gu)).toHaveLength(2);
    expect(svg).not.toContain("font-weight=");
    expect(svg).not.toContain("stroke=");
  });

  it("区县远景仅在稀疏数据下显示文字，密集数据放大后再显示", () => {
    expect(shouldRenderWifiMarkerLabels(12, 100)).toBe(false);
    expect(shouldRenderWifiMarkerLabels(13, 1000)).toBe(true);
    expect(shouldRenderWifiMarkerLabels(13, 10_000)).toBe(false);
    expect(shouldRenderWifiMarkerLabels(14, 10_000)).toBe(true);
    expect(shouldRenderWifiMarkerLabels(16, 10_000)).toBe(true);
  });

  it("密集点保留全部图标但只选择不重叠文字，放大后显示更多", () => {
    const rows = [
      {
        id: 1,
        latitude: 30.5,
        longitude: 105.5,
        wifi_operator: "中国联通",
        wifi_mac: "mac-1",
        city: "遂宁市",
        connected_devices: 1,
        concentration_period: "0~8点",
      },
      {
        id: 2,
        latitude: 30.5,
        longitude: 105.502,
        wifi_operator: "中国联通",
        wifi_mac: "mac-2",
        city: "遂宁市",
        connected_devices: 2,
        concentration_period: "0~8点",
      },
      {
        id: 3,
        latitude: 30.5,
        longitude: 105.6,
        wifi_operator: "中国电信",
        wifi_mac: "mac-3",
        city: "遂宁市",
        connected_devices: 3,
        concentration_period: "18~24点",
      },
    ];
    const visibleAt13 = selectWifiMarkerLabelKeys(rows, 13);
    const visibleAt16 = selectWifiMarkerLabelKeys(rows, 16);

    expect(rows.filter((row) => visibleAt13.has(getWifiMarkerIdentityKey(row))).map((row) => row.id))
      .toEqual([1, 3]);
    expect(rows.filter((row) => visibleAt16.has(getWifiMarkerIdentityKey(row))).map((row) => row.id))
      .toEqual([1, 2, 3]);
  });
});
