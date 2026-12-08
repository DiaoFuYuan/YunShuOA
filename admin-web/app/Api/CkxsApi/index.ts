import {
  deleteJsonMessage,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

const BASE_PATH = "/api/sc/system/sc_ckxs";
const ckxsListRequests = new Map<string, Promise<CkxsListResult>>();

type RawCkxsRecord = Record<string, unknown>;

export type CkxsRecord = {
  id: number;
  workOrderNo: string;
  contactName: string;
  contactPhone: string;
  contactAddress: string;
  unitDoorNumber: string;
  numberAttribution: string;
  packageTier: string;
  actualConsumption: string;
  broadbandMemberCount: string;
  nextAppointmentTime: string;
  appointmentPackageRemark: string;
  appImgPath: string;
  inquiryComparisonPath: string;
  supplementaryInfo: string;
  newCustomerIntent: string;
  workOrderStatus: string;
  returnReason: string;
  reviewerName: string;
  submitterName: string;
  submitterPhone: string;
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

export type CkxsListFilter = {
  keyword?: string;
  submitterPhone?: string;
  workOrderStatus?: string;
  /** 数据报表范围：scenario=场景化，nonScenario=非场景化（后端据此过滤并校验权限） */
  wifiScope?: "scenario" | "nonScenario";
};

export type CkxsListResult = {
  records: CkxsRecord[];
  total: number;
  pageNum: number;
  pageSize: number;
};

export type CkxsPayload = {
  work_order_no?: string;
  contact_name?: string;
  contact_phone?: string;
  contact_address?: string;
  unit_door_number?: string;
  number_attribution?: string;
  package_tier?: string;
  actual_consumption?: string;
  broadband_member_count?: string;
  next_appointment_time?: string;
  appointment_package_remark?: string;
  app_imgs_path?: string;
  inquiry_comparison_path?: string;
  supplementary_info?: string;
  new_customer_intent?: string;
  work_order_status?: string;
  submitter_name?: string;
  submitter_phone?: string;
  wifi_data_id?: number | null;
};

export function fetchCkxsRecords(
  pageNum: number,
  pageSize: number,
  filter: CkxsListFilter = {},
): Promise<CkxsListResult> {
  const normalizedFilter: CkxsListFilter = {
    keyword: normalizeQuery(filter.keyword),
    submitterPhone: normalizeQuery(filter.submitterPhone),
    workOrderStatus: normalizeQuery(filter.workOrderStatus),
    wifiScope: filter.wifiScope,
  };
  const requestKey = JSON.stringify([pageNum, pageSize, normalizedFilter]);
  const pendingRequest = ckxsListRequests.get(requestKey);
  if (pendingRequest) return pendingRequest;

  const request = loadCkxsRecords(pageNum, pageSize, normalizedFilter)
    .finally(() => {
      if (ckxsListRequests.get(requestKey) === request) {
        ckxsListRequests.delete(requestKey);
      }
    });
  ckxsListRequests.set(requestKey, request);
  return request;
}

async function loadCkxsRecords(
  pageNum: number,
  pageSize: number,
  filter: CkxsListFilter,
): Promise<CkxsListResult> {
  const { rows, total } = await fetchPageRows<RawCkxsRecord>(
    `${BASE_PATH}/list`,
    {
      page_num: pageNum,
      page_size: pageSize,
      keyword: filter.keyword,
      submitter_phone: filter.submitterPhone,
      work_order_status: filter.workOrderStatus,
      wifi_scope: filter.wifiScope,
    },
    "触客蓄水列表加载失败",
  );

  return {
    records: rows.map(normalizeCkxsRecord),
    total,
    pageNum,
    pageSize,
  };
}

export async function createCkxsRecord(payload: CkxsPayload): Promise<string> {
  return postJsonMessage(BASE_PATH, payload, "新增触客蓄水工单失败");
}

export async function updateCkxsRecord(rowId: number, payload: CkxsPayload): Promise<string> {
  return putJsonMessage(`${BASE_PATH}/${rowId}`, payload, "更新触客蓄水工单失败");
}

export async function updateCkxsStatus(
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
    "更新触客蓄水工单状态失败",
  );
}

export async function deleteCkxsRecord(rowId: number): Promise<string> {
  return deleteJsonMessage(`${BASE_PATH}/${rowId}`, "删除触客蓄水工单失败");
}

function normalizeCkxsRecord(row: RawCkxsRecord): CkxsRecord {
  return {
    id: readNumber(row.id),
    workOrderNo: readString(row.work_order_no ?? row.workOrderNo),
    contactName: readString(row.contact_name ?? row.contactName),
    contactPhone: readString(row.contact_phone ?? row.contactPhone),
    contactAddress: readString(row.contact_address ?? row.contactAddress),
    unitDoorNumber: readString(row.unit_door_number ?? row.unitDoorNumber),
    numberAttribution: readString(row.number_attribution ?? row.numberAttribution),
    packageTier: readString(row.package_tier ?? row.packageTier),
    actualConsumption: readString(row.actual_consumption ?? row.actualConsumption),
    broadbandMemberCount: readString(row.broadband_member_count ?? row.broadbandMemberCount),
    nextAppointmentTime: readString(row.next_appointment_time ?? row.nextAppointmentTime),
    appointmentPackageRemark: readString(row.appointment_package_remark ?? row.appointmentPackageRemark),
    appImgPath: readString(row.app_imgs_path ?? row.appImgPath ?? row.app_video_path ?? row.appVideoPath),
    inquiryComparisonPath: readString(row.inquiry_comparison_path ?? row.inquiryComparisonPath),
    supplementaryInfo: readString(row.supplementary_info ?? row.supplementaryInfo),
    newCustomerIntent: readString(row.new_customer_intent ?? row.newCustomerIntent),
    workOrderStatus: normalizeCkxsWorkOrderStatus(readString(row.work_order_status ?? row.workOrderStatus)),
    returnReason: readString(row.return_reason ?? row.returnReason),
    reviewerName: readString(row.reviewer_name ?? row.reviewerName),
    submitterName: readString(row.submitter_name ?? row.submitterName),
    submitterPhone: readString(row.submitter_phone ?? row.submitterPhone),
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

function normalizeQuery(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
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

/** 历史审批记录沿用“已通过”，触客蓄水页面统一显示为业务状态“已蓄水”。 */
function normalizeCkxsWorkOrderStatus(status: string): string {
  return status === "已通过" ? "已蓄水" : status;
}
