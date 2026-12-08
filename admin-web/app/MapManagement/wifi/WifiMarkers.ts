import { svg } from "../../../utils/assetPath";

// 少量明细点使用一个 SVG CustomLayer；完整数据超过该容量时由 MassMarks
// 承载，避免多个自定义图层在缩放动画的每一帧重复投影。
export const WIFI_MARKER_LAYER_SIZE = 1200;
export const DEFAULT_WIFI_MARKER_ICON = svg("map/YD.svg");
export const WIFI_MARKER_FINISH_ICON = svg("map/finish.svg");

export type WifiMarkerQuality = "normal" | "single-poor" | "double-poor";
export type NormalizedWifiTaskStatus =
  | "待处理"
  | "任务进行中"
  | "已蓄水"
  | "已弃降"
  | "已完结"
  | "危险状态";

const OPERATOR_SVG: Record<string, string> = {
  "中国移动": svg("map/YD.svg"),
  "移动": svg("map/YD.svg"),
  "中国联通": svg("map/LT.svg"),
  "联通": svg("map/LT.svg"),
  "中国电信": svg("map/DX.svg"),
  "电信": svg("map/DX.svg"),
  "中国广电": svg("map/GD.svg"),
  "广电": svg("map/GD.svg"),
};

const OPERATOR_STATUS_SVG: Record<string, { folder: string; prefix: string }> = {
  "中国联通": { folder: "LT", prefix: "LT" },
  "联通": { folder: "LT", prefix: "LT" },
  "中国电信": { folder: "DX", prefix: "DX" },
  "电信": { folder: "DX", prefix: "DX" },
};

export type WifiMarkerInput = Record<string, unknown>;

export type WifiMarkerRow = {
  id?: number;
  latitude: number;
  longitude: number;
  wifi_operator: string;
  wifi_mac: string;
  city: string;
  district?: string;
  task_status?: string;
  /* 额外展示字段（全部可选） */
  date?: string;
  created_at?: string;
  updated_at?: string;
  finished_at?: string;
  service_center?: string;
  building_id?: string;
  property_id?: string;
  village_id?: string;
  grid_id?: string;
  micro_grid_id?: string;
  connected_devices?: number;
  strongest_signal?: number;
  total_samples?: number;
  poor_samples?: number;
  poor_sample_ratio?: number;
  concentration_period?: string;
  my_broadband_other_number?: number;
  other_broadband_my_number?: number;
  my_broadband_my_number?: number;
  other_broadband_other_number?: number;
};

export function normalizeWifiMarkerRows(rows: WifiMarkerInput[]): WifiMarkerRow[] {
  const normalized: WifiMarkerRow[] = [];

  for (const row of rows) {
    const id = toFiniteNumber(row["id"]);
    const latitude = toFiniteNumber(row["latitude"]);
    const longitude = toFiniteNumber(row["longitude"]);
    if (latitude === null || longitude === null) continue;

    normalized.push({
      ...(id === null ? {} : { id }),
      latitude,
      longitude,
      wifi_operator: String(row["wifi_operator"] ?? ""),
      wifi_mac: String(row["wifi_mac"] ?? ""),
      city: String(row["city"] ?? ""),
      district: toStringOrUndefined(row["district"]),
      task_status: toStringOrUndefined(row["task_status"]),
      date: toStringOrUndefined(row["date"]),
      created_at: toStringOrUndefined(row["created_at"] ?? row["createdAt"]),
      updated_at: toStringOrUndefined(row["updated_at"] ?? row["updatedAt"]),
      finished_at: toStringOrUndefined(row["finished_at"] ?? row["finishedAt"]),
      service_center: toStringOrUndefined(row["service_center"]),
      building_id: toStringOrUndefined(row["building_id"]),
      property_id: toStringOrUndefined(row["property_id"]),
      village_id: toStringOrUndefined(row["village_id"]),
      grid_id: toStringOrUndefined(row["grid_id"]),
      micro_grid_id: toStringOrUndefined(row["micro_grid_id"]),
      connected_devices: toFiniteNumber(row["connected_devices"]) ?? undefined,
      strongest_signal: toFiniteNumber(row["strongest_signal"]) ?? undefined,
      total_samples: toFiniteNumber(row["total_samples"]) ?? undefined,
      poor_samples: toFiniteNumber(row["poor_samples"]) ?? undefined,
      poor_sample_ratio: toFiniteNumber(row["poor_sample_ratio"]) ?? undefined,
      concentration_period: toStringOrUndefined(row["concentration_period"]),
      my_broadband_other_number: toFiniteNumber(row["my_broadband_other_number"]) ?? undefined,
      other_broadband_my_number: toFiniteNumber(row["other_broadband_my_number"]) ?? undefined,
      my_broadband_my_number: toFiniteNumber(row["my_broadband_my_number"]) ?? undefined,
      other_broadband_other_number: toFiniteNumber(row["other_broadband_other_number"]) ?? undefined,
    });
  }

  // 数据库 ID、WiFi MAC 和经纬度共同定义一个地图点位。只有四项完全一致的
  // 重复记录才会合并；同坐标下的不同数据库记录或不同设备必须分别保留。
  return mergeWifiMarkerRows([], normalized);
}

export function chunkWifiMarkerRows(
  rows: WifiMarkerRow[],
  layerSize = WIFI_MARKER_LAYER_SIZE
): WifiMarkerRow[][] {
  const chunks: WifiMarkerRow[][] = [];
  for (let offset = 0; offset < rows.length; offset += layerSize) {
    chunks.push(rows.slice(offset, offset + layerSize));
  }
  return chunks;
}

export function getOperatorIcon(operator: string): string {
  for (const [key, url] of Object.entries(OPERATOR_SVG)) {
    if (operator.includes(key)) return url;
  }
  return DEFAULT_WIFI_MARKER_ICON;
}

export function getWifiMarkerIcon(
  row: Pick<WifiMarkerRow, "wifi_operator"> &
    Partial<Pick<WifiMarkerRow, "task_status" | "grid_id" | "micro_grid_id">>,
): string {
  if (isCompletedWifiMarkerTask(row.task_status)) return WIFI_MARKER_FINISH_ICON;

  const operatorIcon = getStatusIconOperator(row.wifi_operator || "");
  if (!operatorIcon) return getOperatorIcon(row.wifi_operator || "");

  // “已蓄水”是点位业务状态：只把水滴切换为蓝色，运营商人物保持原资源。
  if (normalizeWifiTaskStatus(row.task_status) === "已蓄水") {
    return svg(`map/${operatorIcon.folder}/${operatorIcon.prefix}_inprogress.svg`);
  }

  const state = getWifiMarkerQualityIconState(getWifiMarkerQuality(row));
  return svg(`map/${operatorIcon.folder}/${operatorIcon.prefix}_${state}.svg`);
}

/**
 * grid_id 与 micro_grid_id 分别代表一个质量指标；两个字段都命中质差时为双差。
 * 这里仅识别后端约定的明确质差文案，避免普通描述中单独出现“差”字被误判。
 */
export function getWifiMarkerQuality(
  row: Partial<Pick<WifiMarkerRow, "grid_id" | "micro_grid_id">>,
): WifiMarkerQuality {
  const gridPoor = isGridQualityPoor(row.grid_id);
  const microGridPoor = isMicroGridQualityPoor(row.micro_grid_id);
  if (gridPoor && microGridPoor) return "double-poor";
  if (gridPoor || microGridPoor) return "single-poor";
  return "normal";
}

export function isGridQualityPoor(value?: string): boolean {
  const normalized = normalizeQualityText(value);
  return /(?:CH端均差|H端差|C端差)/iu.test(normalized);
}

export function isMicroGridQualityPoor(value?: string): boolean {
  const normalized = normalizeQualityText(value);
  return /WIFI覆盖差/iu.test(normalized);
}

export function isCompletedWifiMarkerTask(taskStatus?: string): boolean {
  return normalizeWifiTaskStatus(taskStatus) === "已完结";
}

export function normalizeWifiTaskStatus(taskStatus?: string): NormalizedWifiTaskStatus {
  const normalized = (taskStatus ?? "").trim().toLowerCase();
  if (["已完结", "已完成", "完结", "完成", "completed", "complete", "done", "finished"].includes(normalized)) {
    return "已完结";
  }
  if (["已蓄水", "蓄水"].includes(normalized)) {
    return "已蓄水";
  }
  if (["已弃降", "弃降"].includes(normalized)) {
    return "已弃降";
  }
  if (["任务进行中", "进行中", "processing", "inprogress", "in_progress", "progress", "doing", "已派发"].includes(normalized)) {
    return "任务进行中";
  }
  if (["危险状态", "danger", "failed", "failure", "fail", "error"].includes(normalized)) {
    return "危险状态";
  }
  return "待处理";
}

export function buildWifiMarkerLabel(
  row: Pick<WifiMarkerRow, "wifi_operator" | "connected_devices" | "concentration_period">,
): string {
  const operatorLabelPrefix = getWifiMarkerOperatorPrefix(row.wifi_operator);
  if (!operatorLabelPrefix) return "";

  const connectedDevices = row.connected_devices ?? 0;
  const concentrationPeriod = row.concentration_period?.trim() ?? "";
  return `${operatorLabelPrefix}${connectedDevices}${concentrationPeriod ? ` ${concentrationPeriod}` : ""}`;
}

export function buildWifiMarkerStatusLabel(
  row: Pick<WifiMarkerRow, "task_status">,
): string {
  const status = normalizeWifiTaskStatus(row.task_status);
  return status === "已蓄水" || status === "已弃降" ? status : "";
}

export function findLatestWifiMarkerRow(
  currentRow: WifiMarkerRow,
  latestRows: WifiMarkerRow[],
): WifiMarkerRow | null {
  if (currentRow.id !== undefined) {
    const matchedById = latestRows.find((row) => row.id === currentRow.id);
    if (matchedById) return matchedById;
  }

  const currentKey = getWifiMarkerIdentityKey(currentRow);
  return latestRows.find((row) => getWifiMarkerIdentityKey(row) === currentKey) ?? null;
}

export function mergeWifiMarkerRows(existingRows: WifiMarkerRow[], incomingRows: WifiMarkerRow[]): WifiMarkerRow[] {
  const merged = [...existingRows];
  const indexByKey = new Map<string, number>();

  for (let index = 0; index < merged.length; index++) {
    indexByKey.set(getWifiMarkerIdentityKey(merged[index]), index);
  }

  for (const row of incomingRows) {
    const key = getWifiMarkerIdentityKey(row);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(row);
    } else {
      merged[existingIndex] = row;
    }
  }

  return merged;
}

export function getMaxWifiMarkerId(rows: WifiMarkerRow[]): number | null {
  let maxId: number | null = null;
  for (const row of rows) {
    if (row.id === undefined) continue;
    maxId = maxId === null ? row.id : Math.max(maxId, row.id);
  }
  return maxId;
}

function getStatusIconOperator(operator: string): { folder: string; prefix: string } | null {
  for (const [key, icon] of Object.entries(OPERATOR_STATUS_SVG)) {
    if (operator.includes(key)) return icon;
  }
  return null;
}

export function getWifiMarkerOperatorPrefix(operator: string): "A" | "B" | "" {
  if (operator.includes("电信")) return "A";
  if (operator.includes("联通")) return "B";
  return "";
}

function getWifiMarkerQualityIconState(quality: WifiMarkerQuality): "completed" | "pending" | "danger" {
  if (quality === "double-poor") return "danger";
  if (quality === "single-poor") return "pending";
  return "completed";
}

function normalizeQualityText(value?: string): string {
  return (value ?? "").replace(/\s+/gu, "").toUpperCase();
}

export function getWifiMarkerIdentityKey(row: WifiMarkerRow): string {
  return JSON.stringify([
    row.id ?? null,
    row.wifi_mac,
    row.longitude,
    row.latitude,
  ]);
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toStringOrUndefined(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  return String(value);
}
