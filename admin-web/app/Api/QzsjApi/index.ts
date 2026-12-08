import {
  buildApiUrl,
  deleteJsonMessage,
  fetchJsonData,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_qzsj";
const qzsjListRequests = new Map<string, Promise<QzsjListResult>>();

type RawQzsjRecord = Record<string, unknown>;

export type QzsjType = "propaganda" | "handling" | "violation";

export type QzsjAttachment = {
  fileId: string;
  name: string;
  size: number;
  fileType: string;
  mimeType: string;
  category: string;
  createdAt: string;
  previewUrl: string;
};

export type QzsjRecord = {
  id: number;
  receiptNo: string;
  type: string;
  typeLabel: string;
  collectedAt: string;
  category: string;
  location: string;
  feedback: string;
  reportedFrom: string;
  reportType: string;
  appealNumber: string;
  reportProblem: string;
  evidencePoint: string;
  relatedClause: string;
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
  attachments: QzsjAttachment[];
};

export type QzsjDetail = QzsjRecord;

export type QzsjListFilter = {
  keyword?: string;
  status?: string;
  type?: string;
  createdBy?: number | null;
  beginTime?: string;
  endTime?: string;
};

export type QzsjListResult = {
  records: QzsjRecord[];
  total: number;
  pageNum: number;
  pageSize: number;
};

export type QzsjPayload = {
  type?: QzsjType;
  collected_at?: string;
  category?: string;
  location?: string;
  feedback?: string;
  reported_from?: string;
  report_type?: string;
  appeal_number?: string;
  report_problem?: string;
  evidence_point?: string;
  related_clause?: string;
  review_remark?: string;
  created_by?: number | null;
  created_by_name?: string;
  created_by_phone?: string;
  submitted_at?: string;
  attachment_file_ids?: string[];
};

/** 取证类型枚举（与后端 / 小程序端保持一致） */
export const QZSJ_TYPES: Array<{ value: QzsjType; label: string }> = [
  { value: "propaganda", label: "宣传取证" },
  { value: "handling", label: "办理取证" },
  { value: "violation", label: "违规取证" },
];

export const QZSJ_TYPE_LABELS: Record<string, string> = {
  propaganda: "宣传取证",
  handling: "办理取证",
  violation: "违规取证",
};

export const QZSJ_REPORTED_FROM_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "DX", label: "DX（电信）" },
  { value: "LT", label: "LT（联通）" },
];

export const QZSJ_STATUS_LABELS: Record<string, string> = {
  submitted: "待审查",
  reviewed: "已审查",
};

export function fetchQzsjRecords(
  pageNum: number,
  pageSize: number,
  filter: QzsjListFilter = {},
): Promise<QzsjListResult> {
  const normalizedFilter = {
    keyword: normalizeQuery(filter.keyword),
    status: normalizeQuery(filter.status),
    type: normalizeQuery(filter.type),
    createdBy: filter.createdBy ?? undefined,
    beginTime: normalizeQuery(filter.beginTime),
    endTime: normalizeQuery(filter.endTime),
  };
  const requestKey = JSON.stringify([pageNum, pageSize, normalizedFilter]);
  const pendingRequest = qzsjListRequests.get(requestKey);
  if (pendingRequest) return pendingRequest;

  const request = loadQzsjRecords(pageNum, pageSize, normalizedFilter).finally(() => {
    if (qzsjListRequests.get(requestKey) === request) {
      qzsjListRequests.delete(requestKey);
    }
  });
  qzsjListRequests.set(requestKey, request);
  return request;
}

async function loadQzsjRecords(
  pageNum: number,
  pageSize: number,
  filter: {
    keyword?: string;
    status?: string;
    type?: string;
    createdBy?: number;
    beginTime?: string;
    endTime?: string;
  },
): Promise<QzsjListResult> {
  const { rows, total } = await fetchPageRows<RawQzsjRecord>(
    `${BASE_PATH}/list`,
    {
      page_num: pageNum,
      page_size: pageSize,
      keyword: filter.keyword,
      status: filter.status,
      type: filter.type,
      created_by: filter.createdBy,
      begin_time: filter.beginTime,
      end_time: filter.endTime,
    },
    "取证收集列表加载失败",
  );

  return {
    records: rows.map((row) => normalizeQzsjRecord(row)),
    total,
    pageNum,
    pageSize,
  };
}

export async function getQzsjDetail(rowId: number): Promise<QzsjDetail> {
  const raw = await fetchJsonData<RawQzsjRecord>(`${BASE_PATH}/${rowId}`, "取证收集详情加载失败");
  return normalizeQzsjRecord(raw);
}

export async function createQzsjRecord(payload: QzsjPayload): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, "新增取证收集失败");
}

export async function updateQzsjRecord(rowId: number, payload: QzsjPayload): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, "更新取证收集失败");
}

export async function reviewQzsjRecord(
  rowId: number,
  reviewRemark: string,
  reviewed = true,
): Promise<string> {
  return postJsonMessage(
    `${BASE_PATH}/${rowId}/review`,
    { review_remark: reviewRemark, reviewed },
    "审查取证收集失败",
  );
}

export async function deleteQzsjRecord(rowId: number): Promise<string> {
  return deleteJsonMessage(`${BASE_PATH}/${rowId}`, "删除取证收集失败");
}

function normalizeQzsjRecord(row: RawQzsjRecord): QzsjRecord {
  const type = readString(row.type);
  return {
    id: readNumber(row.id),
    receiptNo: readString(row.receipt_no ?? row.receiptNo),
    type: type === "-" ? "" : type,
    typeLabel:
      readString(row.type_label ?? row.typeLabel) === "-"
        ? (QZSJ_TYPE_LABELS[type] ?? type)
        : readString(row.type_label ?? row.typeLabel),
    collectedAt: readString(row.collected_at ?? row.collectedAt),
    category: readString(row.category),
    location: readString(row.location),
    feedback: readText(row.feedback),
    reportedFrom: readString(row.reported_from ?? row.reportedFrom),
    reportType: readString(row.report_type ?? row.reportType),
    appealNumber: readString(row.appeal_number ?? row.appealNumber),
    reportProblem: readText(row.report_problem ?? row.reportProblem),
    evidencePoint: readText(row.evidence_point ?? row.evidencePoint),
    relatedClause: readText(row.related_clause ?? row.relatedClause),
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
      (entry): QzsjAttachment => ({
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

function normalizeAttachments(value: unknown): QzsjAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const raw = (item ?? {}) as RawQzsjRecord;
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
