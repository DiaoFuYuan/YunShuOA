/**
 * Api/ScWifiDataApi — WiFi 采样数据接口层
 *
 * 对应后端：/api/sc/system/sc_wifi_data/*
 * 数据库表：biz_CoreData.sc_wifi_data
 *
 * WHY: 统一放在 app/Api/ 下，与 LoginApi 同级，方便全局引用和维护。
 */

import {
  deleteJsonMessage,
  fetchJsonData,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
  type PageRowsResult,
} from "../shared/ApiBaseClient";

const BASE_PATH = '/api/sc/system/sc_wifi_data';

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

type NullableString = string | null;
type NullableNumber = number | null;
type NullableDateTime = string | null;

/** WiFi 采样数据完整记录 */
export type ScWifiData = {
  id: number;
  date: string;
  city: NullableString;
  district: NullableString;
  service_center: NullableString;
  market_grid: NullableString;
  wifi_mac: NullableString;
  wifi_operator: NullableString;
  longitude: NullableNumber;
  latitude: NullableNumber;
  building_id: NullableString;
  property_id: NullableString;
  village_id: NullableString;
  grid_id: NullableString;
  micro_grid_id: NullableString;
  connected_devices: NullableNumber;
  strongest_signal: NullableNumber;
  total_samples: NullableNumber;
  poor_samples: NullableNumber;
  poor_sample_ratio: NullableNumber;
  my_broadband_other_number: NullableNumber;
  other_broadband_my_number: NullableNumber;
  my_broadband_my_number: NullableNumber;
  other_broadband_other_number: NullableNumber;
  samples_8_12: NullableNumber;
  samples_12_18: NullableNumber;
  samples_18_24: NullableNumber;
  samples_0_8: NullableNumber;
  sample_ratio_8_12: NullableNumber;
  sample_ratio_12_18: NullableNumber;
  sample_ratio_18_24: NullableNumber;
  sample_ratio_0_8: NullableNumber;
  concentration_period: NullableString;
  task_status: NullableString;
  finished_at: NullableDateTime;
  created_at: NullableDateTime;
  updated_at: NullableDateTime;
};

/** 新增请求体 */
export type ScWifiDataCreate = {
  date: string;
  city?: string | null;
  district?: string | null;
  service_center?: string | null;
  market_grid?: string | null;
  wifi_mac?: string | null;
  wifi_operator?: string | null;
  longitude?: number | null;
  latitude?: number | null;
  building_id?: string | null;
  property_id?: string | null;
  village_id?: string | null;
  grid_id?: string | null;
  micro_grid_id?: string | null;
  connected_devices?: number | null;
  strongest_signal?: number | null;
  total_samples?: number | null;
  poor_samples?: number | null;
  poor_sample_ratio?: number | null;
  my_broadband_other_number?: number | null;
  other_broadband_my_number?: number | null;
  my_broadband_my_number?: number | null;
  other_broadband_other_number?: number | null;
  samples_8_12?: number | null;
  samples_12_18?: number | null;
  samples_18_24?: number | null;
  samples_0_8?: number | null;
  sample_ratio_8_12?: number | null;
  sample_ratio_12_18?: number | null;
  sample_ratio_18_24?: number | null;
  sample_ratio_0_8?: number | null;
  concentration_period?: string | null;
};

/** 更新请求体 */
export type ScWifiDataUpdate = Partial<ScWifiDataCreate>;

/** 分页查询参数 */
export type ScWifiDataPageQuery = {
  page_num: number;
  page_size: number;
  city?: string;
  district?: string;
  service_center?: string;
  wifi_mac?: string;
  wifi_operator?: string;
  task_status?: string;
  date?: string;
  min_lng?: number;
  min_lat?: number;
  max_lng?: number;
  max_lat?: number;
};

// ---------------------------------------------------------------------------
// API 调用
// ---------------------------------------------------------------------------

/** 分页查询 WiFi 采样数据 */
export async function fetchScWifiDataPage(
  query: ScWifiDataPageQuery,
  options?: { signal?: AbortSignal },
): Promise<PageRowsResult<ScWifiData>> {
  return fetchPageRows<ScWifiData>(`${BASE_PATH}/list`, query, '查询WiFi数据失败', options);
}

/** 获取单条详情 */
export async function fetchScWifiDataDetail(rowId: number): Promise<ScWifiData> {
  return fetchJsonData<ScWifiData>(`${BASE_PATH}/${rowId}`, '获取WiFi数据详情失败');
}

/** 新增 */
export async function createScWifiData(payload: ScWifiDataCreate): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, '新增WiFi数据失败');
}

/** 更新 */
export async function updateScWifiData(rowId: number, payload: ScWifiDataUpdate): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, '更新WiFi数据失败');
}

/** 批量删除（ids 逗号分隔） */
export async function deleteScWifiData(ids: string): Promise<string> {
  return deleteJsonMessage(`${BASE_PATH}/${ids}`, '删除WiFi数据失败');
}
