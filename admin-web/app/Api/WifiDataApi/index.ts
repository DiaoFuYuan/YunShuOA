/**
 * api/WifiDataApi.ts — WiFi 数据接口客户端
 *
 * 对应后端 /api/sc/system/sc_wifi_data 接口。
 */

import {
  normalizeWifiMarkerRows,
  type WifiMarkerInput,
  type WifiMarkerRow,
} from "../../MapManagement/wifi/WifiMarkers";
import {
  authJsonHeaders,
  buildApiUrl,
  buildQueryString,
  encryptedFetch,
  fetchPageRows,
  postJsonResponse,
  readApiJsonResponse,
} from "../shared/ApiBaseClient";

const WIFI_DATA_PAGE_SIZE = 5_000;
// 首次进入只建立一次完整缓存。每页 5,000 条、并发 2 页可显著减少请求数量，
// 同时避免四个大响应一起解析造成明显的主线程峰值。
const WIFI_DATA_CONCURRENCY = 2;
const WIFI_DATA_PAGE_MAX_ATTEMPTS = 3;
const BASE_PATH = "/api/sc/system/sc_wifi_data";

type WifiDataPage = {
  total: number;
  rows: WifiMarkerInput[];
};

export type WifiMarkerDataset = {
  total: number;
  rows: WifiMarkerRow[];
};

export type WifiMarkerSyncMeta = {
  total: number;
  maxId: number;
  maxUpdatedAt: string | null;
};

export type WifiMarkerFetchProgress = {
  loadedPages: number;
  totalPages: number;
  loadedRows: number;
  totalRows: number;
};

export type WifiMarkerFetchOptions = {
  forceRefresh?: boolean;
  signal?: AbortSignal;
};

/** 批量导入响应（后端 BulkImportResponse 对应） */
export type WifiBulkImportResult = {
  /** HTTP 请求是否成功（区分"服务端处理但有行级错误"与"请求整体失败"） */
  ok: boolean;
  total: number;
  success: number;
  failed: number;
  errors: Array<{ row_index: number; message: string }>;
};

/** 按 ID 从数据库查询单条 WiFi 数据（完整字段） */
export async function fetchWifiMarkerById(id: number): Promise<WifiMarkerRow | null> {
  try {
    const resp = await encryptedFetch(buildApiUrl(`${BASE_PATH}/${id}`), {
      cache: "no-store",
      headers: authJsonHeaders(),
    });
    // 后端全局加密中间件会把业务响应包成 { encrypted: true, data: "..." }，
    // 必须经 readApiJsonResponse 解密后才能读到 code/msg/业务字段。
    const json = await readApiJsonResponse<Record<string, unknown>>(resp);
    const record = extractWifiMarkerInputFromDetailResponse(json);

    if (!resp.ok || !record) {
      console.warn(`获取 WiFi 数据 ID=${id} 失败`, json.msg || json.message);
      return null;
    }

    const rows = normalizeWifiMarkerRows([record]);
    return rows[0] ?? null;
  } catch (error) {
    console.warn(`获取 WiFi 数据 ID=${id} 失败`, error);
    return null;
  }
}

/**
 * Dash 详情接口当前直接在响应顶层返回记录字段；同时兼容标准 data 包装，
 * 避免解析失败后继续使用 IndexedDB 中的旧 task_status。
 */
export function extractWifiMarkerInputFromDetailResponse(
  response: unknown,
): WifiMarkerInput | null {
  if (!isRecord(response)) return null;

  const nested = response.data;
  if (isWifiMarkerInput(nested)) return nested;
  return isWifiMarkerInput(response) ? response : null;
}

export async function fetchWifiMarkerRowsFromDatabase(
  _afterId?: number | null,
  scope?: { city?: string; district?: string; taskStatus?: string },
): Promise<WifiMarkerRow[]> {
  const dataset = await fetchWifiMarkerDatasetFromDatabase(null, scope);
  return dataset.rows;
}

export async function fetchWifiMarkerDatasetFromDatabase(
  _afterId?: number | null,
  scope?: { city?: string; district?: string; taskStatus?: string },
  onProgress?: (progress: WifiMarkerFetchProgress) => void,
  options?: WifiMarkerFetchOptions,
): Promise<WifiMarkerDataset> {
  const firstPage = await fetchWifiDataPageWithRetry(
    1,
    scope,
    WIFI_DATA_PAGE_SIZE,
    options?.forceRefresh,
    options?.signal,
  );
  const items = [...firstPage.rows];
  const pageNumbers: number[] = [];
  const pageCount = Math.max(1, Math.ceil(firstPage.total / WIFI_DATA_PAGE_SIZE));
  let loadedPages = 1;
  let loadedRows = firstPage.rows.length;
  onProgress?.({
    loadedPages,
    totalPages: pageCount,
    loadedRows,
    totalRows: firstPage.total,
  });

  for (let pageNum = 2; pageNum <= pageCount; pageNum++) {
    pageNumbers.push(pageNum);
  }

  const pages = await mapWithConcurrency(pageNumbers, WIFI_DATA_CONCURRENCY, async (pageNum) => {
    const page = await fetchWifiDataPageWithRetry(
      pageNum,
      scope,
      WIFI_DATA_PAGE_SIZE,
      options?.forceRefresh,
      options?.signal,
    );
    loadedPages += 1;
    loadedRows += page.rows.length;
    onProgress?.({
      loadedPages,
      totalPages: pageCount,
      loadedRows,
      totalRows: firstPage.total,
    });
    return page;
  });
  for (const page of pages) {
    items.push(...page.rows);
  }

  return {
    total: firstPage.total,
    rows: normalizeWifiMarkerRows(items),
  };
}

export async function fetchWifiMarkerTotal(
  scope?: { city?: string; district?: string },
): Promise<number> {
  const page = await fetchWifiDataPageWithRetry(1, scope, 1);
  return page.total;
}

export type WifiSyncMetaResponse = {
  code?: number;
  success?: boolean;
  msg?: string;
  message?: string;
  data?: {
    total?: unknown;
    max_id?: unknown;
    max_updated_at?: unknown;
  };
};

export async function fetchWifiMarkerSyncMeta(
  scope?: { city?: string; district?: string },
): Promise<WifiMarkerSyncMeta> {
  const queryString = buildQueryString({
    city: scope?.city,
    district: scope?.district,
  });
  const url = `${BASE_PATH}/sync-meta${queryString ? `?${queryString}` : ""}`;
  const resp = await encryptedFetch(buildApiUrl(url), {
    cache: "no-store",
    headers: authJsonHeaders(),
  });
  // 后端全局加密中间件会把业务响应包成 { encrypted: true, data: "..." }，
  // 必须经 readApiJsonResponse 解密后才能读到 code/data 等业务字段。
  const json = await readApiJsonResponse<WifiSyncMetaResponse>(resp);

  if (!resp.ok || json.code !== 200 || json.success === false || !json.data) {
    throw new Error(json.msg || json.message || "WiFi 点位缓存校验失败");
  }

  const total = Number(json.data.total);
  const maxId = Number(json.data.max_id);
  const maxUpdatedAt = json.data.max_updated_at;
  if (
    !Number.isFinite(total) ||
    total < 0 ||
    !Number.isFinite(maxId) ||
    maxId < 0 ||
    (maxUpdatedAt !== null && typeof maxUpdatedAt !== "string")
  ) {
    throw new Error("WiFi 点位缓存校验响应格式错误");
  }

  return {
    total,
    maxId,
    maxUpdatedAt,
  };
}

/** 单个点位的运营商标识信息（派单详情抽屉的 A/B 徽标用） */
export type WifiPointOperator = {
  id: number;
  /** 电信 / 联通 / 移动；仓库中可能为 null */
  operator: string | null;
  district: string | null;
  serviceCenter: string | null;
};

export type WifiPointOperatorsResult = {
  /** 点位 ID → 运营商信息（只含库中存在的点位） */
  operators: Map<number, WifiPointOperator>;
  /** 库中不存在的点位 ID：点位已失效（清空重导后 ID 重置、旧缓存派单等） */
  missingIds: number[];
};

/**
 * 按点位 ID 批量查询运营商。
 *
 * 后端 `/point-operators` 返回 `{ code, items, missing_ids }`（model_content 平铺）
 * 或把结果包在 data 里，这里两种都兼容。
 */
export async function fetchWifiPointOperators(
  ids: number[],
): Promise<WifiPointOperatorsResult> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id) => Number.isFinite(id) && id > 0)),
  );
  const operators = new Map<number, WifiPointOperator>();
  if (uniqueIds.length === 0) return { operators, missingIds: [] };

  const queryString = buildQueryString({ ids: uniqueIds.join(",") });
  const resp = await encryptedFetch(
    buildApiUrl(`${BASE_PATH}/point-operators?${queryString}`),
    { cache: "no-store", headers: authJsonHeaders() },
  );
  const json = await readApiJsonResponse<unknown>(resp);
  if (!resp.ok) {
    throw new Error(`点位运营商查询失败 (HTTP ${resp.status})`);
  }
  if (!isRecord(json)) {
    throw new Error("点位运营商查询响应格式错误");
  }

  const payload = isRecord(json.data) ? json.data : json;
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  for (const item of rawItems) {
    if (!isRecord(item)) continue;
    const id = Number(item.id);
    if (!Number.isFinite(id)) continue;
    operators.set(id, {
      id,
      operator: readString(item.wifi_operator) || null,
      district: readString(item.district) || null,
      serviceCenter: readString(item.service_center) || null,
    });
  }

  const rawMissing = Array.isArray(payload.missing_ids) ? payload.missing_ids : [];
  const missingIds = rawMissing
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);

  return { operators, missingIds };
}

export function buildWifiDataUrl(skip: number, forceRefresh = false): string {
  const pageNum = Math.floor(skip / WIFI_DATA_PAGE_SIZE) + 1;
  const query: Record<string, string | number | null | undefined> = {
    page_num: pageNum,
    page_size: WIFI_DATA_PAGE_SIZE,
    force_refresh: forceRefresh ? "true" : undefined,
  };
  const queryString = buildQueryString(query);
  return buildApiUrl(`${BASE_PATH}/list${queryString ? `?${queryString}` : ""}`);
}

/**
 * 批量更新 WiFi 数据的任务状态。
 * @param ids WiFi 数据 ID 列表
 * @param taskStatus 新任务状态
 */
export async function batchUpdateWifiTaskStatus(
  ids: number[],
  taskStatus: string,
): Promise<number> {
  const uniqueIds = Array.from(new Set(ids));
  await mapWithConcurrency(uniqueIds, WIFI_DATA_CONCURRENCY, async (id) => {
    const resp = await encryptedFetch(buildApiUrl(`${BASE_PATH}/${id}`), {
      method: "PUT",
      headers: authJsonHeaders(),
      body: JSON.stringify({ task_status: normalizeBackendTaskStatus(taskStatus) }),
    });
    if (!resp.ok) {
      let message = `更新 WiFi 数据 ${id} 任务状态失败`;
      try {
        const json = await readApiJsonResponse<{ msg?: string; message?: string }>(resp);
        message = json.msg || json.message || message;
      } catch {
        // 错误响应体不可解析时使用默认消息
      }
      throw new Error(message);
    }
  });
  return uniqueIds.length;
}

function normalizeBackendTaskStatus(status: string): string {
  const normalized = status.trim();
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

/** 批量导入 WiFi 数据。 */
export async function bulkImportWifiData(
  rows: Array<Record<string, unknown>>,
): Promise<WifiBulkImportResult> {
  let json: unknown;
  try {
    json = await postJsonResponse<unknown, { rows: Array<Record<string, unknown>> }>(
      `${BASE_PATH}/bulk`,
      { rows },
    );
  } catch (error) {
    return createBulkImportFailure(
      rows.length,
      error instanceof Error ? error.message : "批量导入请求失败",
    );
  }

  if (!isRecord(json)) {
    throw new Error("批量导入接口响应格式错误");
  }

  const message = readString(json.msg) || readString(json.message);
  const responseCode = readOptionalNonNegativeInteger(json.code);
  if ((responseCode !== null && responseCode !== 200) || json.success === false) {
    return createBulkImportFailure(
      rows.length,
      message || "批量导入失败",
    );
  }

  // 兼容三种后端成功响应：
  // 1. { code, success: true, data: { total, success, failed, errors } }
  // 2. { code, total, success, failed, errors }
  // 3. { code, success: true, msg: "操作成功" }
  // 第 3 种没有行级统计，但 HTTP 和业务码均成功，只能按整批成功处理。
  const data = isRecord(json.data) ? json.data : json;
  const errors = readBulkImportErrors(data.errors);
  const total = readOptionalNonNegativeInteger(data.total) ?? rows.length;
  const failed = readOptionalNonNegativeInteger(data.failed) ?? errors.length;
  const success = readOptionalNonNegativeInteger(data.success)
    ?? Math.max(0, total - failed);

  return {
    ok: true,
    total,
    success,
    failed,
    errors,
  };
}

function createBulkImportFailure(total: number, message: string): WifiBulkImportResult {
  return {
    ok: false,
    total,
    success: 0,
    failed: total,
    errors: [{ row_index: 0, message }],
  };
}

function readBulkImportErrors(
  value: unknown,
): Array<{ row_index: number; message: string }> {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const rowIndex = readNonNegativeInteger(item.row_index, -1);
    const message = readString(item.message);
    if (rowIndex < 0 || !message) return [];
    return [{ row_index: rowIndex, message }];
  });
}

function readNonNegativeInteger(value: unknown, fallback: number): number {
  return readOptionalNonNegativeInteger(value) ?? fallback;
}

function readOptionalNonNegativeInteger(value: unknown): number | null {
  const parsed = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value)
      : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function fetchWifiDataPage(
  pageNum: number,
  scope?: { city?: string; district?: string; taskStatus?: string },
  pageSize = WIFI_DATA_PAGE_SIZE,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<WifiDataPage> {
  const query: Record<string, string | number | null | undefined> = {
    page_num: pageNum,
    page_size: pageSize,
    city: scope?.city,
    district: scope?.district,
    task_status: scope?.taskStatus,
    force_refresh: forceRefresh ? "true" : undefined,
  };

  const page = await fetchPageRows<WifiMarkerInput>(
    `${BASE_PATH}/list`,
    query,
    "WiFi 数据加载失败",
    { signal },
  );
  return {
    total: page.total,
    rows: page.rows,
  };
}

async function fetchWifiDataPageWithRetry(
  pageNum: number,
  scope?: { city?: string; district?: string; taskStatus?: string },
  pageSize = WIFI_DATA_PAGE_SIZE,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<WifiDataPage> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= WIFI_DATA_PAGE_MAX_ATTEMPTS; attempt++) {
    try {
      return await fetchWifiDataPage(pageNum, scope, pageSize, forceRefresh, signal);
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) throw error;
      lastError = error;
      if (attempt < WIFI_DATA_PAGE_MAX_ATTEMPTS) {
        await waitForRetry(attempt * 500);
      }
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`WiFi 点位第 ${pageNum} 页加载失败，已重试 ${WIFI_DATA_PAGE_MAX_ATTEMPTS} 次：${detail}`);
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === "AbortError";
}

function waitForRetry(delayMs: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, delayMs));
}

function isWifiMarkerInput(value: unknown): value is WifiMarkerInput {
  return isRecord(value) && value.latitude !== undefined && value.longitude !== undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}
