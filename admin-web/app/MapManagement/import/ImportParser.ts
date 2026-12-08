import * as XLSX from "xlsx";
import { getImportTemplateFieldMap } from "./ImportTemplate";

export type ImportFileType = "csv" | "excel";
export type ImportRow = Record<string, string | number | null>;

const FIELD_MAP: Record<string, string> = {
  ...getImportTemplateFieldMap(),
  "日期": "date",
  "地市": "city",
  "城市": "city",
  "区县": "district",
  "区域": "district",
  "服务中心": "service_center",
  "市场网格": "market_grid",
  "WiFi Mac": "wifi_mac",
  "WIFI运营商": "wifi_operator",
  "wifi设备经度": "longitude",
  "wifi设备纬度": "latitude",
  "归属楼宇ID": "building_id",
  "归属物业点ID": "property_id",
  "归属自然村ID": "village_id",
  "归属栅格ID": "grid_id",
  "归属微网格ID": "micro_grid_id",
  "所属自然村CH端质差分析": "grid_id",
  "WIFI设备覆盖分析": "micro_grid_id",
  "连接手机数": "connected_devices",
  "最强WIFI信号强度": "strongest_signal",
  "WIFI总采样点": "total_samples",
  "WIFI质差采样点(-70)": "poor_samples",
  "WIFI质差采样点占比(-70)": "poor_sample_ratio",
  "我宽异号数": "my_broadband_other_number",
  "异宽我号数": "other_broadband_my_number",
  "我宽我号数": "my_broadband_my_number",
  "异宽异号数": "other_broadband_other_number",
  "WIFI采样点数(8~12点)": "samples_8_12",
  "WIFI采样点数(12~18点)": "samples_12_18",
  "WIFI采样点数(18~24点)": "samples_18_24",
  "WIFI采样点数(0~8点)": "samples_0_8",
  "WIFI采样点占比(8~12点)": "sample_ratio_8_12",
  "WIFI采样点占比(12~18点)": "sample_ratio_12_18",
  "WIFI采样点占比(18~24点)": "sample_ratio_18_24",
  "WIFI采样点占比(0~8点)": "sample_ratio_0_8",
  "WIFI采样点数(8~13点)": "samples_8_13",
  "WIFI采样点数(13~18点)": "samples_13_18",
  "WIFI采样点数(18~23点)": "samples_18_23",
  "WIFI采样点数(其它时段)": "samples_other",
  "WIFI采样点数(其他时段)": "samples_other",
  "WIFI采样点占比(8~13点)": "sample_ratio_8_13",
  "WIFI采样点占比(13~18点)": "sample_ratio_13_18",
  "WIFI采样点占比(18~23点)": "sample_ratio_18_23",
  "WIFI采样点占比(其它时段)": "sample_ratio_other",
  "WIFI采样点占比(其他时段)": "sample_ratio_other",
  "WIFI用户集中时段": "concentration_period",
  "WIFI用户集中天数(8~13点)": "concentration_days_8_13",
  "WIFI用户集中天数(13~18点)": "concentration_days_13_18",
  "WIFI用户集中天数(18~23点)": "concentration_days_18_23",
  "WIFI用户集中天数(其它时段)": "concentration_days_other",
  "WIFI用户集中天数(其他时段)": "concentration_days_other",
};

export function parseImportFileData(data: ArrayBuffer | Uint8Array, fileType: ImportFileType): ImportRow[] {
  const workbook =
    fileType === "csv"
      ? XLSX.read(decodeCsvText(data), { type: "string" })
      : XLSX.read(data, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return sheet ? sheetToRows(sheet) : [];
}

function decodeCsvText(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (!utf8.includes("\uFFFD")) return utf8;

  try {
    const gb18030 = new TextDecoder("gb18030").decode(bytes);
    if (replacementCount(gb18030) < replacementCount(utf8)) {
      return gb18030;
    }
  } catch {
    // Browser support for gb18030 varies; UTF-8 remains the safe fallback.
  }

  return utf8;
}

function replacementCount(value: string): number {
  return value.split("\uFFFD").length - 1;
}

function mapHeaders(headers: string[]): string[] {
  return headers.map((header) => {
    const trimmed = header.trim().replace(/^\uFEFF/, "");
    return FIELD_MAP[trimmed] ?? trimmed;
  });
}

function sheetToRows(sheet: XLSX.WorkSheet): ImportRow[] {
  const raw: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
  if (raw.length < 2) return [];

  const headers = mapHeaders(raw[0].map((cell) => String(cell ?? "")));
  const rows: ImportRow[] = [];

  for (let i = 1; i < raw.length; i++) {
    const row: ImportRow = {};
    const cells = raw[i] as unknown[];
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (!key) continue;
      const rawValue = cells[j];
      let value: string | number | null = null;
      if (typeof rawValue === "string") {
        value = rawValue.trim().replace(/^"|"$/g, "");
      } else if (typeof rawValue === "number") {
        value = rawValue;
      }
      row[key] = value === "" || value === null ? null : value;
    }
    if (Object.values(row).every((value) => value === null || value === "")) continue;
    rows.push(row);
  }

  return rows;
}
