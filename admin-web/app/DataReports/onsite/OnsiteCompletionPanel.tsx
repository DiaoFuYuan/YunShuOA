import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../common/Icon";
import { DataAdminPagination } from "../../../common/DataAdminPagination";
import { DeleteConfirmModal } from "../../../common/DeleteConfirmModal";
import { Modal } from "../../../common/Modal";
import {
  MARKET_COMPANY_FILTERS,
  getDataReportCompanyScope,
  type MarketCompanyFilter,
} from "../../Api/shared/MarketCompanyFilter";
import {
  createXcbjRecord,
  deleteXcbjRecords,
  fetchXcbjRecords,
  updateXcbjRecord,
  type XcbjListResult,
  type XcbjPayload,
  type XcbjRecord,
} from "../../Api/XcbjApi";
import {
  clearDataReportSessionCache,
  readDataReportSessionCache,
  writeDataReportSessionCache,
} from "../sessionCache";
import { OnsiteForm } from "./OnsiteForm";
import { OnsiteTable } from "./OnsiteTable";
import { EMPTY_ONSITE_FORM, type OnsiteFormState } from "./types";
import { exportXcbjRecords } from "../export";
import {
  fetchAllVisibleRecords,
  filterByMarketCompany,
  filterByWifiDataScope,
  type WifiDataScope,
} from "../classification";
import { resetDeletedScenarioWifiPoints } from "../wifiPointStatus";

/** 删除确认弹窗待删除目标 */
type PendingDeleteTarget = {
  ids: number[];
  itemName: string;
};

type OnsiteCompletionPanelProps = {
  currentUserDepartment?: string | null;
  currentUserIdentity?: string | null;
  dataScopeReady?: boolean;
  keyword: string;
  onNoticeChange: (notice: string) => void;
  onResetReady: (reset: () => void) => void;
  scope: WifiDataScope;
};

export function OnsiteCompletionPanel({
  currentUserDepartment,
  currentUserIdentity,
  dataScopeReady = false,
  keyword,
  onNoticeChange,
  onResetReady,
  scope,
}: OnsiteCompletionPanelProps) {
  const [records, setRecords] = useState<XcbjRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [keywordInput, setKeywordInput] = useState("");
  const [appliedKeyword, setAppliedKeyword] = useState(keyword.trim());
  const [selectedCompany, setSelectedCompany] = useState<MarketCompanyFilter>("全部");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<OnsiteFormState>(EMPTY_ONSITE_FORM);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const loadRequestIdRef = useRef(0);
  const scopedRecordsCacheRef = useRef<{ key: string; records: XcbjRecord[] } | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const selectedCount = selectedIds.size;
  const scopeLabel = scope === "scenario" ? "场景化" : "非场景化";
  const normalizedIdentity = currentUserIdentity?.trim().toLowerCase() ?? "";
  const canExportAll = normalizedIdentity === "admin"
    || normalizedIdentity === "super_admin"
    || normalizedIdentity === "system_admin";
  const { isDistrictAdmin, company: currentUserCompany } = getDataReportCompanyScope(
    normalizedIdentity,
    currentUserDepartment,
  );
  const effectiveSelectedCompany = isDistrictAdmin
    ? currentUserCompany
    : selectedCompany;

  const fetchScopedRecords = useCallback(async (): Promise<XcbjRecord[]> => {
    if (isDistrictAdmin && currentUserCompany === null) {
      throw new Error("无法识别当前区县管理员所属公司，已停止加载数据");
    }
    const cacheKey = JSON.stringify([scope, appliedKeyword, effectiveSelectedCompany]);
    if (scopedRecordsCacheRef.current?.key === cacheKey) {
      return scopedRecordsCacheRef.current.records;
    }
    const visibleRecords = await fetchAllVisibleRecords((nextPageNum, nextPageSize) => (
      fetchXcbjRecords(nextPageNum, nextPageSize, appliedKeyword)
    ));
    const scopedRecords = filterByMarketCompany(
      filterByWifiDataScope(visibleRecords, scope),
      effectiveSelectedCompany!,
      (record) => record.wifiDistrict,
    );
    scopedRecordsCacheRef.current = { key: cacheKey, records: scopedRecords };
    return scopedRecords;
  }, [appliedKeyword, currentUserCompany, effectiveSelectedCompany, isDistrictAdmin, scope]);

  const loadRecords = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    const cacheParams = {
      tab: "scenarioOnsite" as const,
      pageNum,
      pageSize,
      filters: { keyword: appliedKeyword, company: effectiveSelectedCompany },
    };
    const cachedResult = readDataReportSessionCache<XcbjListResult>(cacheParams);
    if (cachedResult) {
      setLoading(false);
      setErrorMessage(null);
      setRecords(cachedResult.records);
      setTotal(cachedResult.total);
      setSelectedIds(new Set());
      onNoticeChange(
        `${scopeLabel}现场办结已加载 ${cachedResult.records.length} 条，本页 ${cachedResult.pageNum}/${Math.max(1, Math.ceil(cachedResult.total / cachedResult.pageSize))}`,
      );
      return;
    }

    setLoading(true);
    setErrorMessage(null);
    setRecords([]);
    setSelectedIds(new Set());
    try {
      const allScopedRecords = await fetchScopedRecords();
      const pageStart = (pageNum - 1) * pageSize;
      const result: XcbjListResult = {
        records: allScopedRecords.slice(pageStart, pageStart + pageSize),
        total: allScopedRecords.length,
        pageNum,
        pageSize,
      };
      if (requestId !== loadRequestIdRef.current) return;

      writeDataReportSessionCache(cacheParams, result);
      setRecords(result.records);
      setTotal(result.total);
      onNoticeChange(
        `${scopeLabel}现场办结已加载 ${result.records.length} 条，本页 ${result.pageNum}/${Math.max(1, Math.ceil(result.total / result.pageSize))}`,
      );
    } catch (error) {
      if (requestId !== loadRequestIdRef.current) return;

      const message = error instanceof Error ? error.message : "现场办结登记列表加载失败";
      setRecords([]);
      setTotal(0);
      setErrorMessage(message);
      onNoticeChange(message);
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [appliedKeyword, effectiveSelectedCompany, fetchScopedRecords, onNoticeChange, pageNum, pageSize, reloadKey, scopeLabel]);

  useEffect(() => {
    if (!dataScopeReady) return;
    void loadRecords();
    return () => {
      loadRequestIdRef.current += 1;
    };
  }, [dataScopeReady, loadRecords]);

  useEffect(() => {
    setKeywordInput("");
    setAppliedKeyword(keyword.trim());
    setPageNum(1);
  }, [keyword]);

  useEffect(() => {
    onResetReady(() => {
      // 顶部“刷新”必须绕过当前页面缓存并保留现有查询范围。
      clearDataReportSessionCache();
      scopedRecordsCacheRef.current = null;
      setSelectedIds(new Set());
      setErrorMessage(null);
      setReloadKey((current) => current + 1);
    });
  }, [onResetReady]);

  const busy = useMemo(
    () => !dataScopeReady || loading || formBusy || busyIds.size > 0,
    [busyIds.size, dataScopeReady, formBusy, loading],
  );

  function handleSearch() {
    setAppliedKeyword(keywordInput.trim() || keyword.trim());
    setPageNum(1);
  }

  function handleReset() {
    setKeywordInput("");
    setAppliedKeyword(keyword.trim());
    setSelectedCompany(currentUserCompany ?? "全部");
    setPageNum(1);
    setSelectedIds(new Set());
  }

  async function handleExport() {
    setExporting(true);
    try {
      let exportRecords: XcbjRecord[];
      let exportScopeLabel: string;

      if (canExportAll || isDistrictAdmin) {
        if (isDistrictAdmin && currentUserCompany === null) {
          throw new Error("无法识别当前区县管理员所属公司，已停止导出");
        }
        const allVisibleRecords = await fetchAllVisibleRecords((nextPageNum, nextPageSize) => (
          fetchXcbjRecords(nextPageNum, nextPageSize, appliedKeyword)
        ));
        const scopedRecords = filterByWifiDataScope(allVisibleRecords, scope);
        exportRecords = isDistrictAdmin
          ? filterByMarketCompany(scopedRecords, currentUserCompany!, (record) => record.wifiDistrict)
          : scopedRecords;
        exportScopeLabel = isDistrictAdmin ? `${currentUserCompany}公司范围` : "全量";
      } else {
        const selected = records.filter((record) => selectedIds.has(record.id));
        exportRecords = selected.length > 0 ? selected : records;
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
          pageStart + records.findIndex((visibleRecord) => visibleRecord.id === record.id) + 1
        ));
      exportXcbjRecords(exportRecords, { rowNumbers });
      onNoticeChange(`已导出${exportScopeLabel} ${exportRecords.length} 条${scopeLabel}现场办结数据`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "导出现场办结数据失败";
      setErrorMessage(message);
      onNoticeChange(message);
    } finally {
      setExporting(false);
    }
  }

  function handleSelectAll(checked: boolean) {
    setSelectedIds(checked ? new Set(records.map((record) => record.id)) : new Set());
  }

  function handleSelectOne(recordId: number, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(recordId);
      else next.delete(recordId);
      return next;
    });
  }

  function invalidateRecordCaches() {
    scopedRecordsCacheRef.current = null;
    clearDataReportSessionCache("scenarioOnsite");
  }

  function openCreateForm() {
    setForm(EMPTY_ONSITE_FORM);
    setEditingId(null);
    setFormMode("create");
    setErrorMessage(null);
    setFormError(null);
  }

  function openEditForm(record: XcbjRecord) {
    setForm({
      customerName: cleanRecordValue(record.customerName),
      phoneNumber: cleanRecordValue(record.phoneNumber),
      wifiDataId: record.wifiDataId === null ? "" : String(record.wifiDataId),
      siteAddress: cleanRecordValue(record.siteAddress),
    });
    setEditingId(record.id);
    setFormMode("edit");
    setErrorMessage(null);
    setFormError(null);
  }

  function updateFormField(field: keyof OnsiteFormState, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit() {
    let payload: XcbjPayload;
    try {
      payload = buildOnsitePayload(form);
    } catch (error) {
      const message = error instanceof Error ? error.message : "表单数据不正确";
      setFormError(message);
      onNoticeChange(message);
      return;
    }

    setFormBusy(true);
    setErrorMessage(null);
    setFormError(null);
    try {
      if (formMode === "edit" && editingId !== null) {
        await updateXcbjRecord(editingId, payload);
        onNoticeChange(`现场办结登记 #${editingId} 已更新`);
        invalidateRecordCaches();
        setFormMode(null);
        setEditingId(null);
        await loadRecords();
      } else {
        await createXcbjRecord(payload);
        onNoticeChange("现场办结登记已新增");
        invalidateRecordCaches();
        setFormMode(null);
        if (pageNum === 1) await loadRecords();
        else setPageNum(1);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存现场办结登记失败";
      setFormError(message);
      onNoticeChange(message);
    } finally {
      setFormBusy(false);
    }
  }

  function requestDelete(ids: number[], itemName: string) {
    setDeleteError(null);
    setPendingDelete({ ids, itemName });
  }

  function handleDeleteOne(record: XcbjRecord) {
    requestDelete(
      [record.id],
      `客户“${record.customerName}”的现场办结登记`,
    );
  }

  function handleDeleteSelected() {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    requestDelete(ids, `选中的 ${ids.length} 条现场办结登记`);
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const deleted = await deleteRecords(pendingDelete.ids);
      if (deleted) setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  /** @returns 是否删除成功（失败时弹窗保持打开并显示错误） */
  async function deleteRecords(ids: number[]): Promise<boolean> {
    setBusyIds(new Set(ids));
    setErrorMessage(null);
    try {
      const deletingIdSet = new Set(ids);
      const deletingRecords = records.filter((record) => deletingIdSet.has(record.id));
      await deleteXcbjRecords(ids);
      let resetWarning: string | null = null;
      let resetCount = 0;
      try {
        resetCount = await resetDeletedScenarioWifiPoints(
          scope,
          deletingRecords.map((record) => record.wifiDataId),
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : "未知错误";
        resetWarning = `登记已删除，但关联点位恢复默认状态失败：${detail}`;
      }
      invalidateRecordCaches();
      onNoticeChange(resetWarning ?? (
        resetCount > 0
          ? `已删除 ${ids.length} 条现场办结登记，${resetCount} 个关联点位已恢复默认状态`
          : `已删除 ${ids.length} 条现场办结登记`
      ));
      setErrorMessage(resetWarning);
      setSelectedIds(new Set());
      if (ids.length >= records.length && pageNum > 1) {
        setPageNum((current) => Math.max(1, current - 1));
      } else {
        await loadRecords();
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "删除现场办结登记失败";
      setErrorMessage(message);
      setDeleteError(message);
      onNoticeChange(message);
      return false;
    } finally {
      setBusyIds(new Set());
    }
  }

  return (
    <>
      <div className="data-admin-surface">
        <div className="data-admin-filter form-data-filter onsite-admin-filter">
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
            <span className="form-data-label">关键词</span>
            <input
              className="form-data-control"
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handleSearch();
              }}
              placeholder="客户姓名、电话号码、点位地址"
            />
          </label>
          <button
            className="form-data-button form-data-button--outline"
            onClick={handleSearch}
            type="button"
          >
            查询
          </button>
          <button
            className="form-data-button form-data-button--neutral"
            onClick={handleReset}
            type="button"
          >
            重置
          </button>
        </div>

        <div className="data-admin-table-card">
          <div className="data-admin-toolbar">
            <div className="form-data-actions">
              <button
                className="form-data-button form-data-button--primary"
                disabled={busy}
                onClick={openCreateForm}
                type="button"
              >
                <Icon name="plus" size={14} />
                新增登记
              </button>
              <button
                className="form-data-button form-data-button--neutral"
                disabled={exporting || busy}
                onClick={() => void handleExport()}
                type="button"
              >
                <Icon name="download" size={14} />
                {exporting ? "导出中..." : "导出"}
              </button>
              <button
                className="form-data-button form-data-button--danger"
                disabled={selectedCount === 0 || busy}
                onClick={handleDeleteSelected}
                type="button"
              >
                批量删除{selectedCount > 0 ? `（${selectedCount}）` : ""}
              </button>
            </div>
            <div className="data-admin-summary" aria-label="现场办结统计">
              <span>总计 {total}</span>
              <span>本页 {records.length}</span>
              <span>已选 {selectedCount}</span>
            </div>
          </div>

          <div className="data-admin-table-wrap">
            <OnsiteTable
              busyIds={busyIds}
              pageNum={pageNum}
              pageSize={pageSize}
              records={records}
              selectedIds={selectedIds}
              onDelete={handleDeleteOne}
              onEdit={openEditForm}
              onSelectAll={handleSelectAll}
              onSelectOne={handleSelectOne}
            />
            {!dataScopeReady && <div className="data-admin-state">正在确认当前账号的数据范围...</div>}
            {dataScopeReady && loading && <div className="data-admin-state">正在加载现场办结数据...</div>}
            {dataScopeReady && !loading && errorMessage && (
              <div className="data-admin-state is-error">{errorMessage}</div>
            )}
            {dataScopeReady && !loading && !errorMessage && records.length === 0 && (
              <div className="data-admin-state">暂无现场办结数据</div>
            )}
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
        itemName={pendingDelete?.itemName ?? ""}
        onCancel={() => {
          if (deleteBusy) return;
          setPendingDelete(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDelete}
        open={pendingDelete !== null}
      />

      <Modal
        className="edit-form-modal onsite-edit-modal"
        open={formMode !== null}
        title={formMode === "edit" ? "编辑现场办结登记" : "新增现场办结登记"}
        onClose={() => {
          if (!formBusy) {
            setFormMode(null);
            setFormError(null);
          }
        }}
      >
        <OnsiteForm
          busy={formBusy}
          errorMessage={formError}
          form={form}
          onChange={updateFormField}
          onCancel={() => {
            setFormMode(null);
            setFormError(null);
          }}
          onSubmit={handleSubmit}
        />
      </Modal>
    </>
  );
}

function buildOnsitePayload(form: OnsiteFormState): XcbjPayload {
  const wifiDataIdText = form.wifiDataId.trim();
  let wifiDataId: number | null = null;
  if (wifiDataIdText) {
    if (!/^\d+$/.test(wifiDataIdText)) {
      throw new Error("关联 WiFi 数据 ID 必须是正整数");
    }
    wifiDataId = Number(wifiDataIdText);
    if (!Number.isSafeInteger(wifiDataId) || wifiDataId <= 0) {
      throw new Error("关联 WiFi 数据 ID 必须是有效的正整数");
    }
  }

  return {
    customer_name: form.customerName.trim(),
    phone_number: form.phoneNumber.trim(),
    wifi_data_id: wifiDataId,
    site_address: form.siteAddress.trim(),
  };
}

function cleanRecordValue(value: string): string {
  return value === "-" ? "" : value;
}
