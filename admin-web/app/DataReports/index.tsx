import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../../common/Icon";
import { DataAdminPagination } from "../../common/DataAdminPagination";
import { DeleteConfirmModal } from "../../common/DeleteConfirmModal";
import type { DataReportTab } from "../../common/Layout";
import { Modal } from "../../common/Modal";
import { PhotoPreviewGallery } from "../../common/PhotoPreviewGallery";
import { SegmentedControl } from "../../common/SegmentedControl";
import { VideoPreviewPlayer } from "../../common/VideoPreviewPlayer";
import { classNames } from "../../utils/className";
import {
  ModalForm,
  ModalFormField,
  ModalFormFooter,
  ModalFormSection,
} from "../../common/ModalForm";
import {
  MARKET_COMPANY_FILTERS,
  getDataReportCompanyScope,
  type MarketCompanyFilter,
} from "../Api/shared/MarketCompanyFilter";
import {
  createCkxsRecord,
  deleteCkxsRecord,
  fetchCkxsRecords,
  updateCkxsRecord,
  updateCkxsStatus,
  type CkxsRecord,
} from "../Api/CkxsApi";
import {
  createQjglRecord,
  deleteQjglRecord,
  fetchQjglRecords,
  updateQjglRecord,
  updateQjglStatus,
  type QjglRecord,
  type QjglReturnReasonHistoryItem,
} from "../Api/QjglApi";
import { CkxsForm } from "./ckxs/CkxsForm";
import { CkxsTable } from "./ckxs/CkxsTable";
import { buildCkxsPayload } from "./ckxs/payload";
import { EMPTY_CKXS_FORM, type CkxsFormMode, type CkxsFormState } from "./ckxs/types";
import { QjglForm } from "./qjgl/QjglForm";
import { QjglTable } from "./qjgl/QjglTable";
import { buildQjglPayload } from "./qjgl/payload";
import { EMPTY_QJGL_FORM, type QjglFormMode, type QjglFormState } from "./qjgl/types";
import { OnsiteCompletionPanel } from "./onsite/OnsiteCompletionPanel";
import { exportCkxsRecords, exportQjglRecords } from "./export";
import {
  fetchAllVisibleRecords,
  filterByMarketCompany,
  filterByWifiDataScope,
  type WifiDataScope,
} from "./classification";
import {
  clearDataReportSessionCache,
  readDataReportSessionCache,
  writeDataReportSessionCache,
} from "./sessionCache";
import {
  WORK_ORDER_STATUSES,
  StatusTag,
  buildPreviewUrl,
  cleanFormValue,
  getFileName,
  hasFile,
  isImageFile,
  type FilePreview,
  type FilePreviewDetail,
} from "./shared";
import {
  fetchWifiDataSummary,
  parseWifiDataId,
  type WifiDataSummaryState,
} from "./wifiSummary";
import { resetDeletedScenarioWifiPoints } from "./wifiPointStatus";

type DataReportsProps = {
  activeTab: DataReportTab;
  currentUserDepartment?: string | null;
  currentUserIdentity?: string | null;
  /** 当前登录管理员展示名（真实姓名优先），用于审核后就地回填审核人员 */
  currentUserName?: string | null;
  dataScopeReady?: boolean;
  keyword: string;
  notice: string;
  onActiveTabChange: (tab: DataReportTab) => void;
  onNoticeChange: (notice: string) => void;
  onResetReady: (reset: () => void) => void;
};

type AppliedFilters = {
  keyword: string;
  status: string;
  submitterPhone: string;
};

/**
 * 历史记录标签文案。
 *
 * WHY: 历史表同时记录「已拒绝（真驳回）」与「待管理员审批（自动审核转人工）」，
 *      统一叫「驳回」会误导，按当时状态区分展示。
 */
function describeRejectHistoryLabel(
  item: QjglReturnReasonHistoryItem,
  index: number,
): string {
  const status = item.status.trim();
  if (status === "已拒绝" || status === "已驳回") {
    return `第 ${index + 1} 次驳回`;
  }
  if (status === "待管理员审批") return "转人工核对";
  return status || "历史记录";
}

/** 本地时间 → YYYY-MM-DD HH:mm:ss（驳回历史时间戳，与后端格式一致） */
function formatNowText(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  );
}

type RejectTarget =
  | { kind: "ckxs"; record: CkxsRecord }
  | { kind: "qjgl"; record: QjglRecord };

/** 删除确认弹窗待删除目标 */
type PendingDelete =
  | { kind: "ckxs"; record: CkxsRecord }
  | { kind: "qjgl"; record: QjglRecord };

const EMPTY_APPLIED_FILTERS: AppliedFilters = {
  keyword: "",
  status: "",
  submitterPhone: "",
};

export function DataReports({
  activeTab,
  currentUserDepartment,
  currentUserIdentity,
  currentUserName = null,
  dataScopeReady = false,
  keyword,
  onActiveTabChange,
  onNoticeChange,
  onResetReady,
}: DataReportsProps) {
  const [ckxsRecords, setCkxsRecords] = useState<CkxsRecord[]>([]);
  const [qjglRecords, setQjglRecords] = useState<QjglRecord[]>([]);
  const [total, setTotal] = useState(0);
  /**
   * 统计条（待处理 / 待审批 / 已弃降）的数据源。
   *
   * WHY（2026-11-24）：原来用 `activeRecords`（仅当前页）统计，总计却取自后端 total，
   * 于是出现「总计 298 / 已弃降 10」这种错位（10 只是当前页的条数）。这里保存当前
   * 筛选范围下的全量记录，使统计口径与分页无关。
   */
  const [summaryRecords, setSummaryRecords] = useState<Array<CkxsRecord | QjglRecord>>([]);
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [status, setStatus] = useState("");
  const [selectedCompany, setSelectedCompany] = useState<MarketCompanyFilter>("全部");
  const [submitterPhone, setSubmitterPhone] = useState("");
  const [localKeyword, setLocalKeyword] = useState("");
  const [appliedFilters, setAppliedFilters] = useState<AppliedFilters>(EMPTY_APPLIED_FILTERS);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [mutatingId, setMutatingId] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [openActionId, setOpenActionId] = useState<number | null>(null);
  const [openApprovalId, setOpenApprovalId] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<RejectTarget | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  /**
   * 拒绝原因草稿（按「类型 + 工单 id」暂存）。
   *
   * WHY: 弹窗被误关闭时不能把已填写的意见丢掉；同一工单重新打开要能续写，
   *      切换到另一条工单才清空，避免把上一条的原因带到下一条。
   */
  const rejectDraftRef = useRef<{ key: string; reason: string } | null>(null);
  /** 驳回弹窗标签页：form=本次驳回，history=历史驳回情况 */
  const [rejectTab, setRejectTab] = useState<"form" | "history">("form");
  /**
   * 「历史驳回原因」只读弹窗目标。
   *
   * WHY (2026-12-02): 二级审批菜单里的「历史驳回原因」按钮需要独立弹窗，
   * 已拒绝（审批按钮置灰）的工单也能回看历次驳回原因。
   */
  const [historyTarget, setHistoryTarget] = useState<
    { workOrderNo: string; items: QjglReturnReasonHistoryItem[] } | null
  >(null);
  const [filePreview, setFilePreview] = useState<FilePreview | null>(null);
  const [wifiSummaryById, setWifiSummaryById] = useState<Record<number, WifiDataSummaryState>>({});
  const [ckxsFormMode, setCkxsFormMode] = useState<CkxsFormMode | null>(null);
  const [ckxsEditingId, setCkxsEditingId] = useState<number | null>(null);
  const [ckxsForm, setCkxsForm] = useState<CkxsFormState>(EMPTY_CKXS_FORM);
  const [ckxsFormBusy, setCkxsFormBusy] = useState(false);
  const [qjglFormMode, setQjglFormMode] = useState<QjglFormMode | null>(null);
  const [qjglEditingId, setQjglEditingId] = useState<number | null>(null);
  const [qjglForm, setQjglForm] = useState<QjglFormState>(EMPTY_QJGL_FORM);
  const [qjglFormBusy, setQjglFormBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<number>>(new Set());
  const loadRequestIdRef = useRef(0);
  const wifiSummaryRequestsRef = useRef<Set<number>>(new Set());
  const scopedRecordsCacheRef = useRef<{
    key: string;
    records: Array<CkxsRecord | QjglRecord>;
  } | null>(null);
  /** 预览弹窗内容容器（视频 + 右侧客户信息）：全屏时用它，右栏才不会丢 */
  const previewContainerRef = useRef<HTMLDivElement | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const effectiveKeyword = appliedFilters.keyword || keyword.trim();
  const activeScope: WifiDataScope = activeTab.startsWith("nonScenario")
    ? "nonScenario"
    : "scenario";
  const activeKind = activeTab.endsWith("Ckxs")
    ? "ckxs"
    : activeTab.endsWith("Abandon")
      ? "abandon"
      : "onsite";
  const activeRecords: Array<CkxsRecord | QjglRecord> = activeKind === "ckxs"
    ? ckxsRecords
    : activeKind === "abandon"
      ? qjglRecords
      : [];
  const activeLabel = activeKind === "ckxs"
    ? "触客蓄水"
    : activeKind === "abandon"
      ? "弃降管理"
      : "现场办结";
  const scopeLabel = activeScope === "scenario" ? "场景化" : "非场景化";
  const activeListTab = activeTab;
  const normalizedIdentity = currentUserIdentity?.trim().toLowerCase() ?? "";
  // 与后端 _BYPASS_ROLES 保持一致：这几类身份不受区县收敛，可查看/导出全市数据
  const CAN_VIEW_CITYWIDE_IDENTITIES = [
    "admin",
    "super_admin",
    "system_admin",
    "inverted_triangle_admin",
  ];
  const canExportAll = CAN_VIEW_CITYWIDE_IDENTITIES.includes(normalizedIdentity);
  const { isDistrictAdmin, company: currentUserCompany } = getDataReportCompanyScope(
    normalizedIdentity,
    currentUserDepartment,
  );
  const effectiveSelectedCompany = isDistrictAdmin
    ? currentUserCompany
    : selectedCompany;

  function applyActiveTabResult(
    result: {
      records: Array<CkxsRecord | QjglRecord>;
      total: number;
      pageNum: number;
      pageSize: number;
    },
  ) {
    if (activeKind === "ckxs") {
      setCkxsRecords(result.records as CkxsRecord[]);
      setQjglRecords([]);
    } else {
      setQjglRecords(result.records as QjglRecord[]);
      setCkxsRecords([]);
    }

    setTotal(result.total);
    setOpenActionId(null);
    setOpenApprovalId(null);
    setFilePreview(null);
    setSelectedRecordIds(new Set());
    onNoticeChange(`${scopeLabel}${activeLabel}已加载 ${result.records.length} 条，本页 ${result.pageNum}/${Math.max(1, Math.ceil(result.total / result.pageSize))}`);
  }

  const fetchScopedRecords = useCallback(async (): Promise<Array<CkxsRecord | QjglRecord>> => {
    if (activeKind === "onsite") return [];
    if (isDistrictAdmin && currentUserCompany === null) {
      throw new Error("无法识别当前区县管理员所属公司，已停止加载数据");
    }
    const filter = {
      keyword: effectiveKeyword,
      submitterPhone: appliedFilters.submitterPhone,
      workOrderStatus: appliedFilters.status,
      // 后端按范围过滤并校验对应细粒度权限（场景化 / 非场景化）
      wifiScope: activeScope,
    };
    const cacheKey = JSON.stringify([activeKind, activeScope, effectiveSelectedCompany, filter]);
    if (scopedRecordsCacheRef.current?.key === cacheKey) {
      return scopedRecordsCacheRef.current.records;
    }

    let scopedRecords: Array<CkxsRecord | QjglRecord>;
    if (activeKind === "ckxs") {
      const visibleRecords = await fetchAllVisibleRecords((nextPageNum, nextPageSize) => (
        fetchCkxsRecords(nextPageNum, nextPageSize, filter)
      ));
      scopedRecords = filterByMarketCompany(
        filterByWifiDataScope(visibleRecords, activeScope),
        effectiveSelectedCompany!,
        (record) => record.branchName,
      );
    } else {
      const visibleRecords = await fetchAllVisibleRecords((nextPageNum, nextPageSize) => (
        fetchQjglRecords(nextPageNum, nextPageSize, filter)
      ));
      scopedRecords = filterByMarketCompany(
        filterByWifiDataScope(visibleRecords, activeScope),
        effectiveSelectedCompany!,
        (record) => record.branchName,
      );
    }
    scopedRecordsCacheRef.current = { key: cacheKey, records: scopedRecords };
    return scopedRecords;
  }, [
    activeKind,
    activeScope,
    appliedFilters.status,
    appliedFilters.submitterPhone,
    currentUserCompany,
    effectiveKeyword,
    effectiveSelectedCompany,
    isDistrictAdmin,
  ]);

  const loadRecords = useCallback(async () => {
    const requestId = loadRequestIdRef.current + 1;
    loadRequestIdRef.current = requestId;
    const cacheParams = {
      tab: activeListTab,
      pageNum,
      pageSize,
      filters: {
        keyword: effectiveKeyword,
        submitterPhone: appliedFilters.submitterPhone,
        status: appliedFilters.status,
        company: effectiveSelectedCompany,
      },
    } as const;
    const cachedResult = readDataReportSessionCache<{
      records: Array<CkxsRecord | QjglRecord>;
      total: number;
      pageNum: number;
      pageSize: number;
    }>(cacheParams);
    if (cachedResult) {
      setLoading(false);
      setErrorMessage(null);
      applyActiveTabResult(cachedResult);
      // 统计用全量集合：命中分页缓存时优先复用内存中的全量缓存（两者同源）
      setSummaryRecords(scopedRecordsCacheRef.current?.records ?? cachedResult.records);
      return;
    }

    setLoading(true);
    setErrorMessage(null);
    try {
      const allScopedRecords = await fetchScopedRecords();
      const pageStart = (pageNum - 1) * pageSize;
      const result = {
        records: allScopedRecords.slice(pageStart, pageStart + pageSize),
        total: allScopedRecords.length,
        pageNum,
        pageSize,
      };
      if (requestId !== loadRequestIdRef.current) return;
      // 统计口径是「当前筛选下的全量数据」，不是当前页
      setSummaryRecords(allScopedRecords);
      writeDataReportSessionCache(cacheParams, result);
      applyActiveTabResult(result);
    } catch (error) {
      if (requestId !== loadRequestIdRef.current) return;
      const message = error instanceof Error ? error.message : `${activeLabel}列表加载失败`;
      setErrorMessage(message);
      setCkxsRecords([]);
      setQjglRecords([]);
      setTotal(0);
      setSummaryRecords([]);
      setOpenActionId(null);
      setOpenApprovalId(null);
      setFilePreview(null);
      setSelectedRecordIds(new Set());
      onNoticeChange(message);
    } finally {
      if (requestId === loadRequestIdRef.current) setLoading(false);
    }
  }, [
    activeLabel,
    activeKind,
    activeListTab,
    appliedFilters.status,
    appliedFilters.submitterPhone,
    effectiveKeyword,
    fetchScopedRecords,
    onNoticeChange,
    pageNum,
    pageSize,
    reloadKey,
    effectiveSelectedCompany,
  ]);

  useEffect(() => {
    // 现场办结面板自行管理数据，不走 CKXS/QJGL 列表加载。
    if (activeKind === "onsite" || !dataScopeReady) return;
    void loadRecords();
    return () => {
      loadRequestIdRef.current += 1;
    };
  }, [activeKind, dataScopeReady, loadRecords]);

  useEffect(() => {
    if (activeKind === "onsite") return;
    onResetReady(() => {
      // 顶部“刷新”是读取数据库最新数据的动作，不应重置用户正在使用的筛选条件。
      // 同时清理列表和分页缓存，确保下一次 loadRecords 一定走后端接口。
      clearDataReportSessionCache();
      scopedRecordsCacheRef.current = null;
      setReloadKey((current) => current + 1);
      setSelectedRecordIds(new Set());
    });
  }, [activeKind, onResetReady]);

  useEffect(() => {
    setPageNum(1);
  }, [keyword]);

  const summary = useMemo(() => buildSummary(summaryRecords, total), [summaryRecords, total]);
  const editingWifiDataId = parseWifiDataId(ckxsForm.wifiDataId);

  useEffect(() => {
    if (ckxsFormMode === null || editingWifiDataId === null) return;
    loadWifiSummaries([editingWifiDataId]);
  }, [ckxsFormMode, editingWifiDataId]);

  function openQjglCreateForm() {
    setQjglForm(EMPTY_QJGL_FORM);
    setQjglEditingId(null);
    setQjglFormMode("create");
  }

  function openCkxsCreateForm() {
    setCkxsForm(EMPTY_CKXS_FORM);
    setCkxsEditingId(null);
    setCkxsFormMode("create");
  }

  function openCkxsEditForm(record: CkxsRecord) {
    setCkxsForm({
      workOrderNo: cleanFormValue(record.workOrderNo),
      contactName: cleanFormValue(record.contactName),
      contactPhone: cleanFormValue(record.contactPhone),
      contactAddress: cleanFormValue(record.contactAddress),
      unitDoorNumber: cleanFormValue(record.unitDoorNumber),
      numberAttribution: cleanFormValue(record.numberAttribution),
      packageTier: cleanFormValue(record.packageTier),
      actualConsumption: cleanFormValue(record.actualConsumption),
      broadbandMemberCount: cleanFormValue(record.broadbandMemberCount),
      nextAppointmentTime: cleanFormValue(record.nextAppointmentTime),
      appointmentPackageRemark: cleanFormValue(record.appointmentPackageRemark),
      appImgPath: cleanFormValue(record.appImgPath),
      inquiryComparisonPath: cleanFormValue(record.inquiryComparisonPath),
      supplementaryInfo: cleanFormValue(record.supplementaryInfo),
      newCustomerIntent: cleanFormValue(record.newCustomerIntent),
      workOrderStatus: cleanFormValue(record.workOrderStatus) || "待处理",
      submitterName: cleanFormValue(record.submitterName),
      submitterPhone: cleanFormValue(record.submitterPhone),
      wifiDataId: record.wifiDataId === null ? "" : String(record.wifiDataId),
      wifiOperator: cleanFormValue(record.wifiOperator),
      longitude: cleanFormValue(record.longitude),
      latitude: cleanFormValue(record.latitude),
      gridId: cleanFormValue(record.gridId),
      microGridId: cleanFormValue(record.microGridId),
    });
    setCkxsEditingId(record.id);
    setCkxsFormMode("edit");
    setOpenActionId(null);
    setOpenApprovalId(null);
  }

  function loadWifiSummaries(ids: number[]) {
    const uniqueIds = Array.from(new Set(ids));
    const missingIds = uniqueIds.filter((id) => (
      wifiSummaryById[id] === undefined && !wifiSummaryRequestsRef.current.has(id)
    ));
    if (missingIds.length === 0) return;

    for (const id of missingIds) wifiSummaryRequestsRef.current.add(id);

    setWifiSummaryById((current) => {
      const next = { ...current };
      for (const id of missingIds) {
        next[id] = { status: "loading" };
      }
      return next;
    });

    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const data = await fetchWifiDataSummary(id);
          setWifiSummaryById((current) => ({ ...current, [id]: { status: "ready", data } }));
        } catch (error) {
          const message = error instanceof Error ? error.message : "WiFi 数据加载失败";
          setWifiSummaryById((current) => ({ ...current, [id]: { status: "error", message } }));
        } finally {
          wifiSummaryRequestsRef.current.delete(id);
        }
      }),
    );
  }

  function openQjglEditForm(record: QjglRecord) {
    setQjglForm({
      workOrderNo: cleanFormValue(record.workOrderNo),
      localNumber: cleanFormValue(record.localNumber),
      submitterName: cleanFormValue(record.submitterName),
      submitterPhone: cleanFormValue(record.submitterPhone),
      remoteNumber: cleanFormValue(record.remoteNumber),
      remoteAttribution: cleanFormValue(record.remoteAttribution),
      handlingEntity: cleanFormValue(record.handlingEntity),
      customerName: cleanFormValue(record.customerName),
      idNumber: cleanFormValue(record.idNumber),
      address: cleanFormValue(record.address),
      gender: cleanFormValue(record.gender),
      ethnicity: cleanFormValue(record.ethnicity),
      workOrderStatus: cleanFormValue(record.workOrderStatus) || "待处理",
      videoPathText: cleanFormValue(record.videoPath),
      imagePathsText: record.imagePaths.join("\n"),
      supplementaryInfo: cleanFormValue(record.supplementaryInfo),
      newCustomerIntent: cleanFormValue(record.newCustomerIntent),
      resourcePrimary: cleanFormValue(record.resourcePrimary),
      resourceSecondary: cleanFormValue(record.resourceSecondary),
      resourceTertiary: cleanFormValue(record.resourceTertiary),
      wifiDataId: record.wifiDataId === null ? "" : String(record.wifiDataId),
      wifiOperator: cleanFormValue(record.wifiOperator),
      longitude: cleanFormValue(record.longitude),
      latitude: cleanFormValue(record.latitude),
      gridId: cleanFormValue(record.gridId),
      microGridId: cleanFormValue(record.microGridId),
    });
    setQjglEditingId(record.id);
    setQjglFormMode("edit");
    setOpenActionId(null);
    setOpenApprovalId(null);
  }

  function updateCkxsFormField(field: keyof CkxsFormState, value: string) {
    setCkxsForm((current) => ({ ...current, [field]: value }));
  }

  function updateQjglFormField(field: keyof QjglFormState, value: string) {
    setQjglForm((current) => ({ ...current, [field]: value }));
  }

  function closeQjglForm() {
    if (!qjglFormBusy) {
      setQjglFormMode(null);
    }
  }

  function handleSearch() {
    setAppliedFilters({
      keyword: localKeyword.trim(),
      status,
      submitterPhone: submitterPhone.trim(),
    });
    setPageNum(1);
  }

  function handleReset() {
    setLocalKeyword("");
    setSubmitterPhone("");
    setStatus("");
    setSelectedCompany(currentUserCompany ?? "全部");
    setAppliedFilters(EMPTY_APPLIED_FILTERS);
    setPageNum(1);
    setOpenActionId(null);
    setOpenApprovalId(null);
    setSelectedRecordIds(new Set());
  }

  function handleSelectAllRecords(checked: boolean) {
    setSelectedRecordIds(
      checked ? new Set(activeRecords.map((record) => record.id)) : new Set(),
    );
  }

  function handleSelectRecord(recordId: number, checked: boolean) {
    setSelectedRecordIds((current) => {
      const next = new Set(current);
      if (checked) next.add(recordId);
      else next.delete(recordId);
      return next;
    });
  }

  function invalidateRecordCaches() {
    scopedRecordsCacheRef.current = null;
    clearDataReportSessionCache();
  }

  /**
   * 审核成功后可否就地更新（不重拉全量）。
   *
   * 不满足以下任一条时退回 loadRecords：
   * · 当前有「工单状态」筛选 —— 审核后的行可能不再匹配该筛选，列表与总数会错；
   * · 当前登录用户名未知 —— 无法回填审核人员，会出现空白。
   */
  const canPatchAuditLocally = !appliedFilters.status && Boolean(currentUserName);

  /**
   * 审核成功后就地更新单条记录，避免全量重拉。
   *
   * WHY (2026-11-22): 列表数据由前端按 200 条/页串行拉取全量（sc_ckxs 场景化约
   * 5000 行 → 25 次请求 + 数 MB JSON 加解密）。每次点「通过/拒绝」都走
   * invalidateRecordCaches + loadRecords，会把页面卡住数秒。
   * 审核only 改这一行的状态/退回原因/审核人，行数与筛选集合不变，因此可直接 patch。
   *
   * 例外：当前有「工单状态」筛选时，审核后的行可能不再匹配该筛选条件，
   * 必须重新加载才能保证列表与总数正确 —— 由调用方判断后走 loadRecords。
   */
  function patchAuditResult(
    kind: "ckxs" | "qjgl",
    recordId: number,
    patch: {
      workOrderStatus: string;
      returnReason: string;
      reviewerName: string;
      /** 仅弃降工单：审核后就地追加历史驳回记录 */
      returnReasonHistory?: QjglReturnReasonHistoryItem[];
    },
  ) {
    const applyPatch = <T extends { id: number }>(list: T[]): T[] => (
      list.map((item) => (item.id === recordId ? { ...item, ...patch } : item))
    );
    if (kind === "ckxs") {
      setCkxsRecords((current) => applyPatch(current));
    } else {
      setQjglRecords((current) => applyPatch(current));
    }
    // 统计条与全量集合同源，审核后同步，否则待处理/已弃降数量不刷新
    setSummaryRecords((current) => applyPatch(current));
    // 内存中的全量集合同步更新，否则翻页/切公司回来后仍是旧状态
    const cache = scopedRecordsCacheRef.current;
    if (cache) {
      scopedRecordsCacheRef.current = {
        key: cache.key,
        records: applyPatch(cache.records),
      };
    }
    // 分页视图缓存失效，但保留 scopedRecordsCacheRef（后续翻页无需重拉）
    clearDataReportSessionCache();
  }

  async function handleExport() {
    if (activeKind === "onsite") return;
    setExporting(true);
    try {
      let exportRecords: Array<CkxsRecord | QjglRecord>;
      let exportScopeLabel: string;

      if (canExportAll || isDistrictAdmin) {
        if (isDistrictAdmin && currentUserCompany === null) {
          throw new Error("无法识别当前区县管理员所属公司，已停止导出");
        }
        const filter = {
          keyword: effectiveKeyword,
          submitterPhone: appliedFilters.submitterPhone,
          workOrderStatus: appliedFilters.status,
          wifiScope: activeScope,
        };
        const allVisibleRecords: Array<CkxsRecord | QjglRecord> = activeKind === "ckxs"
          ? await fetchAllVisibleRecords((nextPageNum, nextPageSize) => (
            fetchCkxsRecords(nextPageNum, nextPageSize, filter)
          ))
          : await fetchAllVisibleRecords((nextPageNum, nextPageSize) => (
            fetchQjglRecords(nextPageNum, nextPageSize, filter)
          ));
        const scopedRecords = filterByWifiDataScope<CkxsRecord | QjglRecord>(allVisibleRecords, activeScope);
        exportRecords = isDistrictAdmin
          ? filterByMarketCompany(scopedRecords, currentUserCompany!, (record) => record.branchName)
          : scopedRecords;
        exportScopeLabel = isDistrictAdmin ? `${currentUserCompany}公司范围` : "全量";
      } else {
        const selected = activeRecords.filter((record) => selectedRecordIds.has(record.id));
        exportRecords = selected.length > 0 ? selected : activeRecords;
        exportScopeLabel = selected.length > 0 ? "当前页已选" : "当前页";
      }

      if (exportRecords.length === 0) {
        onNoticeChange(`${exportScopeLabel}暂无可导出的数据`);
        return;
      }
      const pageStart = (pageNum - 1) * pageSize;
      const rowNumbers = canExportAll || isDistrictAdmin
        ? exportRecords.map((_, index) => index + 1)
        : exportRecords.map((record) => (
          pageStart + activeRecords.findIndex((activeRecord) => activeRecord.id === record.id) + 1
        ));
      const options = {
        rowNumbers,
        showWifiColumns: activeScope === "scenario",
      };
      if (activeKind === "ckxs") exportCkxsRecords(exportRecords as CkxsRecord[], options);
      else exportQjglRecords(exportRecords as QjglRecord[], options);
      onNoticeChange(`已导出${exportScopeLabel} ${exportRecords.length} 条${scopeLabel}${activeLabel}数据`);
    } catch (error) {
      const message = error instanceof Error ? error.message : `导出${activeLabel}数据失败`;
      onNoticeChange(message);
      setErrorMessage(message);
    } finally {
      setExporting(false);
    }
  }

  function toggleActionMenu(recordId: number) {
    setOpenActionId((current) => {
      const next = current === recordId ? null : recordId;
      if (next !== recordId) setOpenApprovalId(null);
      return next;
    });
  }

  function toggleApprovalMenu(recordId: number) {
    setOpenApprovalId((current) => current === recordId ? null : recordId);
  }

  function openFilePreview(
    paths: string | string[],
    type: FilePreview["type"],
    title: string,
    details?: FilePreviewDetail[],
  ) {
    const pathList = (Array.isArray(paths) ? paths : [paths]).filter(hasFile);
    if (pathList.length === 0) return;
    const urls = pathList.map(buildPreviewUrl);
    // 过滤掉空值，避免右栏出现一堆「-」
    const visibleDetails = (details ?? []).filter(
      (item) => item.value && item.value.trim() !== "" && item.value.trim() !== "-",
    );
    setFilePreview({
      title,
      type,
      urls,
      fileName: pathList.length > 1 ? `${pathList.length} 个文件` : getFileName(pathList[0]),
      details: visibleDetails.length > 0 ? visibleDetails : undefined,
    });
  }

  /** 打开「拒绝工单」弹窗：同一工单续写草稿，换工单则清空 */
  function openRejectDialog(target: RejectTarget) {
    const key = `${target.kind}:${target.record.id}`;
    setRejectReason(
      rejectDraftRef.current?.key === key ? rejectDraftRef.current.reason : "",
    );
    rejectDraftRef.current = null;
    setRejectTarget(target);
    setRejectTab("form");
    setOpenActionId(null);
    setOpenApprovalId(null);
  }

  async function handleCkxsApproval(record: CkxsRecord, nextStatus: string) {
    if (nextStatus === "已拒绝") {
      openRejectDialog({ kind: "ckxs", record });
      return;
    }

    setMutatingId(record.id);
    try {
      await updateCkxsStatus(record.id, nextStatus);
      setOpenActionId(null);
      setOpenApprovalId(null);
      onNoticeChange(`触客蓄水工单 ${record.workOrderNo} 已更新为${nextStatus}`);
      if (canPatchAuditLocally) {
        // 就地更新（通过时后端会清空退回原因），避免全量重拉造成卡顿
        patchAuditResult("ckxs", record.id, {
          workOrderStatus: nextStatus,
          returnReason: "",
          reviewerName: currentUserName ?? "",
        });
      } else {
        invalidateRecordCaches();
        await loadRecords();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "更新触客蓄水工单状态失败";
      onNoticeChange(message);
      setErrorMessage(message);
    } finally {
      setMutatingId(null);
    }
  }

  async function handleQjglApproval(record: QjglRecord, nextStatus: string) {
    if (nextStatus === "已拒绝") {
      openRejectDialog({ kind: "qjgl", record });
      return;
    }

    setMutatingId(record.id);
    try {
      await updateQjglStatus(record.id, nextStatus);
      setOpenActionId(null);
      setOpenApprovalId(null);
      onNoticeChange(`弃降工单 ${record.workOrderNo} 已更新为${nextStatus}`);
      if (canPatchAuditLocally) {
        patchAuditResult("qjgl", record.id, {
          workOrderStatus: nextStatus,
          returnReason: "",
          reviewerName: currentUserName ?? "",
        });
      } else {
        invalidateRecordCaches();
        await loadRecords();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "更新弃降工单状态失败";
      onNoticeChange(message);
      setErrorMessage(message);
    } finally {
      setMutatingId(null);
    }
  }

  async function handleRejectConfirm() {
    if (!rejectTarget) return;

    const reason = rejectReason.trim();
    if (!reason) {
      onNoticeChange("请填写拒绝原因");
      return;
    }

    const { kind, record } = rejectTarget;
    const label = kind === "ckxs" ? "触客蓄水" : "弃降";
    setMutatingId(record.id);
    try {
      if (kind === "ckxs") {
        await updateCkxsStatus(record.id, "已拒绝", reason);
      } else {
        await updateQjglStatus(record.id, "已拒绝", reason);
      }
      setOpenActionId(null);
      setOpenApprovalId(null);
      setRejectTarget(null);
      setRejectReason("");
      rejectDraftRef.current = null;
      onNoticeChange(`${label}工单 ${record.workOrderNo} 已更新为已拒绝`);
      if (canPatchAuditLocally) {
        patchAuditResult(kind, record.id, {
          workOrderStatus: "已拒绝",
          returnReason: reason,
          reviewerName: currentUserName ?? "",
          // 弃降工单：把本次驳回追加到本地历史，弹窗再次打开即可看到
          ...(kind === "qjgl"
            ? {
                returnReasonHistory: [
                  ...(record as QjglRecord).returnReasonHistory,
                  {
                    reason,
                    reviewer: currentUserName || "-",
                    source: "admin",
                    status: "已拒绝",
                    time: formatNowText(),
                  },
                ],
              }
            : {}),
        });
      } else {
        invalidateRecordCaches();
        await loadRecords();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : `更新${label}工单状态失败`;
      onNoticeChange(message);
      setErrorMessage(message);
    } finally {
      setMutatingId(null);
    }
  }

  /**
   * 关闭「拒绝工单」弹窗。
   *
   * WHY: 只把已填内容存进草稿，不立即清空。误点关闭后重新打开同一条工单
   *      可以继续填写，不再出现「一点空白处意见就清零」的问题。
   */
  function handleRejectCancel() {
    if (rejectTarget) {
      rejectDraftRef.current = {
        key: `${rejectTarget.kind}:${rejectTarget.record.id}`,
        reason: rejectReason,
      };
    }
    setRejectTarget(null);
  }

  function requestDelete(target: PendingDelete) {
    setOpenActionId(null);
    setOpenApprovalId(null);
    setDeleteError(null);
    setPendingDelete(target);
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const deleted = pendingDelete.kind === "ckxs"
        ? await handleCkxsDelete(pendingDelete.record)
        : await handleQjglDelete(pendingDelete.record);
      if (deleted) setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  /** @returns 是否删除成功（失败时弹窗保持打开并显示错误） */
  async function handleCkxsDelete(record: CkxsRecord): Promise<boolean> {
    setMutatingId(record.id);
    try {
      await deleteCkxsRecord(record.id);
      let resetWarning: string | null = null;
      let resetCount = 0;
      try {
        resetCount = await resetDeletedScenarioWifiPoints(activeScope, [record.wifiDataId]);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "未知错误";
        resetWarning = `工单已删除，但关联点位恢复默认状态失败：${detail}`;
      }
      invalidateRecordCaches();
      setOpenActionId(null);
      setOpenApprovalId(null);
      onNoticeChange(resetWarning ?? (
        resetCount > 0
          ? `触客蓄水工单 ${record.workOrderNo} 已删除，${resetCount} 个关联点位已恢复默认状态`
          : `触客蓄水工单 ${record.workOrderNo} 已删除`
      ));
      setErrorMessage(resetWarning);
      await loadRecords();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "删除触客蓄水工单失败";
      onNoticeChange(message);
      setErrorMessage(message);
      setDeleteError(message);
      return false;
    } finally {
      setMutatingId(null);
    }
  }

  /** @returns 是否删除成功（失败时弹窗保持打开并显示错误） */
  async function handleQjglDelete(record: QjglRecord): Promise<boolean> {
    setMutatingId(record.id);
    try {
      await deleteQjglRecord(record.id);
      let resetWarning: string | null = null;
      let resetCount = 0;
      try {
        resetCount = await resetDeletedScenarioWifiPoints(activeScope, [record.wifiDataId]);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "未知错误";
        resetWarning = `工单已删除，但关联点位恢复默认状态失败：${detail}`;
      }
      invalidateRecordCaches();
      setOpenActionId(null);
      setOpenApprovalId(null);
      onNoticeChange(resetWarning ?? (
        resetCount > 0
          ? `弃降工单 ${record.workOrderNo} 已删除，${resetCount} 个关联点位已恢复默认状态`
          : `弃降工单 ${record.workOrderNo} 已删除`
      ));
      setErrorMessage(resetWarning);
      await loadRecords();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "删除弃降工单失败";
      onNoticeChange(message);
      setErrorMessage(message);
      setDeleteError(message);
      return false;
    } finally {
      setMutatingId(null);
    }
  }

  async function handleCkxsSubmit() {
    const payload = buildCkxsPayload(ckxsForm);
    setCkxsFormBusy(true);
    try {
      if (ckxsFormMode === "edit" && ckxsEditingId !== null) {
        await updateCkxsRecord(ckxsEditingId, payload);
        onNoticeChange("触客蓄水工单已更新");
      } else {
        await createCkxsRecord(payload);
        onNoticeChange("触客蓄水工单已新增");
      }
      invalidateRecordCaches();
      setCkxsFormMode(null);
      setCkxsEditingId(null);
      await loadRecords();
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存触客蓄水工单失败";
      onNoticeChange(message);
      setErrorMessage(message);
    } finally {
      setCkxsFormBusy(false);
    }
  }

  async function handleQjglSubmit() {
    const payload = buildQjglPayload(qjglForm);
    setQjglFormBusy(true);
    try {
      if (qjglFormMode === "edit" && qjglEditingId !== null) {
        await updateQjglRecord(qjglEditingId, payload);
        onNoticeChange("弃降工单已更新");
      } else {
        await createQjglRecord(payload);
        onNoticeChange("弃降工单已新增");
      }
      invalidateRecordCaches();
      setQjglFormMode(null);
      setQjglEditingId(null);
      await loadRecords();
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存弃降工单失败";
      onNoticeChange(message);
      setErrorMessage(message);
    } finally {
      setQjglFormBusy(false);
    }
  }

  if (activeKind === "onsite") {
    return (
      <section className="data-report-page">
        <OnsiteCompletionPanel
          currentUserDepartment={currentUserDepartment}
          currentUserIdentity={currentUserIdentity}
          dataScopeReady={dataScopeReady}
          keyword={keyword}
          onNoticeChange={onNoticeChange}
          onResetReady={onResetReady}
          scope={activeScope}
        />
      </section>
    );
  }

  return (
    <section className="data-report-page">
      <div className="data-admin-surface">
        <div className="data-admin-filter form-data-filter">
          <label className="form-data-field">
            <span className="form-data-label">所属部门</span>
            <select
              className="form-data-control"
              disabled={isDistrictAdmin}
              value={effectiveSelectedCompany ?? ""}
              onChange={(event) => {
                setSelectedCompany(event.target.value as MarketCompanyFilter);
                setPageNum(1);
              }}
            >
              {(isDistrictAdmin
                ? currentUserCompany ? [currentUserCompany] : []
                : MARKET_COMPANY_FILTERS
              ).map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">工单状态</span>
            <select className="form-data-control" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">全部状态</option>
              {WORK_ORDER_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">提交人手机号</span>
            <input
              className="form-data-control"
              value={submitterPhone}
              onChange={(event) => setSubmitterPhone(event.target.value)}
              placeholder="提交人手机号"
            />
          </label>
          <label className="form-data-field">
            <span className="form-data-label">关键词</span>
            <input
              className="form-data-control"
              value={localKeyword}
              onChange={(event) => setLocalKeyword(event.target.value)}
              placeholder={
                activeKind === "ckxs"
                  ? "工单号、姓名、地址"
                  : activeKind === "abandon"
                    ? "工单号、客户、地址"
                    : "客户姓名、联系电话"
              }
            />
          </label>
          <button className="form-data-button form-data-button--outline" onClick={handleSearch} type="button">
            查询
          </button>
          <button className="form-data-button form-data-button--neutral" onClick={handleReset} type="button">
            重置
          </button>
        </div>

        <div className="data-admin-table-card">
          <div className="data-admin-toolbar">
            <div className="form-data-actions">
              <button
                className="form-data-button form-data-button--primary"
                onClick={activeKind === "ckxs" ? openCkxsCreateForm : openQjglCreateForm}
                type="button"
              >
                <Icon name="plus" size={14} />
                新建
              </button>
              <button
                className="form-data-button form-data-button--neutral"
                disabled={exporting || loading}
                onClick={() => void handleExport()}
                type="button"
              >
                <Icon name="download" size={14} />
                {exporting ? "导出中..." : "导出"}
              </button>
              {/* 数据报表暂未提供导入/模板下载入口：置为禁用，避免看起来可点 */}
              <button
                className="form-data-button form-data-button--neutral"
                disabled
                title="数据报表暂不支持导入"
                type="button"
              >
                <Icon name="upload" size={14} />
                导入
              </button>
              <button
                className="form-data-button form-data-button--neutral"
                disabled
                title="数据报表暂不提供导入模板"
                type="button"
              >
                <Icon name="template" size={14} />
                下载模板
              </button>
            </div>
            <div className="data-admin-summary" aria-label={`${activeLabel}统计`}>
              <span>总计 {summary.totalText}</span>
              <span>待处理 {summary.pending}</span>
              <span>待审批 {summary.audit}</span>
              <span>{activeKind === "ckxs" ? "已蓄水" : "已弃降"} {summary.passed}</span>
              <span>已拒绝 {summary.rejected}</span>
              <span>已选 {selectedRecordIds.size}</span>
            </div>
          </div>

          <div className="data-admin-table-wrap">
            {activeKind === "ckxs" ? (
              <CkxsTable
                records={ckxsRecords}
                pageNum={pageNum}
                pageSize={pageSize}
                openActionId={openActionId}
                openApprovalId={openApprovalId}
                mutatingId={mutatingId}
                onDelete={(record) => requestDelete({ kind: "ckxs", record })}
                onEdit={openCkxsEditForm}
                onOpenFilePreview={openFilePreview}
                onApprove={handleCkxsApproval}
                onShowRejectHistory={() => {
                  // 蓄水暂无历史驳回数据，按钮在菜单里已置灰
                  onNoticeChange("触客蓄水工单暂无历史驳回记录");
                }}
                onToggleAction={toggleActionMenu}
                onToggleApproval={toggleApprovalMenu}
                selectedIds={selectedRecordIds}
                onSelectAll={handleSelectAllRecords}
                onSelectOne={handleSelectRecord}
                onRequestWifiSummary={(id) => loadWifiSummaries([id])}
                showWifiColumns={activeScope === "scenario"}
                wifiSummaryById={wifiSummaryById}
              />
            ) : activeKind === "abandon" ? (
              <QjglTable
                records={qjglRecords}
                pageNum={pageNum}
                pageSize={pageSize}
                openActionId={openActionId}
                openApprovalId={openApprovalId}
                mutatingId={mutatingId}
                onDelete={(record) => requestDelete({ kind: "qjgl", record })}
                onEdit={openQjglEditForm}
                onOpenFilePreview={openFilePreview}
                onApprove={handleQjglApproval}
                onShowRejectHistory={(record) =>
                  setHistoryTarget({
                    items: record.returnReasonHistory,
                    workOrderNo: record.workOrderNo,
                  })
                }
                onToggleAction={toggleActionMenu}
                onToggleApproval={toggleApprovalMenu}
                selectedIds={selectedRecordIds}
                onSelectAll={handleSelectAllRecords}
                onSelectOne={handleSelectRecord}
                onRequestWifiSummary={(id) => loadWifiSummaries([id])}
                showWifiColumns={activeScope === "scenario"}
                wifiSummaryById={wifiSummaryById}
              />
            ) : null}

            {!dataScopeReady && <div className="data-admin-state">正在确认当前账号的数据范围...</div>}
            {dataScopeReady && loading && <div className="data-admin-state">正在加载{activeLabel}数据...</div>}
            {dataScopeReady && !loading && errorMessage && <div className="data-admin-state is-error">{errorMessage}</div>}
            {dataScopeReady && !loading && !errorMessage && activeRecords.length === 0 && <div className="data-admin-state">暂无{activeLabel}数据</div>}
          </div>

          <DataAdminPagination
            currentPage={pageNum}
            disabled={loading}
            onPageChange={setPageNum}
            onPageSizeChange={(nextPageSize) => {
              setPageSize(nextPageSize);
              setPageNum(1);
            }}
            pageCount={pageCount}
            pageSize={pageSize}
            total={total}
          />
        </div>
      </div>

      <DeleteConfirmModal
        busy={deleteBusy}
        error={deleteError}
        itemName={
          pendingDelete === null
            ? ""
            : pendingDelete.kind === "ckxs"
              ? `触客蓄水工单 ${pendingDelete.record.workOrderNo}`
              : `弃降工单 ${pendingDelete.record.workOrderNo}`
        }
        onCancel={() => {
          if (deleteBusy) return;
          setPendingDelete(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDelete}
        open={pendingDelete !== null}
      />

      <Modal
        className="edit-form-modal data-admin-reject-modal"
        closeOnOverlayClick={false}
        open={rejectTarget !== null}
        title="拒绝工单"
        titleIcon={<Icon aria-hidden name="warningTriangle" size={17} />}
        onClose={handleRejectCancel}
      >
        {rejectTarget && (() => {
          // 历史驳回记录仅弃降工单提供（本次改造范围）
          const rejectHistory: QjglReturnReasonHistoryItem[] =
            rejectTarget.kind === "qjgl"
              ? rejectTarget.record.returnReasonHistory ?? []
              : [];
          const showHistoryTab = rejectTarget.kind === "qjgl";
          return (
            <ModalForm onSubmit={handleRejectConfirm}>
              {showHistoryTab && (
                <div className="data-admin-reject-tabs">
                  <SegmentedControl
                    onChange={setRejectTab}
                    options={[
                      { label: "本次驳回", value: "form" },
                      {
                        label:
                          rejectHistory.length > 0
                            ? `历史驳回情况 (${rejectHistory.length})`
                            : "历史驳回情况",
                        value: "history",
                      },
                    ]}
                    value={rejectTab}
                  />
                </div>
              )}

              {rejectTab === "history" ? (
                <ModalFormSection title="历史驳回情况">
                  {rejectHistory.length === 0 ? (
                    <p className="data-admin-reject-history__empty">
                      暂无历史驳回记录
                    </p>
                  ) : (
                    <ol className="data-admin-reject-history">
                      {rejectHistory.map((item, index) => (
                        <li
                          className="data-admin-reject-history__item"
                          key={`${item.time}-${index}`}
                        >
                          <div className="data-admin-reject-history__meta">
                            <span className="data-admin-reject-history__round">
                              {describeRejectHistoryLabel(item, index)}
                            </span>
                            <span className="data-admin-reject-history__time">
                              {item.time}
                            </span>
                            <span className="data-admin-reject-history__reviewer">
                              {item.reviewer}
                            </span>
                          </div>
                          <p className="data-admin-reject-history__reason">
                            {item.reason}
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}
                </ModalFormSection>
              ) : (
                <ModalFormSection title="审批信息">
                  <ModalFormField
                    disabled
                    label="工单号"
                    onChange={() => undefined}
                    value={rejectTarget.record.workOrderNo}
                  />
                  <ModalFormField
                    disabled={mutatingId === rejectTarget.record.id}
                    label="拒绝原因"
                    onChange={setRejectReason}
                    placeholder="请输入拒绝原因"
                    required
                    textarea
                    value={rejectReason}
                    wide
                  />
                </ModalFormSection>
              )}

              <ModalFormFooter>
                <button
                  className="form-data-button form-data-button--neutral"
                  disabled={mutatingId === rejectTarget.record.id}
                  onClick={handleRejectCancel}
                  type="button"
                >
                  取消
                </button>
                <button
                  className="form-data-button form-data-button--primary"
                  disabled={
                    mutatingId === rejectTarget.record.id ||
                    rejectTab === "history"
                  }
                  type="submit"
                >
                  {mutatingId === rejectTarget.record.id
                    ? "处理中..."
                    : "确认拒绝"}
                </button>
              </ModalFormFooter>
            </ModalForm>
          );
        })()}
      </Modal>

      <Modal
        className="edit-form-modal data-admin-reject-modal"
        closeOnOverlayClick={false}
        open={historyTarget !== null}
        title="历史驳回情况"
        titleIcon={<Icon aria-hidden name="warningTriangle" size={17} />}
        onClose={() => setHistoryTarget(null)}
      >
        {historyTarget ? (
          <>
            <div className="data-admin-reject-history-view">
              <span className="data-admin-reject-history-view__label">
                工单号
              </span>
              <span className="data-admin-reject-history-view__value">
                {historyTarget.workOrderNo}
              </span>
            </div>
            <div className="data-admin-reject-history-view__body">
              {historyTarget.items.length === 0 ? (
                <p className="data-admin-reject-history__empty">
                  暂无历史驳回记录
                </p>
              ) : (
                <ol className="data-admin-reject-history">
                  {historyTarget.items.map((item, index) => (
                    <li
                      className="data-admin-reject-history__item"
                      key={`${item.time}-${index}`}
                    >
                      <div className="data-admin-reject-history__meta">
                        <span className="data-admin-reject-history__round">
                          {describeRejectHistoryLabel(item, index)}
                        </span>
                        <span className="data-admin-reject-history__time">
                          {item.time}
                        </span>
                        <span className="data-admin-reject-history__reviewer">
                          {item.reviewer}
                        </span>
                      </div>
                      <p className="data-admin-reject-history__reason">
                        {item.reason}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <ModalFormFooter>
              <button
                className="form-data-button form-data-button--primary"
                onClick={() => setHistoryTarget(null)}
                type="button"
              >
                关闭
              </button>
            </ModalFormFooter>
          </>
        ) : null}
      </Modal>

      <Modal
        className={classNames(
          "edit-form-modal",
          "data-admin-preview-modal",
          // 有客户信息右栏时加宽弹窗（不用 :has()，兼容旧版 Chromium）
          filePreview?.details && "has-side",
        )}
        open={filePreview !== null}
        title={filePreview?.title ?? ""}
        titleIcon={
          filePreview?.type === "image" ? (
            <Icon aria-hidden name="image" size={18} />
          ) : filePreview?.type === "video" ? (
            <Icon aria-hidden name="video" size={18} />
          ) : undefined
        }
        onClose={() => setFilePreview(null)}
      >
        {filePreview && (
          <div
            className={classNames(
              "data-admin-preview",
              filePreview.details ? "has-side" : null,
            )}
            ref={previewContainerRef}
          >
            <div className="data-admin-preview__media">
              {filePreview.type === "video" ? (
                <VideoPreviewPlayer
                  name={filePreview.fileName}
                  src={filePreview.urls[0]}
                  // 全屏时连同右侧「客户信息」一起放大，方便边看边核对
                  getFullscreenTarget={() => previewContainerRef.current}
                />
              ) : filePreview.type === "image" ? (
                <PhotoPreviewGallery key={filePreview.urls.join("|")} urls={filePreview.urls} />
              ) : isImageFile(filePreview.fileName) ? (
                <>
                  <div className="data-admin-preview__name" title={filePreview.fileName}>{filePreview.fileName}</div>
                  <img className="data-admin-preview__image" src={filePreview.urls[0]} alt={filePreview.fileName} />
                </>
              ) : (
                <>
                  <div className="data-admin-preview__name" title={filePreview.fileName}>{filePreview.fileName}</div>
                  <iframe className="data-admin-preview__frame" src={filePreview.urls[0]} title={filePreview.fileName} />
                </>
              )}
            </div>

            {/*
              右侧客户信息：审核现场视频时逐项对照用（姓名 / 身份证号 / 住址…）。
              没有 details 时不渲染，弹窗保持原来的宽度和布局。
            */}
            {filePreview.details ? (
              <aside className="data-admin-preview__side" aria-label="客户信息">
                <h3 className="data-admin-preview__side-title">客户信息</h3>
                <dl className="data-admin-preview__details">
                  {filePreview.details.map((item) => (
                    <div
                      className={classNames(
                        "data-admin-preview__detail",
                        item.multiline && "is-multiline",
                      )}
                      key={item.label}
                    >
                      <dt>{item.label}</dt>
                      <dd title={item.value}>{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </aside>
            ) : null}
          </div>
        )}
      </Modal>

      <Modal
        className="edit-form-modal"
        headerExtra={<StatusTag status={ckxsForm.workOrderStatus} />}
        open={ckxsFormMode !== null}
        subtitle="触客蓄水工单信息维护"
        title={ckxsFormMode === "create" ? "新建触客蓄水工单" : "编辑触客蓄水工单"}
        onClose={() => {
          setCkxsFormMode(null);
          setCkxsEditingId(null);
        }}
      >
        <CkxsForm
          busy={ckxsFormBusy}
          form={ckxsForm}
          mode={ckxsFormMode ?? "edit"}
          onChange={updateCkxsFormField}
          onCancel={() => {
            setCkxsFormMode(null);
            setCkxsEditingId(null);
          }}
          onSubmit={handleCkxsSubmit}
          wifiSummary={editingWifiDataId === null ? undefined : wifiSummaryById[editingWifiDataId]}
        />
      </Modal>

      <Modal
        className="edit-form-modal qjgl-form-modal"
        headerExtra={qjglFormMode === "edit" ? (
          <div className="qjgl-form-modal__meta">
            <span className="qjgl-form-modal__meta-item">
              <span>工单号</span>
              <strong title={qjglForm.workOrderNo}>{qjglForm.workOrderNo || "--"}</strong>
            </span>
            <span className="qjgl-form-modal__meta-item">
              <span>工单状态</span>
              <strong>{qjglForm.workOrderStatus || "--"}</strong>
            </span>
          </div>
        ) : undefined}
        open={qjglFormMode !== null}
        title={qjglFormMode === "edit" ? "编辑弃降工单" : "新建弃降工单"}
        titleIcon={qjglFormMode === "edit" ? <Icon aria-hidden name="pen" size={16} /> : undefined}
        onClose={closeQjglForm}
      >
        <QjglForm
          busy={qjglFormBusy}
          form={qjglForm}
          mode={qjglFormMode ?? "edit"}
          onCancel={closeQjglForm}
          onChange={updateQjglFormField}
          onSubmit={handleQjglSubmit}
        />
      </Modal>
    </section>
  );
}

function buildSummary(records: Array<CkxsRecord | QjglRecord>, total: number) {
  return {
    totalText: String(total),
    pending: records.filter((record) => record.workOrderStatus === "待处理").length,
    audit: records.filter((record) => record.workOrderStatus === "待管理员审批").length,
    passed: records.filter((record) => (
      record.workOrderStatus === "已通过"
      || record.workOrderStatus === "已蓄水"
      || record.workOrderStatus === "已弃降"
    )).length,
    // 拒绝结论包含「已拒绝」与 OCR 自动审核产生的「重复拒绝」，统计口径与
    // AUDITED_WORK_ORDER_STATUSES 一致，避免这两类行不计入任何分类。
    rejected: records.filter((record) => (
      record.workOrderStatus === "已拒绝"
      || record.workOrderStatus === "重复拒绝"
    )).length,
  };
}
