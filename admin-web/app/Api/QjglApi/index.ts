import {
  deleteJsonMessage,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_qjgl";
const QJGL_LIST_RETRY_DELAYS_MS = [250, 750] as const;
const qjglListRequests = new Map<string, Promise<QjglListResult>>();

type RawQjglRecord = Record<string, unknown>;

/**
 * 历史驳回记录条目。
 *
 * WHY (2026-12-02): 后端 return_reason 只保存最近一次驳回原因，
 * 历史统一存在 return_reason_history（JSON 数组字符串）里，用于驳回弹窗回看。
 */
export type QjglReturnReasonHistoryItem = {
  /** 驳回时间（YYYY-MM-DD HH:mm:ss） */
  time: string;
  /** 本次驳回原因 */
  reason: string;
  /** 驳回人：管理台为管理员姓名，自动审核为「系统审核」 */
  reviewer: string;
  /** 驳回后的工单状态 */
  status: string;
  /** admin / system / history */
  source: string;
};

export type QjglRecord = {
  id: number;
  workOrderNo: string;
  localNumber: string;
  submitterName: string;
  submitterPhone: string;
  remoteNumber: string;
  remoteAttribution: string;
  handlingEntity: string;
  customerName: string;
  idNumber: string;
  address: string;
  gender: string;
  ethnicity: string;
  workOrderStatus: string;
  returnReason: string;
  /** 历史驳回原因（按时间正序，最后一条为最近一次） */
  returnReasonHistory: QjglReturnReasonHistoryItem[];
  reviewerName: string;
  videoPath: string;
  imagePaths: string[];
  supplementaryInfo: string;
  newCustomerIntent: string;
  resourcePrimary: string;
  resourceSecondary: string;
  resourceTertiary: string;
  wifiDataId: number | null;
  wifiOperator: string;
  longitude: string;
  latitude: string;
  gridId: string;
  microGridId: string;
  villageId: string;
  branchName: string;
  createTime: string;
  updateTime: string;
};

export type QjglListFilter = {
  keyword?: string;
  submitterPhone?: string;
  workOrderStatus?: string;
  /** 数据报表范围：scenario=场景化，nonScenario=非场景化（后端据此过滤并校验权限） */
  wifiScope?: "scenario" | "nonScenario";
};

export type QjglListResult = {
  records: QjglRecord[];
  total: number;
  pageNum: number;
  pageSize: number;
};

export type QjglPayload = {
  work_order_no?: string;
  local_number?: string;
  submitter_name?: string;
  submitter_phone?: string;
  remote_number?: string;
  remote_attribution?: string;
  handling_entity?: string;
  customer_name?: string;
  id_number?: string;
  address?: string;
  gender?: string;
  ethnicity?: string;
  work_order_status?: string;
  video_path?: string;
  image_paths?: string;
  supplementary_info?: string;
  new_customer_intent?: string;
  resource_primary?: string;
  resource_secondary?: string;
  resource_tertiary?: string;
  wifi_data_id?: number | null;
};

export function fetchQjglRecords(
  pageNum: number,
  pageSize: number,
  filter: QjglListFilter = {},
): Promise<QjglListResult> {
  const normalizedFilter: QjglListFilter = {
    keyword: normalizeQuery(filter.keyword),
    submitterPhone: normalizeQuery(filter.submitterPhone),
    workOrderStatus: normalizeQuery(filter.workOrderStatus),
    wifiScope: filter.wifiScope,
  };
  const requestKey = JSON.stringify([pageNum, pageSize, normalizedFilter]);
  const pendingRequest = qjglListRequests.get(requestKey);
  if (pendingRequest) return pendingRequest;

  const request = loadQjglRecords(pageNum, pageSize, normalizedFilter)
    .finally(() => {
      if (qjglListRequests.get(requestKey) === request) {
        qjglListRequests.delete(requestKey);
      }
    });
  qjglListRequests.set(requestKey, request);
  return request;
}

async function loadQjglRecords(
  pageNum: number,
  pageSize: number,
  filter: QjglListFilter,
): Promise<QjglListResult> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= QJGL_LIST_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const { rows, total } = await fetchPageRows<RawQjglRecord>(
        `${BASE_PATH}/list`,
        {
          page_num: pageNum,
          page_size: pageSize,
          keyword: filter.keyword,
          submitter_phone: filter.submitterPhone,
          work_order_status: filter.workOrderStatus,
          wifi_scope: filter.wifiScope,
        },
        "弃降管理列表加载失败",
      );

      return {
        records: rows.map(normalizeQjglRecord),
        total,
        pageNum,
        pageSize,
      };
    } catch (error) {
      lastError = error;
      const retryDelay = QJGL_LIST_RETRY_DELAYS_MS[attempt];
      if (retryDelay === undefined || !isRetriableQjglListError(error)) throw error;
      await new Promise<void>((resolve) => window.setTimeout(resolve, retryDelay));
    }
  }

  throw lastError;
}

export async function createQjglRecord(payload: QjglPayload): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, "新增弃降工单失败");
}

export async function updateQjglRecord(rowId: number, payload: QjglPayload): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, "更新弃降工单失败");
}

export async function updateQjglStatus(
  rowId: number,
  workOrderStatus: string,
  returnReason?: string,
): Promise<string> {
  const normalizedReturnReason = returnReason?.trim();
  return putJsonMessage(
    `${BASE_PATH}/${rowId}`,
    {
      work_order_status: workOrderStatus,
      ...(normalizedReturnReason ? { return_reason: normalizedReturnReason } : {}),
    },
    "更新弃降工单状态失败",
  );
}

export async function deleteQjglRecord(rowId: number): Promise<string> {
  return deleteJsonMessage(`${BASE_PATH}/${rowId}`, "删除弃降工单失败");
}

function normalizeQjglRecord(row: RawQjglRecord): QjglRecord {
  return {
    id: readNumber(row.id),
    workOrderNo: readString(row.work_order_no ?? row.workOrderNo),
    localNumber: readString(row.local_number ?? row.localNumber),
    submitterName: readString(row.submitter_name ?? row.submitterName),
    submitterPhone: readString(row.submitter_phone ?? row.submitterPhone),
    remoteNumber: readString(row.remote_number ?? row.remoteNumber),
    remoteAttribution: readString(row.remote_attribution ?? row.remoteAttribution),
    handlingEntity: readString(row.handling_entity ?? row.handlingEntity),
    customerName: readString(row.customer_name ?? row.customerName ?? row.name),
    idNumber: readString(row.id_number ?? row.idNumber ?? row.idcard_number ?? row.idCardNumber ?? row.id_card_number ?? row.id_number),
    address: readString(row.address),
    gender: readString(row.gender),
    ethnicity: readString(row.ethnicity),
    workOrderStatus: normalizeQjglWorkOrderStatus(readString(row.work_order_status ?? row.workOrderStatus)),
    returnReason: readString(row.return_reason ?? row.returnReason),
    returnReasonHistory: parseReturnReasonHistory(
      row.return_reason_history ?? row.returnReasonHistory,
    ),
    reviewerName: readString(row.reviewer_name ?? row.reviewerName),
    // 现场视频与照片同表存储，video_path 为单值相对路径
    // （形如 /sc_qjgl/files/video/xxx.mp4）
    videoPath: normalizeQjglAssetPath(
      readString(row.video_path ?? row.videoPath),
      "video",
    ),
    imagePaths: readPathList(
      row.image_paths ?? row.imagePaths ?? row.scene_image_paths ?? row.sceneImagePaths,
    ).map((path) => normalizeQjglAssetPath(path, "image")),
    supplementaryInfo: readString(row.supplementary_info ?? row.supplementaryInfo ?? row.remark ?? row.remarks),
    newCustomerIntent: readString(row.new_customer_intent ?? row.newCustomerIntent),
    resourcePrimary: readString(row.resource_primary ?? row.resourcePrimary),
    resourceSecondary: readString(row.resource_secondary ?? row.resourceSecondary),
    resourceTertiary: readString(row.resource_tertiary ?? row.resourceTertiary),
    wifiDataId: readNullableNumber(row.wifi_data_id ?? row.wifiDataId),
    wifiOperator: readString(row.wifi_operator ?? row.wifiOperator),
    longitude: readString(row.longitude),
    latitude: readString(row.latitude),
    gridId: readString(row.grid_id ?? row.gridId),
    microGridId: readString(row.micro_grid_id ?? row.microGridId),
    villageId: readString(row.village_id ?? row.villageId),
    branchName: readString(row.branch_name ?? row.branchName),
    createTime: readString(row.create_time ?? row.createTime ?? row.created_at ?? row.createdAt),
    updateTime: readString(row.update_time ?? row.updateTime ?? row.updated_at ?? row.updatedAt),
  };
}

export function normalizeQjglAssetPath(path: string, type: "image" | "video"): string {
  const normalized = path.trim().replace(/\\/g, "/");
  if (!normalized || normalized === "-") return "-";
  if (/^(?:https?:|data:|blob:)/i.test(normalized) || normalized.startsWith("/")) {
    return normalized;
  }
  if (normalized.startsWith("sc_qjgl/")) return `/${normalized}`;
  if (normalized.startsWith("files/")) return `/sc_qjgl/${normalized}`;
  const directory = type === "image" ? "imgs" : "video";
  return `/sc_qjgl/files/${directory}/${normalized}`;
}

function normalizeQuery(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function isRetriableQjglListError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const status = "status" in error ? Number(error.status) : 0;
  return (status >= 500 && status < 600) || /HTTP 5\d\d/i.test(error.message);
}

/** 自动审核产生的「系统审核」记录（source=system / 转人工核对 / 【自动审核】前缀） */
export const AUTO_AUDIT_REVIEWER = "系统审核";
export const AUTO_AUDIT_REASON_PREFIX = "【自动审核】";
export const MANUAL_REVIEW_STATUS = "转人工核对";

/**
 * 判断一条历史记录是否来自自动审核。
 *
 * WHY (2026-12-03): 自动审核（视频材料跳过、转人工核对、OCR 判拒绝）属于系统行为，
 * 不是管理员的驳回动作，因此不参与「历史驳回情况」展示与计数。
 * 兼容三种存量数据形态：source=system、审核人为「系统审核」、状态为「转人工核对」、
 * 原因以「【自动审核】」开头（历史回填条目只有文本，没有 source）。
 */
export function isAutoAuditHistoryItem(
  item: Pick<QjglReturnReasonHistoryItem, "source" | "reviewer" | "status" | "reason">,
): boolean {
  return (
    item.source === "system" ||
    item.reviewer.trim() === AUTO_AUDIT_REVIEWER ||
    item.status.trim() === MANUAL_REVIEW_STATUS ||
    item.reason.trim().startsWith(AUTO_AUDIT_REASON_PREFIX) ||
    item.reason.includes(AUTO_AUDIT_REASON_PREFIX)
  );
}

/**
 * 解析历史驳回原因：兼容「JSON 字符串（MySQL TEXT 列）」与「数组」两种返回。
 * 无法解析时返回空数组，避免脏数据导致整页渲染失败。
 * 自动审核记录在此统一剔除，调用方拿到的就是「纯人工驳回」历史。
 */
export function parseReturnReasonHistory(
  value: unknown,
): QjglReturnReasonHistoryItem[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text || text === "-") return [];
    try {
      parsed = JSON.parse(text);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object",
    )
    .map((item) => ({
      // 历史条目的空值保留空字符串（不用 readString 的 "-" 占位）
      reason: item.reason == null ? "" : String(item.reason),
      reviewer: item.reviewer == null ? "-" : String(item.reviewer),
      source: item.source == null ? "" : String(item.source),
      status: item.status == null ? "" : String(item.status),
      time: item.time == null ? "-" : String(item.time),
    }))
    .filter((item) => item.reason.trim() !== "")
    .filter((item) => !isAutoAuditHistoryItem(item));
}

function readString(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

function readNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 历史审批记录沿用“已通过”，弃降管理页面统一显示为业务状态“已弃降”。 */
function normalizeQjglWorkOrderStatus(status: string): string {
  return status === "已通过" ? "已弃降" : status;
}

function readPathList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).filter(hasPathValue);
  }
  if (typeof value !== "string" || !hasPathValue(value)) return [];
  const trimmed = value.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item)).filter(hasPathValue);
    }
  } catch {
    // image_paths may also be a plain comma-separated string on legacy rows.
  }
  return trimmed.split(",").map((item) => item.trim()).filter(hasPathValue);
}

function hasPathValue(value: string): boolean {
  return Boolean(value && value !== "-");
}
