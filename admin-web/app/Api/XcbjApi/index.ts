import {
  deleteJsonMessage,
  fetchJsonData,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_xcbj";
const inFlightListRequests = new Map<string, Promise<XcbjListResult>>();

type RawXcbjRecord = Record<string, unknown>;

export type XcbjRecord = {
  id: number;
  customerName: string;
  phoneNumber: string;
  wifiDataId: number | null;
  siteAddress: string;
  wifiDistrict: string;
  wifiServiceCenter: string;
  wifiOperator: string;
  wifiVillageId: string;
  createTime: string;
  updateTime: string;
};

export type XcbjListResult = {
  records: XcbjRecord[];
  total: number;
  pageNum: number;
  pageSize: number;
};

export type XcbjPayload = {
  customer_name?: string;
  phone_number?: string;
  wifi_data_id?: number | null;
  site_address?: string;
};

export function fetchXcbjRecords(
  pageNum: number,
  pageSize: number,
  keyword = "",
): Promise<XcbjListResult> {
  const normalizedKeyword = keyword.trim();
  const requestKey = `${pageNum}:${pageSize}:${normalizedKeyword}`;
  const inFlightRequest = inFlightListRequests.get(requestKey);
  if (inFlightRequest) return inFlightRequest;

  const request = loadXcbjRecords(pageNum, pageSize, normalizedKeyword);
  const sharedRequest = request.finally(() => {
    if (inFlightListRequests.get(requestKey) === sharedRequest) {
      inFlightListRequests.delete(requestKey);
    }
  });
  inFlightListRequests.set(requestKey, sharedRequest);
  return sharedRequest;
}

async function loadXcbjRecords(
  pageNum: number,
  pageSize: number,
  keyword: string,
): Promise<XcbjListResult> {
  const { rows, total } = await fetchPageRows<RawXcbjRecord>(
    `${BASE_PATH}/list`,
    {
      page_num: pageNum,
      page_size: pageSize,
      keyword: normalizeQuery(keyword),
    },
    "现场办结登记列表加载失败",
  );

  return {
    records: rows.map(normalizeXcbjRecord),
    total,
    pageNum,
    pageSize,
  };
}

export async function fetchXcbjRecord(rowId: number): Promise<XcbjRecord | null> {
  const row = await fetchJsonData<RawXcbjRecord>(
    `${BASE_PATH}/${rowId}`,
    "现场办结登记详情加载失败",
  );
  if (!row || Object.keys(row).length === 0) return null;
  const record = normalizeXcbjRecord(row);
  return record.id > 0 ? record : null;
}

export async function createXcbjRecord(payload: XcbjPayload): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, "新增现场办结登记失败");
}

export async function updateXcbjRecord(
  rowId: number,
  payload: XcbjPayload,
): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, "更新现场办结登记失败");
}

export async function deleteXcbjRecords(ids: number[]): Promise<string> {
  const normalizedIds = Array.from(new Set(ids))
    .filter((id) => Number.isInteger(id) && id > 0)
    .sort((left, right) => left - right);
  if (normalizedIds.length === 0) {
    throw new Error("请选择需要删除的现场办结登记");
  }
  return deleteJsonMessage(
    `${BASE_PATH}/${normalizedIds.join(",")}`,
    "删除现场办结登记失败",
  );
}

function normalizeXcbjRecord(row: RawXcbjRecord): XcbjRecord {
  return {
    id: readNumber(row.id),
    customerName: readString(row.customer_name ?? row.customerName),
    phoneNumber: readString(row.phone_number ?? row.phoneNumber),
    wifiDataId: readNullableNumber(row.wifi_data_id ?? row.wifiDataId),
    siteAddress: readString(row.site_address ?? row.siteAddress),
    wifiDistrict: readString(row.wifi_district ?? row.wifiDistrict),
    wifiServiceCenter: readString(row.wifi_service_center ?? row.wifiServiceCenter),
    wifiOperator: readString(row.wifi_operator ?? row.wifiOperator),
    wifiVillageId: readString(row.wifi_village_id ?? row.wifiVillageId ?? row.village_id ?? row.villageId),
    createTime: readString(row.create_time ?? row.createTime ?? row.created_at ?? row.createdAt),
    updateTime: readString(row.update_time ?? row.updateTime ?? row.updated_at ?? row.updatedAt),
  };
}

function normalizeQuery(value: string): string | undefined {
  const normalized = value.trim();
  return normalized || undefined;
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
