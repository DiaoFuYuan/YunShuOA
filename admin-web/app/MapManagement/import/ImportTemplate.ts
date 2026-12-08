import * as XLSX from "xlsx";

export type ImportTemplateColumn = {
  field: string;
  label: string;
  type: "string" | "int" | "float";
  required?: boolean;
  sample?: string | number;
};

export const WIFI_IMPORT_TEMPLATE_COLUMNS: ImportTemplateColumn[] = [
  { field: "date", label: "日期", type: "string", required: true, sample: "2026-07-08" },
  { field: "city", label: "城市", type: "string", required: true, sample: "遂宁" },
  { field: "district", label: "区域", type: "string", sample: "船山区" },
  { field: "service_center", label: "服务中心", type: "string", sample: "船山城区服务中心" },
  { field: "market_grid", label: "市场网格", type: "string", sample: "网格A" },
  { field: "wifi_mac", label: "WiFi Mac", type: "string", required: true, sample: "AA:BB:CC:DD:EE:FF" },
  { field: "wifi_operator", label: "WIFI运营商", type: "string", sample: "中国移动" },
  { field: "longitude", label: "wifi设备经度", type: "float", sample: 105.565 },
  { field: "latitude", label: "wifi设备纬度", type: "float", sample: 30.515 },
  { field: "building_id", label: "归属楼宇ID", type: "string", sample: "B-1001" },
  { field: "property_id", label: "归属物业点ID", type: "string", sample: "P-1001" },
  { field: "village_id", label: "归属自然村ID", type: "string", sample: "V-1001" },
  { field: "grid_id", label: "所属自然村CH端质差分析", type: "string", sample: "G-1001" },
  { field: "micro_grid_id", label: "WIFI设备覆盖分析", type: "string", sample: "MG-1001" },
  { field: "connected_devices", label: "连接手机数", type: "int", sample: 12 },
  { field: "strongest_signal", label: "最强WIFI信号强度", type: "float", sample: -45.5 },
  { field: "total_samples", label: "WIFI总采样点", type: "int", sample: 100 },
  { field: "poor_samples", label: "WIFI质差采样点(-70)", type: "int", sample: 5 },
  { field: "poor_sample_ratio", label: "WIFI质差采样点占比(-70)", type: "float", sample: 0.05 },
  { field: "my_broadband_other_number", label: "我宽异号数", type: "int", sample: 1 },
  { field: "other_broadband_my_number", label: "异宽我号数", type: "int", sample: 2 },
  { field: "my_broadband_my_number", label: "我宽我号数", type: "int", sample: 8 },
  { field: "other_broadband_other_number", label: "异宽异号数", type: "int", sample: 3 },
  { field: "samples_8_12", label: "WIFI采样点数(8~12点)", type: "int", sample: 20 },
  { field: "samples_12_18", label: "WIFI采样点数(12~18点)", type: "int", sample: 35 },
  { field: "samples_18_24", label: "WIFI采样点数(18~24点)", type: "int", sample: 30 },
  { field: "samples_0_8", label: "WIFI采样点数(0~8点)", type: "int", sample: 15 },
  { field: "sample_ratio_8_12", label: "WIFI采样点占比(8~12点)", type: "float", sample: 0.2 },
  { field: "sample_ratio_12_18", label: "WIFI采样点占比(12~18点)", type: "float", sample: 0.35 },
  { field: "sample_ratio_18_24", label: "WIFI采样点占比(18~24点)", type: "float", sample: 0.3 },
  { field: "sample_ratio_0_8", label: "WIFI采样点占比(0~8点)", type: "float", sample: 0.15 },
  { field: "concentration_period", label: "WIFI用户集中时段", type: "string", sample: "12~18点" },
];

export function getImportTemplateHeaderFields(): string[] {
  return WIFI_IMPORT_TEMPLATE_COLUMNS.map((column) => column.field);
}

export function getImportTemplateHeaderLabels(): string[] {
  return WIFI_IMPORT_TEMPLATE_COLUMNS.map((column) => column.label);
}

export function getImportTemplateSampleRow(): Record<string, string | number> {
  return Object.fromEntries(
    WIFI_IMPORT_TEMPLATE_COLUMNS.map((column) => [column.field, column.sample ?? ""]),
  );
}

export function getImportTemplateSampleRowWithLabels(): Record<string, string | number> {
  return Object.fromEntries(
    WIFI_IMPORT_TEMPLATE_COLUMNS.map((column) => [column.label, column.sample ?? ""]),
  );
}

export function getImportTemplateFieldMap(): Record<string, string> {
  return Object.fromEntries(
    WIFI_IMPORT_TEMPLATE_COLUMNS.flatMap((column) => [
      [column.field, column.field],
      [column.label, column.field],
    ]),
  );
}

export function downloadWifiImportTemplate(): void {
  const workbook = XLSX.utils.book_new();
  const dataSheet = XLSX.utils.json_to_sheet([getImportTemplateSampleRowWithLabels()], {
    header: getImportTemplateHeaderLabels(),
  });
  const descriptionRows = WIFI_IMPORT_TEMPLATE_COLUMNS.map((column) => ({
    字段名: column.field,
    中文说明: column.label,
    类型: column.type,
    是否必填: column.required ? "是" : "否",
    示例: column.sample ?? "",
  }));
  const descriptionSheet = XLSX.utils.json_to_sheet(descriptionRows);

  dataSheet["!cols"] = WIFI_IMPORT_TEMPLATE_COLUMNS.map((column) => ({
    wch: Math.max(column.label.length + 2, 14),
  }));
  descriptionSheet["!cols"] = [
    { wch: 28 },
    { wch: 28 },
    { wch: 10 },
    { wch: 10 },
    { wch: 18 },
  ];

  XLSX.utils.book_append_sheet(workbook, dataSheet, "导入模板");
  XLSX.utils.book_append_sheet(workbook, descriptionSheet, "字段说明");
  XLSX.writeFile(workbook, "WIFI数据导入模板.xlsx");
}
