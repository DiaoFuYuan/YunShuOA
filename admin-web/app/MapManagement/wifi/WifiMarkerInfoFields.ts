import type { WifiMarkerRow } from "./WifiMarkers";

export type WifiMarkerInfoField = {
  label: string;
  get: (row: WifiMarkerRow) => string | number | undefined;
};

export const WIFI_MARKER_INFO_FIELDS: WifiMarkerInfoField[] = [
  { label: "日期", get: (row) => row.date },
  { label: "运营商", get: (row) => row.wifi_operator },
  { label: "服务中心", get: (row) => row.service_center },
  { label: "WiFi Mac", get: (row) => row.wifi_mac },
  { label: "归属楼宇ID", get: (row) => row.building_id },
  { label: "归属物业点ID", get: (row) => row.property_id },
  { label: "归属自然村ID", get: (row) => row.village_id },
  { label: "所属自然村CH端质差分析", get: (row) => row.grid_id },
  { label: "WIFI设备覆盖分析", get: (row) => row.micro_grid_id },
  { label: "连接手机数", get: (row) => row.connected_devices },
  { label: "用户集中时段", get: (row) => row.concentration_period },
  { label: "最强信号强度", get: (row) => formatSignal(row.strongest_signal) },
  { label: "我宽异号数", get: (row) => row.my_broadband_other_number },
  { label: "异宽我号数", get: (row) => row.other_broadband_my_number },
  { label: "我宽我号数", get: (row) => row.my_broadband_my_number },
  { label: "异宽异号数", get: (row) => row.other_broadband_other_number },
];

export function toWifiMarkerDisplayValue(value: string | number | undefined): string {
  if (value === undefined || value === null || value === "") return "—";
  return String(value);
}

function formatSignal(value: number | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  return `${value} dBm`;
}
