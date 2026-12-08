import { FormEvent, useCallback, useEffect, useState } from "react";
import { DataAdminPagination } from "../../../common/DataAdminPagination";
import { DeleteConfirmModal } from "../../../common/DeleteConfirmModal";
import { Icon } from "../../../common/Icon";
import { Modal } from "../../../common/Modal";
import { ModalForm, ModalFormFooter, ModalFormSection } from "../../../common/ModalForm";
import {
  LJSJ_INFO_TYPES,
  LJSJ_STATUS_LABELS,
  createLjsjRecord,
  deleteLjsjRecord,
  fetchLjsjRecords,
  reviewLjsjRecord,
  updateLjsjRecord,
  type LjsjRecord,
} from "../../Api/LjsjApi";
import {
  ActionMenu,
  AttachmentButton,
  AttachmentViewerModal,
  Field,
  formatDateTime,
  isCollectionReviewed,
  statusBadge,
} from "../shared";

const DEFAULT_PAGE_SIZE = 15;

type Filters = {
  keyword: string;
  status: string;
  infoType: string;
  beginTime: string;
  endTime: string;
};

const EMPTY_FILTERS: Filters = {
  keyword: "",
  status: "",
  infoType: "",
  beginTime: "",
  endTime: "",
};

type FormState = {
  infoType: string;
  infoName: string;
  infoBrief: string;
  createdByName: string;
  createdByPhone: string;
};

const EMPTY_FORM: FormState = {
  infoType: LJSJ_INFO_TYPES[0],
  infoName: "",
  infoBrief: "",
  createdByName: "",
  createdByPhone: "",
};

const STATUS_OPTIONS = [
  { value: "", label: "全部状态" },
  { value: "submitted", label: "待审查" },
  { value: "reviewed", label: "已审查" },
];

const INFO_TYPE_OPTIONS = [
  { value: "", label: "全部类型" },
  ...LJSJ_INFO_TYPES.map((item) => ({ value: item, label: item })),
];

export function LjsjPage() {
  const [rows, setRows] = useState<LjsjRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [draftFilters, setDraftFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const [viewerRecord, setViewerRecord] = useState<LjsjRecord | null>(null);

  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [formId, setFormId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [reviewBusy, setReviewBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<LjsjRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    void (async () => {
      try {
        const result = await fetchLjsjRecords(pageNum, pageSize, {
          keyword: filters.keyword,
          status: filters.status,
          infoType: filters.infoType,
          beginTime: filters.beginTime,
          endTime: filters.endTime,
        });
        if (cancelled) return;
        setRows(result.records);
        setTotal(result.total);
      } catch (error) {
        if (cancelled) return;
        setRows([]);
        setTotal(0);
        setErrorMessage(error instanceof Error ? error.message : "蓝军收集列表加载失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pageNum, pageSize, filters, reloadKey]);

  // 页面数据变化（翻页/筛选/刷新）后，已选行不再对应本页记录，直接清空
  useEffect(() => {
    setSelectedIds(new Set());
  }, [pageNum, pageSize, filters, reloadKey]);

  const allSelected = rows.length > 0 && rows.every((row) => selectedIds.has(row.id));

  const toggleSelectAll = useCallback(
    (checked: boolean) => {
      setSelectedIds(checked ? new Set(rows.map((row) => row.id)) : new Set());
    },
    [rows],
  );

  const toggleSelectOne = useCallback((id: number, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3200);
  }, []);

  function submitFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters({
      keyword: draftFilters.keyword.trim(),
      status: draftFilters.status,
      infoType: draftFilters.infoType,
      beginTime: draftFilters.beginTime,
      endTime: draftFilters.endTime,
    });
    setPageNum(1);
  }

  function resetFilters() {
    setDraftFilters(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setPageNum(1);
  }
  function openCreateForm() {
    setFormMode("create");
    setFormId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  }

  async function openEditForm(record: LjsjRecord) {
    setFormMode("edit");
    setFormId(record.id);
    setFormError(null);
    setForm({
      infoType: record.infoType === "-" ? LJSJ_INFO_TYPES[0] : record.infoType,
      infoName: record.infoName === "-" ? "" : record.infoName,
      infoBrief: record.infoBrief,
      createdByName: "",
      createdByPhone: "",
    });
  }

  async function submitForm() {
    if (formBusy) return;
    if (!form.infoName.trim()) {
      setFormError("请填写信息名称");
      return;
    }
    if (!form.infoBrief.trim()) {
      setFormError("请填写信息简述");
      return;
    }
    setFormBusy(true);
    setFormError(null);
    try {
      if (formMode === "edit" && formId !== null) {
        const message = await updateLjsjRecord(formId, {
          info_type: form.infoType,
          info_name: form.infoName.trim(),
          info_brief: form.infoBrief.trim(),
        });
        showNotice(message);
      } else {
        const message = await createLjsjRecord({
          info_type: form.infoType,
          info_name: form.infoName.trim(),
          info_brief: form.infoBrief.trim(),
          created_by_name: form.createdByName.trim() || undefined,
          created_by_phone: form.createdByPhone.trim() || undefined,
        });
        showNotice(message);
      }
      setFormMode(null);
      setReloadKey((current) => current + 1);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "保存失败");
    } finally {
      setFormBusy(false);
    }
  }

  /** 审批：通过 = 标记已审查，拒绝 = 退回未审查（沿用记录已有备注） */
  async function reviewRecord(record: LjsjRecord, reviewed: boolean) {
    if (reviewBusy) return;
    // 已审查是终态：UI 已置灰，这里再做一层守卫，避免绕过菜单重复审批
    if (isCollectionReviewed(record.status)) {
      showNotice("该记录已审查通过，不可重复审批");
      return;
    }
    setReviewBusy(true);
    try {
      const remark = record.reviewRemark === "-" ? "" : record.reviewRemark;
      const message = await reviewLjsjRecord(record.id, remark, reviewed);
      showNotice(message);
      setReloadKey((current) => current + 1);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "审批失败");
    } finally {
      setReviewBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const message = await deleteLjsjRecord(deleteTarget.id);
      showNotice(message);
      setDeleteTarget(null);
      setReloadKey((current) => current + 1);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="data-report-page">
      {notice && (
        <div className="collection-toast" role="status">
          {notice}
        </div>
      )}
      <div className="data-admin-surface">
        <form className="form-data-filter" onSubmit={submitFilters}>
          <label className="form-data-field">
            <span className="form-data-label">关键词</span>
            <input
              className="form-data-control"
              onChange={(event) =>
                setDraftFilters((current) => ({ ...current, keyword: event.target.value }))
              }
              placeholder="信息名称 / 简述 / 工单编号 / 提交人"
              value={draftFilters.keyword}
            />
          </label>
          <label className="form-data-field">
            <span className="form-data-label">信息类型</span>
            <select
              className="form-data-control"
              onChange={(event) =>
                setDraftFilters((current) => ({ ...current, infoType: event.target.value }))
              }
              value={draftFilters.infoType}
            >
              {INFO_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">状态</span>
            <select
              className="form-data-control"
              onChange={(event) =>
                setDraftFilters((current) => ({ ...current, status: event.target.value }))
              }
              value={draftFilters.status}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">提交起始日</span>
            <input
              className="form-data-control"
              onChange={(event) =>
                setDraftFilters((current) => ({ ...current, beginTime: event.target.value }))
              }
              type="date"
              value={draftFilters.beginTime}
            />
          </label>
          <label className="form-data-field">
            <span className="form-data-label">提交截止日</span>
            <input
              className="form-data-control"
              onChange={(event) =>
                setDraftFilters((current) => ({ ...current, endTime: event.target.value }))
              }
              type="date"
              value={draftFilters.endTime}
            />
          </label>
          <button className="form-data-button form-data-button--outline" disabled={loading} type="submit">
            查询
          </button>
          <button
            className="form-data-button form-data-button--neutral"
            disabled={loading}
            onClick={resetFilters}
            type="button"
          >
            重置
          </button>
        </form>

        <div className="data-admin-table-card">
          <div className="data-admin-toolbar">
            <div className="form-data-actions">
              <button
                className="form-data-button form-data-button--outline"
                onClick={openCreateForm}
                type="button"
              >
                <Icon name="plus" size={14} />
                代建记录
              </button>
              <button
                className="form-data-button form-data-button--neutral"
                disabled={loading}
                onClick={() => setReloadKey((current) => current + 1)}
                type="button"
              >
                <Icon name="refresh" size={14} />
                刷新
              </button>
            </div>
            <span className="collection-page__hint">
              共 {total} 条蓝军收集记录
              {selectedIds.size > 0 ? `，已选 ${selectedIds.size} 条` : ""}
            </span>
          </div>

          <div className="data-admin-table-wrap">
            <table className="data-admin-table collection-table collection-table--flat">
              <thead>
                <tr>
                  <th className="data-admin-table__check">
                    <input
                      aria-label="选择本页全部蓝军收集记录"
                      checked={allSelected}
                      onChange={(event) => toggleSelectAll(event.target.checked)}
                      type="checkbox"
                    />
                  </th>
                  <th>工单编号</th>
                  <th>信息类型</th>
                  <th>信息名称</th>
                  <th>信息简述</th>
                  <th>提交人姓名</th>
                  <th>提交人联系方式</th>
                  <th>所属部门</th>
                  <th>提交时间</th>
                  <th>附件</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((record) => (
                  <tr key={record.id}>
                    <td className="data-admin-table__check">
                      <input
                        aria-label={`选择蓝军收集记录 ${record.receiptNo}`}
                        checked={selectedIds.has(record.id)}
                        onChange={(event) => toggleSelectOne(record.id, event.target.checked)}
                        type="checkbox"
                      />
                    </td>
                    <td>{record.receiptNo}</td>
                    <td>
                      <span className="collection-badge is-type">{record.infoType}</span>
                    </td>
                    <td>
                      <span className="collection-table__ellipsis" title={record.infoName}>
                        {record.infoName}
                      </span>
                    </td>
                    <td>
                      <span className="collection-table__ellipsis is-brief" title={record.infoBrief}>
                        {record.infoBrief}
                      </span>
                    </td>
                    <td>
                      <span className="collection-table__ellipsis" title={record.createdByName}>
                        {record.createdByName}
                      </span>
                    </td>
                    <td>
                      <span className="collection-table__ellipsis" title={record.createdByPhone}>
                        {record.createdByPhone}
                      </span>
                    </td>
                    <td>
                      <span className="collection-table__ellipsis is-branch" title={record.branchName}>
                        {record.branchName}
                      </span>
                    </td>
                    <td>{formatDateTime(record.submittedAt)}</td>
                    <td>
                      <AttachmentButton
                        count={record.attachmentCount}
                        items={record.attachments}
                        onOpen={() => setViewerRecord(record)}
                      />
                    </td>
                    <td>{statusBadge(record.status, LJSJ_STATUS_LABELS)}</td>
                    <td className="collection-table__actions data-admin-table__action-cell">
                      <ActionMenu
                        items={[
                          {
                            key: "edit",
                            label: "编辑",
                            onSelect: () => void openEditForm(record),
                          },
                          {
                            key: "review",
                            label: "审批",
                            // 已审查（reviewed）是终态：再审批会覆盖原审查人与备注
                            disabled: reviewBusy || isCollectionReviewed(record.status),
                            disabledReason: isCollectionReviewed(record.status)
                              ? "该记录已审查通过，不可重复审批"
                              : undefined,
                            children: [
                              {
                                key: "approve",
                                label: "通过",
                                success: true,
                                disabled: reviewBusy || isCollectionReviewed(record.status),
                                disabledReason: isCollectionReviewed(record.status)
                                  ? "该记录已审查通过，不可重复审批"
                                  : undefined,
                                onSelect: () => void reviewRecord(record, true),
                              },
                              {
                                key: "reject",
                                label: "拒绝",
                                danger: true,
                                disabled: reviewBusy || isCollectionReviewed(record.status),
                                disabledReason: isCollectionReviewed(record.status)
                                  ? "该记录已审查通过，不可重复审批"
                                  : undefined,
                                onSelect: () => void reviewRecord(record, false),
                              },
                            ],
                          },
                          {
                            key: "delete",
                            label: "删除",
                            danger: true,
                            onSelect: () => {
                              setDeleteTarget(record);
                              setDeleteError(null);
                            },
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading && <div className="data-admin-state">正在加载蓝军收集数据...</div>}
            {!loading && errorMessage && (
              <div className="data-admin-state is-error">{errorMessage}</div>
            )}
            {!loading && !errorMessage && rows.length === 0 && (
              <div className="data-admin-state">暂无符合条件的蓝军收集记录</div>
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

      {/* ── 查看附件（图片走公共查看器：缩放/旋转/拖动/多图切换） ── */}
      <AttachmentViewerModal
        items={viewerRecord?.attachments ?? []}
        onClose={() => setViewerRecord(null)}
        open={viewerRecord !== null}
        title={
          viewerRecord?.receiptNo && viewerRecord.receiptNo !== "-"
            ? `查看附件 · ${viewerRecord.receiptNo}`
            : "查看附件"
        }
      />

      {/* ── 新增 / 编辑 ── */}
      <Modal
        className="edit-form-modal"
        open={formMode !== null}
        title={formMode === "edit" ? "编辑蓝军收集" : "代建蓝军收集"}
        onClose={() => setFormMode(null)}
      >
        <ModalForm onSubmit={() => void submitForm()}>
          <ModalFormSection title="信息正文">
            <Field
              label="信息类型"
              onChange={(value) => setForm((current) => ({ ...current, infoType: value }))}
              options={LJSJ_INFO_TYPES.map((item) => ({ value: item, label: item }))}
              required
              value={form.infoType}
            />
            <Field
              label="信息名称"
              onChange={(value) => setForm((current) => ({ ...current, infoName: value }))}
              placeholder="请输入信息名称"
              required
              value={form.infoName}
            />
            <Field
              label="信息简述"
              onChange={(value) => setForm((current) => ({ ...current, infoBrief: value }))}
              placeholder="请输入信息简述"
              required
              textarea
              value={form.infoBrief}
              wide
            />
          </ModalFormSection>
          {formMode === "create" && (
            <ModalFormSection title="提交人信息（可选，留空则记为当前管理员）">
              <Field
                label="提交人姓名"
                onChange={(value) => setForm((current) => ({ ...current, createdByName: value }))}
                placeholder="补录时可填写原提交人姓名"
                value={form.createdByName}
              />
              <Field
                label="提交人联系方式"
                onChange={(value) => setForm((current) => ({ ...current, createdByPhone: value }))}
                placeholder="补录时可填写原提交人联系方式"
                value={form.createdByPhone}
              />
            </ModalFormSection>
          )}
          {formError && (
            <div className="data-admin-state is-error" role="alert">
              {formError}
            </div>
          )}
          <ModalFormFooter>
            <button
              className="form-data-button form-data-button--neutral"
              disabled={formBusy}
              onClick={() => setFormMode(null)}
              type="button"
            >
              取消
            </button>
            <button className="form-data-button" disabled={formBusy} type="submit">
              {formBusy ? "保存中..." : "保存"}
            </button>
          </ModalFormFooter>
        </ModalForm>
      </Modal>

      <DeleteConfirmModal
        busy={deleteBusy}
        error={deleteError}
        itemName={deleteTarget?.receiptNo ?? ""}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDelete}
        open={deleteTarget !== null}
      />
    </div>
  );
}
