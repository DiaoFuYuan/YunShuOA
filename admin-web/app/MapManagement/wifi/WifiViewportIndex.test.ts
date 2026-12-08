import { describe, expect, it } from "vitest";
import { WifiViewportIndex, filterWifiDataset, type WifiControls } from "./WifiViewportIndex";
import { getWifiMarkerIdentityKey, type WifiMarkerRow } from "./WifiMarkers";

const point = (id: number, longitude = 105.4, latitude = 30.8): WifiMarkerRow => ({ id, longitude, latitude, wifi_mac: `mac-${id}`, wifi_operator: "中国电信", city: "遂宁" });
const bounds = { west: 105.3, east: 105.5, south: 30.7, north: 30.9 };
const controls: WifiControls = { mapCard: null, operators: new Set(["电信", "联通"]), cQualities: new Set(["poor", "no_issue"]), coverage: new Set(["poor", "good", "excellent"]), periods: new Set(), devices: { min: null, max: null }, centers: new Set() };

describe("complete viewport point planning", () => {
  it("preserves all 50,000 coincident points without a display cap or coordinate deduplication", () => {
    const rows = Array.from({ length: 50_000 }, (_, id) => point(id));
    const index = new WifiViewportIndex(); index.setRows(rows);
    const plan = index.query(bounds, 13, null);
    expect(plan.groups.flatMap(group => group.indices)).toHaveLength(rows.length);
    expect(new Set(plan.groups.flatMap(group => group.indices.map(i => getWifiMarkerIdentityKey(rows[i])))).size).toBe(rows.length);
  });
  it("loads another region on pan and restores every original point on returning", () => {
    const rows = [point(1), point(2, 110), point(3, 105.3, 30.7), point(4, 105.5, 30.9)];
    const index = new WifiViewportIndex(); index.setRows(rows);
    const before = index.query(bounds, 13, 13);
    expect(before.groups.flatMap(group => group.indices).sort()).toEqual([0, 2, 3]);
    expect(index.query({ ...bounds, west: 109.9, east: 110.1 }, 13, 13).groups.flatMap(group => group.indices)).toEqual([1]);
    expect(index.query(bounds, 13, 13)).toEqual(before);
    expect(rows).toHaveLength(4);
  });
  it("retains all visible points across zoom levels and excludes distant labels", () => {
    const index = new WifiViewportIndex(); index.setRows([point(1), point(2, 110)]);
    for (const zoom of [8, 13, 16, 20]) expect(index.query(bounds, zoom, zoom).groups.flatMap(group => group.indices)).toContain(0);
    expect(index.query(bounds, 13, 13).labelKeys.has(getWifiMarkerIdentityKey(point(2, 110)))).toBe(false);
  });
  it("only revises changed buckets and removes deleted records after refresh", () => {
    const first = point(1); const second = point(2, 106);
    const index = new WifiViewportIndex(); index.setRows([first, second]);
    const before = index.query(null, 13, null).groups;
    index.setRows([{ ...first, task_status: "已蓄水" }, { ...second }]);
    const after = index.query(null, 13, null).groups;
    expect(after[0].revision).not.toBe(before[0].revision);
    expect(after[1].revision).toBe(before[1].revision);
    index.setRows([second]);
    expect(index.query(null, 13, null).groups.flatMap(group => group.indices)).toEqual([0]);
  });
  it("filters the full dataset, including offscreen points, without changing the source", () => {
    const rows = [
      { ...point(1), service_center: "三家乡镇服务中心" },
      { ...point(2, 110), wifi_operator: "中国联通", service_center: "白马乡镇服务中心" },
    ];
    expect(filterWifiDataset(rows, controls)).toEqual({ scoped: [0, 1], filtered: [] });
    expect(filterWifiDataset(rows, {
      ...controls,
      centers: new Set(["三家乡镇服务中心", "白马乡镇服务中心"]),
    })).toEqual({ scoped: [0, 1], filtered: [0, 1] });
    expect(filterWifiDataset(rows, {
      ...controls,
      operators: new Set(["联通"]),
      cQualities: new Set(["poor", "no_issue"]),
      coverage: new Set(),
      centers: new Set(["三家乡镇服务中心", "白马乡镇服务中心"]),
    }).filtered).toEqual([1]);
    expect(filterWifiDataset(rows, {
      ...controls,
      operators: new Set(),
      cQualities: new Set(),
      coverage: new Set(),
      centers: new Set(["三家乡镇服务中心", "白马乡镇服务中心"]),
    }).filtered).toEqual([]);
    expect(rows).toHaveLength(2);
  });
  it("combines detail groups with OR only within the selected operator and service center", () => {
    const rows: WifiMarkerRow[] = [
      { ...point(1), service_center: "甲服务中心", wifi_operator: "中国电信", grid_id: "C端良", micro_grid_id: "WIFI覆盖良", concentration_period: "0~8点", connected_devices: 2 },
      { ...point(2), service_center: "甲服务中心", wifi_operator: "中国电信", grid_id: "C端差", micro_grid_id: "WIFI覆盖良", concentration_period: "8~12点", connected_devices: 4 },
      { ...point(3), service_center: "甲服务中心", wifi_operator: "中国电信", grid_id: "C端良", micro_grid_id: "WIFI覆盖差", concentration_period: "12~18点", connected_devices: 6 },
      { ...point(4), service_center: "甲服务中心", wifi_operator: "中国电信", grid_id: "C端良", micro_grid_id: "WIFI覆盖良", concentration_period: "18~24点", connected_devices: 8 },
      { ...point(5), service_center: "乙服务中心", wifi_operator: "中国电信", grid_id: "C端差", micro_grid_id: "WIFI覆盖差", concentration_period: "18~24点", connected_devices: 8 },
      { ...point(6), service_center: "甲服务中心", wifi_operator: "中国移动", grid_id: "C端良", micro_grid_id: "WIFI覆盖良", concentration_period: "0~8点", connected_devices: 1 },
      { ...point(7), service_center: "甲服务中心", wifi_operator: "中国电信", grid_id: "C端良", connected_devices: 6 },
      { ...point(8), service_center: "甲服务中心", wifi_operator: "中国联通", grid_id: "C端差", micro_grid_id: "WIFI覆盖差", concentration_period: "18~24点", connected_devices: 6 },
    ];
    const result = filterWifiDataset(rows, {
      mapCard: null,
      operators: new Set(["电信"]),
      cQualities: new Set(["poor"]),
      coverage: new Set(["poor"]),
      periods: new Set(["18~24点"]),
      devices: { min: 6, max: 6 },
      centers: new Set(["甲服务中心"]),
    });

    expect(result.filtered).toEqual([1, 2, 3, 6]);
  });
  it("keeps service center as a hard scope even when an OR condition matches", () => {
    const rows = [
      { ...point(1), service_center: "甲服务中心" },
      { ...point(2), service_center: "乙服务中心" },
    ];

    expect(filterWifiDataset(rows, {
      ...controls,
      cQualities: new Set(["poor", "no_issue"]),
      coverage: new Set(),
      centers: new Set(["甲服务中心"]),
    }).filtered).toEqual([0]);
  });
  it("supports dateline bounds and safely includes all points for invalid bounds", () => {
    const index = new WifiViewportIndex(); index.setRows([point(1, 179.9), point(2, -179.9), point(3, 0)]);
    expect(index.query({ ...bounds, west: 179, east: -179 }, 13, null).groups.flatMap(group => group.indices)).toEqual([0, 1]);
    expect(index.query({ ...bounds, west: NaN }, 13, null).groups.flatMap(group => group.indices)).toEqual([0, 1, 2]);
  });

  it("hides disabled operators even when both C endpoint switches and every detail condition match", () => {
    const rows = [
      { ...point(1), service_center: "甲服务中心", grid_id: "C端差", micro_grid_id: "WIFI覆盖差", concentration_period: "0~8点", connected_devices: 6 },
      { ...point(2), service_center: "甲服务中心", wifi_operator: "中国联通", grid_id: "C端良", micro_grid_id: "WIFI覆盖差", concentration_period: "0~8点", connected_devices: 6 },
      { ...point(3), service_center: "乙服务中心", grid_id: "C端差" },
    ];
    const selected: WifiControls = { ...controls, centers: new Set(["甲服务中心"]), periods: new Set(["0~8点"]), devices: { min: 0, max: 99 } };
    expect(filterWifiDataset(rows, selected).filtered).toEqual([0, 1]);
    expect(filterWifiDataset(rows, { ...selected, operators: new Set(["联通"]) }).filtered).toEqual([1]);
    expect(filterWifiDataset(rows, { ...selected, operators: new Set(["电信"]) }).filtered).toEqual([0]);
    expect(filterWifiDataset(rows, { ...selected, operators: new Set() }).filtered).toEqual([]);
    expect(filterWifiDataset(rows, { ...selected, centers: new Set(["乙服务中心"]) }).filtered).toEqual([2]);
    expect(filterWifiDataset(rows, { ...selected, centers: new Set() }).filtered).toEqual([]);
    expect(filterWifiDataset(rows, { ...selected, cQualities: new Set(), coverage: new Set(), periods: new Set(), devices: { min: null, max: null } }).filtered).toEqual([]);
  });
});
