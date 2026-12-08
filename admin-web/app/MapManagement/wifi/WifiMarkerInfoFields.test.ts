import { describe, expect, it } from "vitest";
import {
  toWifiMarkerDisplayValue,
  WIFI_MARKER_INFO_FIELDS,
} from "./WifiMarkerInfoFields";
import type { WifiMarkerRow } from "./WifiMarkers";

describe("WiFi marker info fields", () => {
  it("keeps the shared desktop and mobile field order", () => {
    expect(WIFI_MARKER_INFO_FIELDS.map((field) => field.label)).toEqual([
      "日期",
      "运营商",
      "服务中心",
      "WiFi Mac",
      "归属楼宇ID",
      "归属物业点ID",
      "归属自然村ID",
      "所属自然村CH端质差分析",
      "WIFI设备覆盖分析",
      "连接手机数",
      "用户集中时段",
      "最强信号强度",
      "我宽异号数",
      "异宽我号数",
      "我宽我号数",
      "异宽异号数",
    ]);
  });

  it("formats missing values and signal strength consistently", () => {
    const row = {
      latitude: 30.5,
      longitude: 105.5,
      wifi_operator: "中国联通",
      wifi_mac: "AA:BB",
      city: "遂宁市",
      strongest_signal: -58,
    } satisfies WifiMarkerRow;
    const signalField = WIFI_MARKER_INFO_FIELDS.find((field) => field.label === "最强信号强度");

    expect(toWifiMarkerDisplayValue(signalField?.get(row))).toBe("-58 dBm");
    expect(toWifiMarkerDisplayValue(undefined)).toBe("—");
  });
});
