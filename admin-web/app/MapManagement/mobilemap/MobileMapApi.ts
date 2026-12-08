import {
  getWifiMarkerIdentityKey,
  normalizeWifiMarkerRows,
  type WifiMarkerInput,
  type WifiMarkerRow,
} from "../wifi/WifiMarkers";
import { MobileMapApiError, mobileMapRequest } from "./MobileMapTransport";
export { MobileMapApiError } from "./MobileMapTransport";

const TASK_PAGE_SIZE = 100;
const REQUEST_CONCURRENCY = 4;
type UnknownRecord = Record<string, unknown>;

export type MobileMapUser = {
  id: number | null;
  name: string;
  phone: string;
  accounts: string[];
};
export type MobileMapTask = {
  id: number;
  taskName: string;
  areaCode?: string;
  operationTitle?: string;
  assignedUserPhone: string;
  serviceCenter: string;
  status: string;
  pointCoords: WifiMarkerInput[];
};
export type MobileMapPoint = WifiMarkerRow & {
  taskId: number;
  taskIds?: number[];
  todoTaskIds?: number[];
  placeName?: string;
  taskName: string;
  taskServiceCenter: string;
};
export type MobileMapDataset = {
  user: MobileMapUser;
  tasks: MobileMapTask[];
  points: MobileMapPoint[];
  mode: "authenticated";
};

export async function fetchMobileMapDataset(
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<MobileMapDataset> {
  if (!accessToken.trim()) {
    throw new MobileMapApiError("请从已登录的微信小程序进入高德小程序", 401);
  }
  const user = await fetchMobileMapUser(accessToken, fetcher);
  if (!user.phone && !user.accounts.length && !user.name) {
    throw new MobileMapApiError("当前登录用户缺少派发身份信息，无法匹配工单");
  }
  const tasks = await fetchCurrentUserTasks(accessToken, user, fetcher);
  const groups = await mapWithConcurrency(tasks, (task) => fetchSingleTaskPoints(accessToken, task, fetcher));
  const processedStatuses = await fetchProcessedWifiStatuses(accessToken, user, fetcher);
  const byIdentity = new Map<string, MobileMapPoint>();
  groups.flat().forEach((point) => {
    const key = getWifiMarkerIdentityKey(point);
    const previous = byIdentity.get(key);
    const processedStatus = processedStatuses.get(String(point.id));
    const effectiveStatus = processedStatus || point.task_status;
    const todo = !processedStatus && isMobileMapTodoStatus(effectiveStatus);
    byIdentity.set(key, {
      ...point,
      task_status: effectiveStatus,
      taskIds: [...new Set([...(previous?.taskIds ?? []), point.taskId])],
      todoTaskIds: [...new Set([...(previous?.todoTaskIds ?? []), ...(todo ? [point.taskId] : [])])],
    });
  });
  return { user, tasks, points: Array.from(byIdentity.values()), mode: "authenticated" };
}

// 与 workorder/wifiTasks.js 的 getWifiTaskTabKey 一致；不要仅判断任务总状态。
export function isMobileMapTodoStatus(status?: string) {
  return !/退回|驳回|拒绝|完成|完结|闭环/.test((status ?? "").trim());
}

type ProcessedWifiRecord = { recordType: "ckxs" | "qjgl"; status: string; sortValue: number };

export function getProcessedWifiStatus(recordType: "ckxs" | "qjgl", status: string): string {
  if (/已拒绝|已驳回|拒绝|驳回|退回/.test(status)) return "已退回";
  if (/已完成|已完结|完成|完结|闭环/.test(status)) return "已完结";
  return recordType === "qjgl" ? "已弃降" : "已蓄水";
}

async function fetchProcessedWifiStatuses(accessToken: string, user: MobileMapUser, fetcher: typeof fetch) {
  const latestRecords = new Map<string, ProcessedWifiRecord>();
  if (!user.phone) return new Map<string, string>();
  await Promise.all(([{ path: "/sc_ckxs/", recordType: "ckxs" }, { path: "/sc_qjgl/", recordType: "qjgl" }] as const).map(async ({ path, recordType }) => {
    const signatures = new Set<string>();
    let loaded = 0;
    for (let page = 1; ; page++) {
      const payload = await mobileMapRequest(path, accessToken, fetcher, {
        page_num: page, page_size: TASK_PAGE_SIZE, submitter_phone: user.phone,
      });
      const rows = readRows(payload);
      const signature = JSON.stringify(rows);
      if (rows.length && signatures.has(signature)) throw new MobileMapApiError("待办状态接口返回了重复分页，请重试");
      signatures.add(signature);
      rows.filter(isRecord).forEach(record => {
        const phone = readString(record.submitter_phone || record.submitterPhone || record.created_by_phone || record.createdByPhone || record.creator_phone || record.creatorPhone);
        const id = readString(record.wifi_data_id ?? record.wifiDataId);
        if (phone !== user.phone || !id) return;
        const status = readString(record.work_order_status ?? record.workOrderStatus ?? record.status ?? record.audit_status ?? record.auditStatus);
        const parsedTime = Date.parse(readString(record.update_time ?? record.updateTime ?? record.create_time ?? record.createTime));
        const numericId = Number(record.id);
        const sortValue = Number.isFinite(parsedTime) ? parsedTime : (Number.isFinite(numericId) ? numericId : 0);
        const previous = latestRecords.get(id);
        if (!previous || sortValue >= previous.sortValue) latestRecords.set(id, { recordType, status, sortValue });
      });
      loaded += rows.length;
      const total = readTotal(payload);
      if (!rows.length || (total !== null ? loaded >= total : rows.length < TASK_PAGE_SIZE)) break;
    }
  }));
  return new Map(Array.from(latestRecords, ([id, record]) => [id, getProcessedWifiStatus(record.recordType, record.status)]));
}

export async function fetchMobileMapUser(
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<MobileMapUser> {
  const user = normalizeMobileMapUser(unwrapObject(await mobileMapRequest("/auth/me", accessToken, fetcher)));
  if (!user.id && !user.phone && !user.accounts.length && !user.name) {
    throw new MobileMapApiError("未获取到当前登录用户，请返回小程序重新进入", 401);
  }
  return user;
}

export async function fetchCurrentUserTasks(
  accessToken: string,
  user: MobileMapUser,
  fetcher: typeof fetch = fetch,
): Promise<MobileMapTask[]> {
  const matched = new Map<number, MobileMapTask>();
  const pageSignatures = new Set<string>();
  let loadedRows = 0;
  for (let pageNum = 1; ; pageNum += 1) {
    // 与 pages/workorder 一致：不先按手机号缩小结果，否则账号派发的任务会漏掉。
    // 客户端匹配用于展示；接口自身仍必须按 Bearer 会话控制访问权限。
    const payload = await mobileMapRequest("/sc_wifi_tasklist/", accessToken, fetcher, {
      page_num: pageNum, page_size: TASK_PAGE_SIZE,
    });
    const rawRows = readRows(payload);
    const signature = JSON.stringify(rawRows.map((row) => isRecord(row)
      ? row.id ?? row.row_id ?? row.task_id ?? row : row));
    if (rawRows.length && pageSignatures.has(signature)) {
      throw new MobileMapApiError("工单接口返回了重复分页，请重试，避免遗漏任务");
    }
    pageSignatures.add(signature);
    filterTasksForCurrentUser(rawRows, user).forEach((row) => {
      const task = normalizeMobileMapTask(row);
      if (task) matched.set(task.id, task);
    });
    loadedRows += rawRows.length;
    const total = readTotal(payload);
    if (!rawRows.length || (total !== null ? loadedRows >= total : rawRows.length < TASK_PAGE_SIZE)) break;
  }
  return Array.from(matched.values());
}

export function normalizeMobileMapUser(value: UnknownRecord): MobileMapUser {
  return {
    id: toPositiveNumber(value.id ?? value.user_id ?? value.userId),
    name: readString(value.real_name || value.realName || value.name || value.nick_name || value.nickname),
    phone: readString(value.phonenumber || value.phone || value.phoneNumber || value.mobile || value.mobile_phone),
    accounts: Array.from(new Set([
      value.login_no, value.loginNo, value.username, value.user_name,
      value.userName, value.account, value.login_name,
    ].map(comparable).filter(Boolean))),
  };
}

// 与 wxapp/pages/workorder/wifiTasks.js 的 taskMatchesCurrentUser 保持一致；
// 身份只能来自 /auth/me，不接受 URL 中任意指定的用户、手机号或派发对象。
export function filterTasksForCurrentUser(rows: unknown[], user: MobileMapUser): UnknownRecord[] {
  return rows.filter(isRecord).filter((row) => {
    const phone = comparable(row.assigned_user_phone || row.assignedUserPhone || row.assignee_phone);
    const account = comparable(row.assigned_user_account || row.assignedUserAccount || row.assignee_account);
    const name = comparable(row.assigned_user_name || row.assignedUserName || row.assignee_name);
    return Boolean(
      (phone && phone === comparable(user.phone)) ||
      (account && user.accounts.includes(account)) ||
      (name && name === comparable(user.name)),
    );
  });
}

export function normalizeMobileMapTask(value: UnknownRecord): MobileMapTask | null {
  const id = toPositiveNumber(value.id ?? value.row_id ?? value.rowId ?? value.task_id ?? value.taskId);
  if (id === null) return null;
  // 与小程序 workorder/wifiTasks.js 的任务区、作战名称规则一致。
  const areaText = readString(value.task_area_code || value.taskAreaCode || value.area_code || value.areaCode || value.task_no || value.taskNo || value.task_name || value.taskName || id);
  const operationName = readString(value.operation_name || value.operationName || value.task_name || value.taskName);
  return {
    id,
    areaCode: areaText.match(/RE\d+/i)?.[0].toUpperCase() || areaText || "未编号",
    operationTitle: operationName.replace(/[-_\s]*RE\d+.*/i, "").trim() || "驱虎打狼作战",
    taskName: readString(value.task_name ?? value.taskName ?? value.operation_name) || `任务${id}`,
    assignedUserPhone: readString(value.assigned_user_phone ?? value.assignedUserPhone ?? value.assignee_phone),
    serviceCenter: readString(value.service_center ?? value.serviceCenter),
    status: readString(value.status ?? value.task_status ?? value.taskStatus),
    pointCoords: parsePointCoords(value.point_coords ?? value.pointCoords ?? value.points),
  };
}

async function fetchSingleTaskPoints(
  accessToken: string,
  task: MobileMapTask,
  fetcher: typeof fetch,
): Promise<MobileMapPoint[]> {
  const taskPath = `/sc_wifi_tasklist/${encodeURIComponent(String(task.id))}`;
  const [detailPayload, wifiPayload] = await Promise.all([
    optionalDetail(taskPath, accessToken, fetcher),
    optionalDetail(`${taskPath}/wifi-data`, accessToken, fetcher),
  ]);
  const detail = unwrapObject(detailPayload);
  const detailCoords = parsePointCoords(detail.point_coords ?? detail.pointCoords ?? detail.points);
  const coords = detailCoords.length ? detailCoords : task.pointCoords;
  const wifiRows = wifiPayload === null ? [] : readRows(wifiPayload).filter(isRecord);
  const pointIds = Array.from(new Set((coords.length ? coords : wifiRows)
    .map((row) => readString(row.id ?? row.point_id ?? row.pointId)).filter(Boolean)));
  const pointDetails = await mapWithConcurrency(pointIds, async (id) => unwrapObject(
    await optionalDetail(`/sc_wifi_tasklist/point/${encodeURIComponent(id)}`, accessToken, fetcher),
  ));
  // 与工单页一致：列表坐标 < wifi-data < 点位详情，最新详情负责字段/状态。
  // 这里只按 ID 补齐同一数据库行，最终显示仍按 ID + MAC + 经纬度去重。
  const rows = new Map<string, WifiMarkerInput>();
  [coords, wifiRows, pointDetails].forEach((source) => source.forEach((row) => {
    const id = readString(row.id ?? row.point_id ?? row.pointId);
    if (id) rows.set(id, { ...rows.get(id), ...normalizePointFields(row), id });
  }));
  const sourceRows = Array.from(rows.values()).map(normalizePointFields).map((row) => ({
    ...row,
    latitude: row.latitude ?? row.lat ?? row.y,
    longitude: row.longitude ?? row.lng ?? row.lon ?? row.x,
    task_status: row.task_status || detail.status || task.status,
  })).filter((row) => validCoordinate(row.latitude, 90) && validCoordinate(row.longitude, 180));
  return normalizeWifiMarkerRows(sourceRows).map((point) => ({
    ...point,
    placeName: readString(rows.get(String(point.id))?.place_name || rows.get(String(point.id))?.placeName || rows.get(String(point.id))?.poi_name || rows.get(String(point.id))?.poiName),
    service_center: point.service_center || readString(detail.service_center) || task.serviceCenter,
    taskId: task.id,
    taskName: readString(detail.task_name) || task.taskName,
    taskServiceCenter: readString(detail.service_center) || task.serviceCenter,
  }));
}

async function optionalDetail(path: string, token: string, fetcher: typeof fetch): Promise<unknown> {
  try {
    return await mobileMapRequest(path, token, fetcher);
  } catch (error) {
    // 删除/不存在的详情可退回列表坐标；权限、网络、解密异常不能伪装成“无工单”。
    if (error instanceof MobileMapApiError && error.status === 404) return null;
    throw error;
  }
}

async function mapWithConcurrency<T, R>(items: T[], callback: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += REQUEST_CONCURRENCY) {
    results.push(...await Promise.all(items.slice(offset, offset + REQUEST_CONCURRENCY).map(callback)));
  }
  return results;
}

function readRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) throw new MobileMapApiError("工单接口未返回有效数据");
  for (const key of ["rows", "items", "list", "data"]) {
    if (Array.isArray(value[key])) return value[key] as unknown[];
  }
  if (isRecord(value.data)) return readRows(value.data);
  throw new MobileMapApiError("工单接口缺少列表数据，请检查接口响应");
}
function readTotal(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const nested = isRecord(value.data) ? value.data : null;
  const raw = value.total ?? nested?.total;
  if (raw === null || raw === undefined || raw === "") return null;
  const total = Number(raw);
  return Number.isFinite(total) && total >= 0 ? total : null;
}
function unwrapObject(value: unknown): UnknownRecord {
  if (!isRecord(value)) return {};
  return isRecord(value.data) ? value.data : value;
}
function parsePointCoords(value: unknown): WifiMarkerInput[] {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed) as unknown; } catch { return []; }
  }
  if (isRecord(parsed)) {
    parsed = ["point_coords", "points", "pointList", "point_list", "coordinates", "coords", "items", "rows", "data", "list"]
      .map((key) => (parsed as UnknownRecord)[key]).find(Array.isArray);
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isRecord).map((point) => ({
    ...point,
    id: point.id ?? point.point_id ?? point.pointId ?? point.row_id ?? point.rowId,
    latitude: point.latitude ?? point.lat ?? point.y,
    longitude: point.longitude ?? point.lng ?? point.lon ?? point.x,
  }));
}
function validCoordinate(value: unknown, limit: number): boolean {
  return (typeof value === "number" || typeof value === "string") &&
    String(value).trim() !== "" && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit;
}
function normalizePointFields(row: WifiMarkerInput): WifiMarkerInput {
  const result = { ...row };
  const placeName = row.place_name ?? row.placeName ?? row.poi_name ?? row.poiName;
  if (placeName !== undefined) result.place_name = placeName;
  for (const key of ["wifi_operator", "wifi_mac", "task_status", "service_center", "building_id", "property_id", "village_id", "grid_id", "micro_grid_id", "connected_devices", "strongest_signal", "concentration_period", "my_broadband_other_number", "other_broadband_my_number", "my_broadband_my_number", "other_broadband_other_number"]) {
    const camelKey = key.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase());
    const value = row[key] ?? row[camelKey];
    if (value !== undefined) result[key] = value;
  }
  return result;
}
function comparable(value: unknown): string { return readString(value).toLowerCase(); }
function readString(value: unknown): string { return value === null || value === undefined ? "" : String(value).trim(); }
function toPositiveNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}
function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
