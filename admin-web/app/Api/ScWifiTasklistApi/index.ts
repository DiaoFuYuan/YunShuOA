/**
 * Api/ScWifiTasklistApi — WiFi 任务列表接口层
 *
 * 对应后端：/api/sc/system/sc_wifi_tasklist/*
 * 数据库表：biz_CoreData.sc_wifi_tasklist
 *
 * WHY: 统一放在 app/Api/ 下，与 LoginApi 同级，方便全局引用和维护。
 */

import {
  normalizeWifiMarkerRows,
  type WifiMarkerInput,
  type WifiMarkerRow,
} from "../../MapManagement/wifi/WifiMarkers";
import {
  deleteJsonMessage,
  fetchJsonData,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

const BASE_PATH = '/api/sc/system/sc_wifi_tasklist';

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

/** WiFi 任务列表完整记录 */
export type ScWifiTasklist = {
  id: number;
  created_at: string | null;
  updated_at: string | null;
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
  task_progress_detail?: string | null;
  finished_at: string | null;
};

/** 新增任务请求体 */
export type ScWifiTasklistCreate = {
  task_name: string;
  point_count: number;
  polygon_coords: string;
  point_coords: string;
  assigned_user_name?: string;
  assigned_user_phone?: string;
  assigned_user_account?: string;
  created_by_name?: string;
  created_by_phone?: string;
  service_center?: string;
  status?: string;
};

/** 更新任务请求体 */
export type ScWifiTasklistUpdate = Partial<ScWifiTasklistCreate>;

/** 分页查询参数 */
export type ScWifiTasklistPageQuery = {
  page_num: number;
  page_size: number;
  task_name?: string;
  status?: string;
  service_center?: string;
  assigned_user_account?: string;
};

// ---------------------------------------------------------------------------
// API 调用
// ---------------------------------------------------------------------------

/** 分页查询 WiFi 任务列表 */
export async function fetchScWifiTasklistPage(
  query: ScWifiTasklistPageQuery,
  options?: { signal?: AbortSignal },
): Promise<{ total: number; rows: ScWifiTasklist[] }> {
  return fetchPageRows<ScWifiTasklist>(`${BASE_PATH}/list`, query, '查询任务列表失败', options);
}

/** 获取单条任务详情 */
export async function fetchScWifiTasklistDetail(rowId: number): Promise<ScWifiTasklist> {
  return fetchJsonData<ScWifiTasklist>(`${BASE_PATH}/${rowId}`, '获取任务详情失败');
}

/** 获取任务下所有点位对应的 WiFi 采样数据 */
export async function fetchScWifiTasklistWifiData(taskId: number): Promise<WifiMarkerRow[]> {
  const rows = await fetchJsonData<WifiMarkerInput[]>(`${BASE_PATH}/${taskId}/wifi-data`, '获取任务点位数据失败');
  return normalizeWifiMarkerRows(rows);
}

/** 新增任务 */
export async function createScWifiTasklist(payload: ScWifiTasklistCreate): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, '新增任务失败');
}

/** 更新任务 */
export async function updateScWifiTasklist(rowId: number, payload: ScWifiTasklistUpdate): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, '更新任务失败');
}

/** 批量删除任务（ids 逗号分隔） */
export async function deleteScWifiTasklist(ids: string): Promise<string> {
  return deleteJsonMessage(`${BASE_PATH}/${ids}`, '删除任务失败');
}
