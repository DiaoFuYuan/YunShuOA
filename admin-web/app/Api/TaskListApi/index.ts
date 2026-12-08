/**
 * api/TaskListApi.ts — 任务派发列表接口客户端
 *
 * 对应后端 /api/sc/system/sc_wifi_tasklist 接口。
 */

import type { LatLngPoint } from "../../MapManagement/core/MapTypes";
import {
  normalizeWifiMarkerRows,
  type WifiMarkerInput,
  type WifiMarkerRow,
} from "../../MapManagement/wifi/WifiMarkers";
import {
  authJsonHeaders,
  buildApiUrl,
  deleteJsonMessage,
  encryptedFetch,
  fetchPageRows,
  readApiJsonResponse,
} from "../shared/ApiBaseClient";
import { fetchWifiMarkerById } from "../WifiDataApi";

/* ---------- API 类型 ---------- */

type ApiResponse<T> = {
  code?: number;
  success?: boolean;
  msg?: string;
  message?: string;
  data: T | null;
};

export type PointCoord = {
  id: number;
  lat: number;
  lng: number;
};

export type TaskRecord = {
  id: number;
  task_name: string;
  point_count: number;
  polygon_coords: LatLngPoint[];
  point_coords: PointCoord[];
  assigned_user_name: string | null;
  assigned_user_phone: string | null;
  created_by_name: string | null;
  created_by_phone: string | null;
  service_center: string | null;
  status: string;
  filter_conditions: string | null;
  task_progress_detail: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

/** include_time=true 时返回的触客记录；旧记录没有时间。 */
export type VisitRecord = {
  visit_status: string;
  visit_time: string | null;
};

/** 兼容任务列表中的状态字符串与 progress 接口的带时间记录。 */
export type TaskProgressDetail = {
  [pointId: string]: {
    [visitCount: string]: string | VisitRecord;
  };
};

export function visitStatusOf(value: string | VisitRecord): string {
  return typeof value === "string" ? value : value.visit_status;
}

export function visitTimeOf(value: string | VisitRecord): string | null {
  return typeof value === "string" ? null : value.visit_time;
}

export type TaskCreateInput = {
  task_name: string;
  point_count: number;
  polygon_coords: LatLngPoint[];
  point_coords: PointCoord[];
  filter_conditions?: string;
  created_by_name?: string;
  created_by_phone?: string;
};

export type TaskUpdateInput = {
  assigned_user_name?: string;
  assigned_user_phone?: string;
  created_by_name?: string;
  created_by_phone?: string;
  service_center?: string;
  status?: string;
};

type ScWifiTasklistRecord = {
  id: number;
  task_name: string;
  point_count: number;
  polygon_coords: string;
  point_coords: string;
  assigned_user_name: string | null;
  assigned_user_phone: string | null;
  assigned_user_account: string | null;
  created_by_name: string | null;
  created_by_phone: string | null;
  service_center: string | null;
  status: string;
  filter_conditions: string | null;
  task_progress_detail: string | null;
  created_at: string | null;
  updated_at: string | null;
  finished_at: string | null;
};

type ScWifiTasklistCreateInput = {
  taskName: string;
  pointCount: number;
  polygonCoords: string;
  pointCoords: string;
  assignedUserName?: string;
  assignedUserPhone?: string;
  assignedUserAccount?: string;
  createdByName?: string;
  createdByPhone?: string;
  serviceCenter?: string;
  filterConditions?: string;
};

type ScWifiTasklistUpdateInput = {
  assigned_user_name?: string;
  assigned_user_phone?: string;
  assigned_user_account?: string;
  created_by_name?: string;
  created_by_phone?: string;
  service_center?: string;
  status?: string;
};

const BASE_PATH = "/api/sc/system/sc_wifi_tasklist";
const WIFI_DETAIL_FALLBACK_CONCURRENCY = 4;

/* ---------- API 函数 ---------- */

/** 获取任务列表 */
export async function fetchTaskList(): Promise<TaskRecord[]> {
  const page = await fetchPageRows<ScWifiTasklistRecord>(
    `${BASE_PATH}/list`,
    { page_num: 1, page_size: 500 },
    "获取任务列表失败",
  );
  return page.rows.map(normalizeTaskRecord);
}

/** 创建任务 */
export async function createTask(input: TaskCreateInput): Promise<TaskRecord> {
  const payload: ScWifiTasklistCreateInput = {
    taskName: input.task_name,
    pointCount: input.point_count,
    polygonCoords: JSON.stringify(toBackendPolygonCoords(input.polygon_coords)),
    pointCoords: JSON.stringify(input.point_coords),
    filterConditions: input.filter_conditions,
    createdByName: input.created_by_name,
    createdByPhone: input.created_by_phone,
  };

  const resp = await encryptedFetch(buildApiUrl(BASE_PATH), {
    method: "POST",
    headers: authJsonHeaders(),
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(errText || `创建任务失败 (HTTP ${resp.status})`);
  }
  const json = await readApiJsonResponse<ApiResponse<ScWifiTasklistRecord>>(resp);
  if (!isSuccess(json)) {
    throw new Error(json.msg || json.message || "创建任务失败");
  }
  if (json.data) {
    return normalizeTaskRecord(json.data);
  }

  const records = await fetchTaskList();
  const created = records.find((record) => record.task_name === input.task_name);
  if (!created) {
    throw new Error("创建任务成功，但未能读取新任务详情");
  }
  return created;
}

/** 更新任务（派发信息） */
export async function updateTaskDispatch(
  taskId: number,
  input: TaskUpdateInput,
): Promise<TaskRecord | null> {
  const payload = normalizeTaskUpdateInput(input);
  const resp = await encryptedFetch(buildApiUrl(`${BASE_PATH}/${taskId}`), {
    method: "PUT",
    headers: authJsonHeaders(),
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error(`更新任务失败 (HTTP ${resp.status})`);
  }
  const json = await readApiJsonResponse<ApiResponse<ScWifiTasklistRecord>>(resp);
  if (!isSuccess(json)) {
    throw new Error(json.msg || json.message || "更新任务失败");
  }
  if (json.data) {
    return normalizeTaskRecord(json.data);
  }

  // fallback：重新读取任务详情
  const detail = await encryptedFetch(buildApiUrl(`${BASE_PATH}/${taskId}`), {
    headers: authJsonHeaders(),
  });
  if (!detail.ok) return null;
  const detailJson = await readApiJsonResponse<ApiResponse<ScWifiTasklistRecord>>(detail);
  if (!isSuccess(detailJson) || !detailJson.data) return null;
  return normalizeTaskRecord(detailJson.data);
}

/** 获取任务下所有点位对应的 WiFi 采样数据 */
export async function fetchTaskWifiData(
  taskId: number,
  pointIds: number[] = [],
): Promise<WifiMarkerRow[]> {
  if (pointIds.length > 0) {
    return fetchTaskWifiDataByIds(pointIds);
  }

  try {
    return await fetchTaskWifiDataFromPath(
      buildApiUrl(`${BASE_PATH}/${taskId}/wifi-data`),
    );
  } catch (taskEndpointError) {
    throw taskEndpointError;
  }
}

async function fetchTaskWifiDataByIds(pointIds: number[]): Promise<WifiMarkerRow[]> {
  const uniqueIds = Array.from(new Set(pointIds));
  const rows: WifiMarkerRow[] = [];

  for (let index = 0; index < uniqueIds.length; index += WIFI_DETAIL_FALLBACK_CONCURRENCY) {
    const batch = uniqueIds.slice(index, index + WIFI_DETAIL_FALLBACK_CONCURRENCY);
    const batchRows = await Promise.all(batch.map((pointId) => fetchWifiMarkerById(pointId)));
    rows.push(...batchRows.filter((row): row is WifiMarkerRow => row !== null));
  }

  return rows;
}

async function fetchTaskWifiDataFromPath(path: string): Promise<WifiMarkerRow[]> {
  const response = await encryptedFetch(path, {
    method: "GET",
    headers: authJsonHeaders(),
  });
  if (!response.ok) {
    throw new Error(`获取任务点位失败 (HTTP ${response.status})`);
  }
  const json = await readApiJsonResponse<ApiResponse<WifiMarkerInput[]>>(response);
  if (!isSuccess(json)) {
    throw new Error(json.msg || json.message || "获取任务点位失败");
  }
  return normalizeWifiMarkerRows(json.data ?? []);
}

/** 删除任务 */
export async function deleteTask(taskId: number): Promise<void> {
  await deleteJsonMessage(`${BASE_PATH}/${taskId}`, "删除任务失败");
}

/** 同步所有任务的完成状态（根据点位完成情况） */
export async function syncAllTaskCompletion(): Promise<{ synced: number; updated: number }> {
  return { synced: 0, updated: 0 };
}

/** 更新任务触客记录 */
export async function updateTaskProgressDetail(
  taskId: number,
  pointId: string,
  visitCount: string,
  visitStatus: string,
): Promise<void> {
  const resp = await encryptedFetch(buildApiUrl(`${BASE_PATH}/${taskId}/progress`), {
    method: "PUT",
    headers: authJsonHeaders(),
    body: JSON.stringify({
      point_id: pointId,
      visit_count: visitCount,
      visit_status: visitStatus,
    }),
  });
  if (!resp.ok) {
    const json = await readApiJsonResponse<ApiResponse<null>>(resp).catch(() => null);
    throw new Error(json?.msg || json?.message || "更新触客记录失败");
  }
}

/** 获取任务触客记录 */
export async function fetchTaskProgressDetail(taskId: number, includeTime = false): Promise<TaskProgressDetail> {
  const query = includeTime ? "?include_time=true" : "";
  const resp = await encryptedFetch(buildApiUrl(`${BASE_PATH}/${taskId}/progress${query}`), {
    method: "GET",
    headers: authJsonHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`获取触客记录失败 (HTTP ${resp.status})`);
  }
  const json = await readApiJsonResponse<ApiResponse<TaskProgressDetail>>(resp);
  if (!isSuccess(json)) {
    throw new Error(json.msg || json.message || "获取触客记录失败");
  }
  return json.data ?? {};
}

function normalizeTaskRecord(record: ScWifiTasklistRecord): TaskRecord {
  return {
    id: record.id,
    task_name: record.task_name,
    point_count: Number(record.point_count ?? 0),
    polygon_coords: parsePolygonCoords(record.polygon_coords),
    point_coords: parsePointCoords(record.point_coords),
    assigned_user_name: record.assigned_user_name,
    assigned_user_phone: record.assigned_user_phone,
    created_by_name: record.created_by_name ?? null,
    created_by_phone: record.created_by_phone ?? null,
    service_center: record.service_center,
    status: record.status,
    filter_conditions: record.filter_conditions,
    task_progress_detail: record.task_progress_detail,
    created_at: record.created_at ?? "",
    updated_at: record.updated_at ?? "",
    finished_at: record.finished_at,
  };
}

function isSuccess(response: { code?: number }): boolean {
  if ((response as { success?: boolean }).success === false) return false;
  return response.code === undefined || response.code === 0 || response.code === 200;
}

function normalizeTaskUpdateInput(input: TaskUpdateInput): ScWifiTasklistUpdateInput {
  return {
    assigned_user_name: input.assigned_user_name,
    assigned_user_phone: input.assigned_user_phone,
    created_by_name: input.created_by_name,
    created_by_phone: input.created_by_phone,
    service_center: input.service_center,
    status: normalizeBackendTaskStatus(input.status),
  };
}

function normalizeBackendTaskStatus(status?: string): string | undefined {
  const normalized = (status ?? "").trim();
  if (!normalized) return undefined;
  if (["进行中", "任务进行中", "已派发", "inprogress", "in_progress", "processing"].includes(normalized)) {
    return "进行中";
  }
  if (["已完成", "已完结", "完结", "完成", "completed", "complete", "done", "finished"].includes(normalized)) {
    return "已完成";
  }
  if (["危险状态", "danger", "failed", "failure", "fail", "error"].includes(normalized)) {
    return "危险状态";
  }
  return normalized;
}

function toBackendPolygonCoords(points: LatLngPoint[]): Array<[number, number]> {
  return points.map((point) => [point.lng, point.lat]);
}

async function readApiResponse<T>(
  response: Response,
  fallbackMessage: string,
): Promise<ApiResponse<T>> {
  const text = await response.text();
  if (!text.trim()) {
    return {
      code: response.ok ? 200 : response.status,
      message: response.ok ? "" : `${fallbackMessage} (HTTP ${response.status})`,
      data: null,
    };
  }

  try {
    return JSON.parse(text) as ApiResponse<T>;
  } catch {
    return {
      code: response.ok ? 200 : response.status,
      message: response.ok ? fallbackMessage : `${fallbackMessage} (HTTP ${response.status})`,
      data: null,
    };
  }
}

function parsePolygonCoords(value: string): LatLngPoint[] {
  const parsed = parseJson(value);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((point) => {
      if (Array.isArray(point) && point.length >= 2) {
        const [lng, lat] = point.map(Number);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
      }
      if (point && typeof point === "object") {
        const record = point as Record<string, unknown>;
        const lat = Number(record.lat);
        const lng = Number(record.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
      }
      return null;
    })
    .filter((point): point is LatLngPoint => point !== null);
}

function parsePointCoords(value: string): PointCoord[] {
  const parsed = parseJson(value);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((point, index) => {
      if (Array.isArray(point) && point.length >= 2) {
        const [lng, lat] = point.map(Number);
        return Number.isFinite(lat) && Number.isFinite(lng)
          ? { id: index + 1, lat, lng }
          : null;
      }
      if (point && typeof point === "object") {
        const record = point as Record<string, unknown>;
        const lat = Number(record.lat);
        const lng = Number(record.lng);
        const id = Number(record.id ?? index + 1);
        return Number.isFinite(lat) && Number.isFinite(lng) && Number.isFinite(id)
          ? { id, lat, lng }
          : null;
      }
      return null;
    })
    .filter((point): point is PointCoord => point !== null);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value || "[]");
  } catch {
    return [];
  }
}
