import { describe, expect, it } from "vitest";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import {
  buildServiceCenterOptions,
  confirmServiceCenterDraft,
  filterServiceCenterOptions,
  openServiceCenterDraft,
  toggleServiceCenterDraft,
} from "./ServiceCenterSelection";

function row(id: number, serviceCenter?: string): WifiMarkerRow {
  return {
    id,
    latitude: 30.5,
    longitude: 105.5,
    wifi_mac: `wifi-${id}`,
    wifi_operator: "中国电信",
    city: "遂宁市",
    service_center: serviceCenter,
  };
}

describe("service center filter options", () => {
  it("按服务中心名称去重计数并提供稳定颜色序号", () => {
    expect(buildServiceCenterOptions([
      row(1, "白马乡镇服务中心"),
      row(2, " 三家乡镇服务中心 "),
      row(3, "白马乡镇服务中心"),
    ])).toEqual([
      { name: "白马乡镇服务中心", markerCount: 2, colorIndex: 0 },
      { name: "三家乡镇服务中心", markerCount: 1, colorIndex: 1 },
    ]);
  });

  it("忽略空名称和未归属占位符", () => {
    expect(buildServiceCenterOptions([
      row(1),
      row(2, ""),
      row(3, " - "),
      row(4, "三家乡镇服务中心"),
    ])).toEqual([
      { name: "三家乡镇服务中心", markerCount: 1, colorIndex: 0 },
    ]);
  });
});

describe("service center filter draft", () => {
  it("打开弹窗会复制已确认选择，修改草稿不会污染已确认值", () => {
    const confirmed = new Set(["三家乡镇服务中心"]);
    const draft = openServiceCenterDraft(confirmed);
    const changed = toggleServiceCenterDraft(draft, "白马乡镇服务中心");

    expect(draft).not.toBe(confirmed);
    expect(confirmed).toEqual(new Set(["三家乡镇服务中心"]));
    expect(changed).toEqual(new Set(["三家乡镇服务中心", "白马乡镇服务中心"]));
  });

  it("再次点击已勾选项会从草稿中移除", () => {
    expect(toggleServiceCenterDraft(
      new Set(["三家乡镇服务中心"]),
      "三家乡镇服务中心",
    )).toEqual(new Set());
  });

  it("确认时返回独立集合供地图筛选使用", () => {
    const draft = new Set(["三家乡镇服务中心"]);
    const confirmed = confirmServiceCenterDraft(draft);

    draft.clear();
    expect(confirmed).toEqual(new Set(["三家乡镇服务中心"]));
  });
});

describe("service center name search", () => {
  const options = [
    { name: "白马乡镇服务中心", markerCount: 1923, colorIndex: 0 },
    { name: "曹碑乡镇服务中心", markerCount: 619, colorIndex: 1 },
    { name: "Alpha服务中心", markerCount: 12, colorIndex: 2 },
  ];

  it("空白关键词显示全部服务中心", () => {
    expect(filterServiceCenterOptions(options, "   ")).toBe(options);
  });

  it("忽略首尾空格并按名称模糊匹配", () => {
    expect(filterServiceCenterOptions(options, " 白马 ").map(({ name }) => name))
      .toEqual(["白马乡镇服务中心"]);
  });

  it("英文名称搜索不区分大小写且无匹配时返回空列表", () => {
    expect(filterServiceCenterOptions(options, "ALPHA").map(({ name }) => name))
      .toEqual(["Alpha服务中心"]);
    expect(filterServiceCenterOptions(options, "不存在")).toEqual([]);
  });
});
