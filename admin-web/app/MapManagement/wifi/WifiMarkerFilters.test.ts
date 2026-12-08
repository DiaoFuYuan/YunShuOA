import { describe, expect, it } from "vitest";
import { getDistrictMapCard } from "../core/DistrictMapConfig";
import type { WifiMarkerRow } from "./WifiMarkers";
import {
  filterWifiByCEndpointQualities,
  filterWifiByConcentrationPeriods,
  filterWifiByCoverageQualities,
  filterWifiByConnectedDeviceRange,
  filterWifiByMapCard,
  filterWifiByOperators,
  filterWifiByServiceCenters,
} from "./WifiMarkerFilters";
import { getDefaultEndpointQualityKeys } from "./OperatorFilter";

function createRow(city: string, id: number, operator = "中国联通"): WifiMarkerRow {
  return {
    id,
    latitude: 30.5,
    longitude: 105.5,
    wifi_operator: operator,
    wifi_mac: `wifi-${id}`,
    city,
  };
}

describe("WiFi marker A/B filter", () => {
  const rows = [
    createRow("遂宁市", 1, "中国电信"),
    createRow("遂宁市", 2, "中国联通"),
    createRow("遂宁市", 3, "中国移动"),
  ];

  it("A 只保留文字以 A 开头的电信点位", () => {
    expect(filterWifiByOperators(rows, new Set(["电信"])).map((row) => row.id))
      .toEqual([1]);
  });

  it("B 只保留文字以 B 开头的联通点位", () => {
    expect(filterWifiByOperators(rows, new Set(["联通"])).map((row) => row.id))
      .toEqual([2]);
  });

  it("A 和 B 同时选中时保留两类文字点位", () => {
    expect(filterWifiByOperators(rows, new Set(["电信", "联通"])).map((row) => row.id))
      .toEqual([1, 2]);
  });
});

describe("WiFi marker district filter", () => {
  const rows = [
    { ...createRow("遂宁市", 21), district: "船山区" },
    { ...createRow("遂宁市", 22), district: "安居区" },
    { ...createRow("遂宁市", 23), district: "射洪市" },
    { ...createRow("遂宁市", 24), district: "蓬溪县" },
    { ...createRow("遂宁市", 25), district: "大英县" },
    { ...createRow("遂宁市", 26), district: "" },
    { ...createRow("成都市", 27), district: "武侯区" },
    { ...createRow("成都市", 28), district: "船山区" },
    { ...createRow("遂宁市", 29), district: "", service_center: "蓬溪县:蓬南乡镇服务中心" },
    { ...createRow("遂宁市", 30), district: "", service_center: "大英隆盛服务中心" },
    { ...createRow("遂宁市", 31), district: "", service_center: "射洪武安乡镇服务中心" },
    { ...createRow("遂宁市", 32), district: "", service_center: "安居拦江乡镇服务中心" },
    { ...createRow("遂宁市", 33), district: "", service_center: "船山永兴服务中心" },
  ];

  it.each([
    ["map-chuanshan", 21],
    ["map-anju", 22],
    ["map-shehong", 23],
    ["map-pengxi", 24],
    ["map-daying", 25],
  ])("%s 只保留自己的区县数据", (mapId, expectedId) => {
    const mapCard = getDistrictMapCard(mapId)!;
    const fallbackIdByMap: Record<string, number> = {
      "map-pengxi": 29,
      "map-daying": 30,
      "map-shehong": 31,
      "map-anju": 32,
      "map-chuanshan": 33,
    };
    const expectedIds = [expectedId, fallbackIdByMap[mapId]];
    expect(filterWifiByMapCard(rows, mapCard).map((row) => row.id)).toEqual(expectedIds);
  });
});

describe("WiFi marker service center filter", () => {
  const rows: WifiMarkerRow[] = [
    { ...createRow("遂宁市", 41), service_center: "三家乡镇服务中心" },
    { ...createRow("遂宁市", 42), service_center: "白马乡镇服务中心" },
    { ...createRow("遂宁市", 43), service_center: "-" },
    { ...createRow("遂宁市", 44), service_center: "" },
  ];

  it("未确认任何服务中心时不返回点位", () => {
    expect(filterWifiByServiceCenters(rows, new Set())).toEqual([]);
  });

  it("只返回已确认服务中心的点位且不夹带未归属点位", () => {
    expect(filterWifiByServiceCenters(
      rows,
      new Set(["三家乡镇服务中心"]),
    ).map((row) => row.id)).toEqual([41]);
  });

  it("支持同时确认多个服务中心", () => {
    expect(filterWifiByServiceCenters(
      rows,
      new Set(["三家乡镇服务中心", "白马乡镇服务中心"]),
    ).map((row) => row.id)).toEqual([41, 42]);
  });
});

describe("WiFi marker detail filters", () => {
  const rows: WifiMarkerRow[] = [
    {
      ...createRow("遂宁市", 11),
      grid_id: "C端差 H端优",
      micro_grid_id: "WIFI覆盖良",
      concentration_period: "0~8点",
      connected_devices: 2,
    },
    {
      ...createRow("遂宁市", 12),
      grid_id: "C端良 H端差",
      micro_grid_id: "WIFI覆盖差",
      concentration_period: "12~18点",
      connected_devices: 8,
    },
    {
      ...createRow("遂宁市", 13),
      grid_id: "CH端均差",
      micro_grid_id: "WIFI覆盖优",
      concentration_period: "18~24点",
      connected_devices: 15,
    },
    {
      ...createRow("遂宁市", 14),
      grid_id: "",
      micro_grid_id: "WIFI覆盖良",
      concentration_period: "0~8点",
      connected_devices: 5,
    },
  ];

  it("C端差与无问题互斥归类：CH端均差归入差，其余全部归入无问题", () => {
    expect(filterWifiByCEndpointQualities(rows, new Set(["poor"])).map((row) => row.id))
      .toEqual([11, 13]);
    expect(filterWifiByCEndpointQualities(rows, new Set(["no_issue"])).map((row) => row.id))
      .toEqual([12, 14]);
    expect(filterWifiByCEndpointQualities(rows, new Set(["poor", "no_issue"])).map((row) => row.id))
      .toEqual([11, 12, 13, 14]);
  });

  it("WiFi 覆盖、时段和手机链接数范围条件可组合过滤", () => {
    const coverageRows = filterWifiByCoverageQualities(rows, new Set(["poor", "good"]));
    const periodRows = filterWifiByConcentrationPeriods(
      coverageRows,
      new Set(["12~18点"]),
    );
    expect(filterWifiByConnectedDeviceRange(periodRows, { min: 5, max: 10 }).map((row) => row.id))
      .toEqual([12]);
  });

  it("默认不显示 CH 端无问题且 WiFi 覆盖良的点位", () => {
    const defaultRows = filterWifiByCoverageQualities(rows, getDefaultEndpointQualityKeys());
    expect(defaultRows.map((row) => row.id)).toEqual([12]);
    expect(defaultRows.some((row) => row.id === 14)).toBe(false);
  });

  it("手机链接数范围只接受 0 到 99", () => {
    expect(filterWifiByConnectedDeviceRange(rows, { min: 0, max: 8 }).map((row) => row.id))
      .toEqual([11, 12, 14]);
    expect(filterWifiByConnectedDeviceRange(rows, { min: null, max: 100 })).toEqual(rows);
  });

  it("C端“无问题”筛选包含未识别的历史文本", () => {
    const legacyRows = [{ ...createRow("遂宁市", 14), grid_id: "旧格式" }];
    expect(filterWifiByCEndpointQualities(legacyRows, new Set(["no_issue"])))
      .toEqual(legacyRows);
  });
});
