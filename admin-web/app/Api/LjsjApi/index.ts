import {
  buildApiUrl,
  deleteJsonMessage,
  fetchJsonData,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_ljsj";
const ljsjListRequests = new Map<string, Promise<LjsjListResult>>();

type RawLjsjRecord = Record<string, unknown>;

/** 蓝军收集附件（附件由 Functions_web 落盘，Dash 提供同源预览代理） */
export type LjsjAttachment = {
  fileId: string;
  name: string;
  size: number;
  fileType: string;
  mimeType: string;
  category: string;
  createdAt: string;
  previewUrl: string;
};

export type LjsjRecord = {
  id: number;
  receiptNo: string;
  infoType: string;
  infoName: string;
  infoBrief: string;
  status: string;
  createdBy: number | null;
  createdByName: string;
  createdByPhone: string;
  /** 提交人所属部门全路径（4 级部门树），服务端按手机号自动填充 */
  branchName: string;
  submittedAt: string;
  reviewedBy: number | null;
  reviewedByName: string;
  reviewedAt: string;
  reviewRemark: string;
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
  attachments: LjsjAttachment[];
};

export type LjsjDetail = LjsjRecord;

export type LjsjListFilter = {
  keyword?: string;
  status?: string;
  infoType?: string;
  createdBy?: number | null;
  beginTime?: string;
  endTime?: string;
};

export type LjsjListResult = {
  records: LjsjRecord[];
  total: number;
  pageNum: number;
  pageSize: number;
};

export type LjsjPayload = {
  info_type?: string;
  info_name?: string;
  info_brief?: string;
  review_remark?: string;
  created_by?: number | null;
  created_by_name?: string;
  created_by_phone?: string;
  submitted_at?: string;
  attachment_file_ids?: string[];
};

/** 蓝军收集信息类型（与小程序端保持一致） */
export const LJSJ_INFO_TYPES = [
  "作战类",
  "通报类",
  "政策类",
  "基础信息类",
  "网络类",
] as const;

export const LJSJ_STATUS_LABELS: Record<string, string> = {
  submitted: "待审查",
  reviewed: "已审查",
};

export function fetchLjsjRecords(
  pageNum: number,
  pageSize: number,
  filter: LjsjListFilter = {},
): Promise<LjsjListResult> {
  const normalizedFilter = {
    keyword: normalizeQuery(filter.keyword),
    status: normalizeQuery(filter.status),
    infoType: normalizeQuery(filter.infoType),
    createdBy: filter.createdBy ?? undefined,
    beginTime: normalizeQuery(filter.beginTime),
    endTime: normalizeQuery(filter.endTime),
  };
  const requestKey = JSON.stringify([pageNum, pageSize, normalizedFilter]);
  const pendingRequest = ljsjListRequests.get(requestKey);
  if (pendingRequest) return pendingRequest;

  const request = loadLjsjRecords(pageNum, pageSize, normalizedFilter).finally(() => {
    if (ljsjListRequests.get(requestKey) === request) {
      ljsjListRequests.delete(requestKey);
    }
  });
  ljsjListRequests.set(requestKey, request);
  return request;
}

async function loadLjsjRecords(
  pageNum: number,
  pageSize: number,
  filter: {
    keyword?: string;
    status?: string;
    infoType?: string;
    createdBy?: number;
    beginTime?: string;
    endTime?: string;
  },
): Promise<LjsjListResult> {
  const { rows, total } = await fetchPageRows<RawLjsjRecord>(
    `${BASE_PATH}/list`,
    {
      page_num: pageNum,
      page_size: pageSize,
      keyword: filter.keyword,
      status: filter.status,
      info_type: filter.infoType,
      created_by: filter.createdBy,
      begin_time: filter.beginTime,
      end_time: filter.endTime,
    },
    "蓝军收集列表加载失败",
  );

  return {
    records: rows.map((row) => normalizeLjsjRecord(row)),
    total,
    pageNum,
    pageSize,
  };
}

export async function getLjsjDetail(rowId: number): Promise<LjsjDetail> {
  const raw = await fetchJsonData<RawLjsjRecord>(`${BASE_PATH}/${rowId}`, "蓝军收集详情加载失败");
  return normalizeLjsjRecord(raw);
}

export async function createLjsjRecord(payload: LjsjPayload): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, "新增蓝军收集失败");
}

export async function updateLjsjRecord(rowId: number, payload: LjsjPayload): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, "更新蓝军收集失败");
}

export async function reviewLjsjRecord(
  rowId: number,
  reviewRemark: string,
  reviewed = true,
): Promise<string> {
  return postJsonMessage(
    `${BASE_PATH}/${rowId}/review`,
    { review_remark: reviewRemark, reviewed },
    "审查蓝军收集失败",
  );
}

export async function deleteLjsjRecord(rowId: number): Promise<string> {
  return deleteJsonMessage(`${BASE_PATH}/${rowId}`, "删除蓝军收集失败");
}

function normalizeLjsjRecord(row: RawLjsjRecord): LjsjRecord {
  return {
    id: readNumber(row.id),
    receiptNo: readString(row.receipt_no ?? row.receiptNo),
    infoType: readString(row.info_type ?? row.infoType),
    infoName: readString(row.info_name ?? row.infoName),
    infoBrief: readText(row.info_brief ?? row.infoBrief),
    status: readString(row.status) === "-" ? "submitted" : readString(row.status),
    createdBy: readNullableNumber(row.created_by ?? row.createdBy),
    createdByName: readString(row.created_by_name ?? row.createdByName),
    createdByPhone: readString(row.created_by_phone ?? row.createdByPhone),
    branchName: readString(row.branch_name ?? row.branchName),
    submittedAt: readString(row.submitted_at ?? row.submittedAt),
    reviewedBy: readNullableNumber(row.reviewed_by ?? row.reviewedBy),
    reviewedByName: readString(row.reviewed_by_name ?? row.reviewedByName),
    reviewedAt: readString(row.reviewed_at ?? row.reviewedAt),
    reviewRemark: readText(row.review_remark ?? row.reviewRemark),
    attachmentCount: Number(row.attachment_count ?? row.attachmentCount ?? 0) || 0,
    createdAt: readString(row.created_at ?? row.createdAt),
    updatedAt: readString(row.updated_at ?? row.updatedAt),
    attachments: withAttachmentPathFallback(
      normalizeAttachments(row.attachments),
      row.attachment_paths ?? row.attachmentPaths,
      (entry): LjsjAttachment => ({
        fileId: entry.fileId,
        name: entry.name,
        size: entry.size,
        fileType: entry.fileType,
        mimeType: entry.mimeType || "application/octet-stream",
        category: entry.category,
        createdAt: "",
        previewUrl: buildApiUrl(entry.path),
      }),
    ),
  };
}

/** 业务表 attachment_paths 数组元素（后端生成的附件描述快照） */
type AttachmentPathEntry = {
  file_id?: unknown;
  name?: unknown;
  path?: unknown;
  file_type?: unknown;
  mime_type?: unknown;
  size?: unknown;
  category?: unknown;
};

type NormalizedAttachmentPath = {
  fileId: string;
  name: string;
  path: string;
  fileType: string;
  mimeType: string;
  size: number;
  category: string;
};

const VIDEO_EXTENSIONS = new Set([
  "mp4", "mov", "avi", "webm", "mkv", "mpg", "mpeg", "3gp", "m4v",
]);
const IMAGE_EXTENSIONS = new Set([
  "jpg", "jpeg", "png", "gif", "webp", "bmp", "tiff", "tif", "heic", "heif",
]);

/** 按 MIME 优先、扩展名兜底推断附件类型 image / video / document */
function inferFileType(fileName: string, mimeType: string): string {
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime.startsWith("image/")) return "image";
  if (lowerMime.startsWith("video/")) return "video";
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  return "document";
}

/** 统一 attachment_paths 元素：对象取字段，纯字符串按路径 + 扩展名推断类型 */
function normalizeAttachmentPathEntry(
  item: unknown,
  index: number,
): NormalizedAttachmentPath | null {
  if (typeof item === "string") {
    const path = item.trim();
    if (!path) return null;
    const fileName = path.split("/").filter(Boolean).pop() ?? `file-${index}`;
    return {
      fileId: fileName.replace(/\.[^.]+$/, "") || `file-${index}`,
      name: fileName,
      path: path.startsWith("/") ? path : `/${path}`,
      fileType: inferFileType(fileName, ""),
      mimeType: "",
      size: 0,
      category: "",
    };
  }

  if (!item || typeof item !== "object") return null;
  const entry = item as AttachmentPathEntry;
  const rawPath = typeof entry.path === "string" ? entry.path.trim() : "";
  if (!rawPath) return null;
  const fileName = rawPath.split("/").filter(Boolean).pop() ?? `file-${index}`;
  const mimeType = typeof entry.mime_type === "string" ? entry.mime_type : "";
  return {
    fileId:
      (typeof entry.file_id === "string" && entry.file_id) ||
      fileName.replace(/\.[^.]+$/, "") ||
      `file-${index}`,
    name: (typeof entry.name === "string" && entry.name) || fileName,
    path: rawPath.startsWith("/") ? rawPath : `/${rawPath}`,
    fileType:
      (typeof entry.file_type === "string" && entry.file_type) ||
      inferFileType(fileName, mimeType),
    mimeType,
    size: Number(entry.size) || 0,
    category: typeof entry.category === "string" ? entry.category : "",
  };
}

/**
 * 附件列表为空时，用业务表 attachment_paths 兜底重建附件项。
 *
 * 兼容两种历史格式：
 *  - 纯路径数组 ["/api/sc/..."]（按扩展名推断类型）
 *  - 结构化数组 [{ file_id, name, path, file_type, mime_type, size, category }]
 */
function withAttachmentPathFallback<T extends { previewUrl: string }>(
  items: T[],
  rawPaths: unknown,
  build: (entry: NormalizedAttachmentPath, index: number) => T,
): T[] {
  if (items.length > 0) return items;

  let list: unknown[] = [];
  if (typeof rawPaths === "string" && rawPaths.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawPaths);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  } else if (Array.isArray(rawPaths)) {
    list = rawPaths;
  }

  const entries: NormalizedAttachmentPath[] = [];
  list.forEach((item, index) => {
    const normalized = normalizeAttachmentPathEntry(item, index);
    if (normalized) entries.push(normalized);
  });
  return entries.map((entry, index) => build(entry, index));
}

function normalizeAttachments(value: unknown): LjsjAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const raw = (item ?? {}) as RawLjsjRecord;
    const fileId = readString(raw.file_id ?? raw.fileId);
    const previewPath = readString(raw.preview_url ?? raw.previewUrl);
    return {
      fileId,
      name: readString(raw.name),
      size: Number(raw.size ?? 0) || 0,
      fileType: readString(raw.file_type ?? raw.fileType),
      mimeType: readString(raw.mime_type ?? raw.mimeType),
      category: readString(raw.category),
      createdAt: readString(raw.created_at ?? raw.createdAt),
      previewUrl:
        fileId === "-"
          ? "-"
          : buildApiUrl(previewPath === "-" ? `/api/sc/system/sc_collection/file/${fileId}` : previewPath),
    };
  });
}

function normalizeQuery(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function readString(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

function readText(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  return text || "";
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
