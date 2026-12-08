import { FormEvent, useCallback, useEffect, useState } from "react";
import { DataAdminPagination } from "../../../common/DataAdminPagination";
import { DeleteConfirmModal } from "../../../common/DeleteConfirmModal";
import { Icon } from "../../../common/Icon";
import { Modal } from "../../../common/Modal";
import { ModalForm, ModalFormFooter, ModalFormSection } from "../../../common/ModalForm";
import { classNames } from "../../../utils/className";
import {
  QZSJ_REPORTED_FROM_OPTIONS,
  QZSJ_STATUS_LABELS,
  createQzsjRecord,
  deleteQzsjRecord,
  fetchQzsjRecords,
  getQzsjDetail,
  reviewQzsjRecord,
  updateQzsjRecord,
  type QzsjRecord,
  type QzsjType,
} from "../../Api/QzsjApi";
import {
  ActionMenu,
  AttachmentButton,
  AttachmentViewerModal,
  DetailItem,
  DetailSection,
  Field,
  formatDateTime,
  fromDateTimeLocal,
  isCollectionReviewed,
  nowDateTimeLocal,
  statusBadge,
  toDateTimeLocal,
} from "../shared";

const DEFAULT_PAGE_SIZE = 15;

type Filters = {
  keyword: string;
  status: string;
  type: string;
  beginTime: string;
  endTime: string;
};

const EMPTY_FILTERS: Filters = {
  keyword: "",
  status: "",
  type: "",
  beginTime: "",
  endTime: "",
};

type FormState = {
  type: QzsjType;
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
  createdByName: string;
  createdByPhone: string;
};

function emptyForm(type: QzsjType): FormState {
  return {
    type,
    collectedAt: nowDateTimeLocal(),
    category: "",
    location: "",
    feedback: "",
    reportedFrom: QZSJ_REPORTED_FROM_OPTIONS[0].value,
    reportType: "",
    appealNumber: "",
    reportProblem: "",
    evidencePoint: "",
    relatedClause: "",
    createdByName: "",
    createdByPhone: "",
  };
}

const STATUS_OPTIONS = [
  { value: "", label: "全部状态" },
  { value: "submitted", label: "待审查" },
  { value: "reviewed", label: "已审查" },
];

/** 列表业务列：与后端按 type 归一后的有效字段一一对应（宣传 3 / 办理 6 / 违规 5） */
type BusinessField = keyof Pick<
  QzsjRecord,
  | "category"
  | "location"
  | "feedback"
  | "reportedFrom"
  | "reportType"
  | "appealNumber"
  | "reportProblem"
  | "evidencePoint"
  | "relatedClause"
>;

type BusinessColumn = {
  key: BusinessField;
  label: string;
  /** 长文本列（举报问题 / 证据要点 / 相关条例 / 现场反馈），列宽略大 */
  long?: boolean;
};

/** 复合表头分组：三类取证各自成组，公共字段在外层 */
type BusinessGroup = {
  key: QzsjType;
  label: string;
  columns: BusinessColumn[];
};

const BUSINESS_GROUPS: BusinessGroup[] = [
  {
    key: "propaganda",
    label: "宣传取证",
    columns: [
      { key: "category", label: "宣传类别" },
      { key: "location", label: "取证地点" },
      { key: "feedback", label: "现场反馈", long: true },
    ],
  },
  {
    key: "handling",
    label: "办理取证",
    columns: [
      { key: "reportedFrom", label: "举报对象" },
      { key: "reportType", label: "举报类型" },
      { key: "appealNumber", label: "申诉号码" },
      { key: "reportProblem", label: "举报问题", long: true },
      { key: "evidencePoint", label: "证据要点", long: true },
      { key: "relatedClause", label: "相关条例", long: true },
    ],
  },
  {
    key: "violation",
    label: "违规取证",
    columns: [
      { key: "reportedFrom", label: "举报对象" },
      { key: "reportType", label: "举报类型" },
      { key: "appealNumber", label: "申诉号码" },
      { key: "reportProblem", label: "举报问题", long: true },
      { key: "evidencePoint", label: "证据要点", long: true },
    ],
  },
];

type QzsjPageProps = {
  /** 本页面固定展示的取证类型（由侧边栏子项决定，页面内不再切换） */
  evidenceType: QzsjType;
};

const EVIDENCE_TYPE_LABELS: Record<QzsjType, string> = {
  propaganda: "宣传取证",
  handling: "办理取证",
  violation: "违规取证",
};

export function QzsjPage({ evidenceType }: QzsjPageProps) {
  const [rows, setRows] = useState<QzsjRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [draftFilters, setDraftFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRecord, setDetailRecord] = useState<QzsjRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  const [viewerRecord, setViewerRecord] = useState<QzsjRecord | null>(null);

  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [formId, setFormId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(evidenceType));
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [reviewBusy, setReviewBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<QzsjRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const isPropaganda = evidenceType === "propaganda";
  // 页面固定单一取证类型，列表列即该类型的业务字段（不再做复合表头）
  const businessColumns =
    BUSINESS_GROUPS.find((group) => group.key === evidenceType)?.columns ?? [];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    void (async () => {
      try {
        const result = await fetchQzsjRecords(pageNum, pageSize, {
          keyword: filters.keyword,
          status: filters.status,
          type: evidenceType,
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
        setErrorMessage(error instanceof Error ? error.message : "取证收集列表加载失败");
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
      type: evidenceType,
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
    setForm(emptyForm(evidenceType));
    setFormError(null);
  }

  function openEditForm(record: QzsjRecord) {
    const recordType = (record.type || "propaganda") as QzsjType;
    setFormMode("edit");
    setFormId(record.id);
    setFormError(null);
    setForm({
      type: recordType,
      collectedAt: toDateTimeLocal(record.collectedAt),
      category: record.category === "-" ? "" : record.category,
      location: record.location === "-" ? "" : record.location,
      feedback: record.feedback,
      reportedFrom: record.reportedFrom === "-" ? QZSJ_REPORTED_FROM_OPTIONS[0].value : record.reportedFrom,
      reportType: record.reportType === "-" ? "" : record.reportType,
      appealNumber: record.appealNumber === "-" ? "" : record.appealNumber,
      reportProblem: record.reportProblem,
      evidencePoint: record.evidencePoint,
      relatedClause: record.relatedClause,
      createdByName: "",
      createdByPhone: "",
    });
  }

  /** 查看详情：先用列表行渲染基本信息，再补拉含附件与审查信息的完整记录 */
  async function openDetail(record: QzsjRecord) {
    setDetailOpen(true);
    setDetailRecord(record);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const detail = await getQzsjDetail(record.id);
      setDetailRecord(detail);
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "取证详情加载失败");
    } finally {
      setDetailLoading(false);
    }
  }

  /** 关闭详情弹窗，重置加载状态，避免下次打开闪现上次的错误 */
  function closeDetail() {
    setDetailOpen(false);
    setDetailRecord(null);
    setDetailError(null);
    setDetailLoading(false);
  }

  function buildPayload() {
    const collectedAt = fromDateTimeLocal(form.collectedAt);
    if (isPropaganda) {
      return {
        type: form.type,
        collected_at: collectedAt || undefined,
        category: form.category.trim(),
        location: form.location.trim(),
        feedback: form.feedback.trim(),
      };
    }
    return {
      type: form.type,
      collected_at: collectedAt || undefined,
      reported_from: form.reportedFrom,
      report_type: form.reportType.trim(),
      appeal_number: form.appealNumber.trim(),
      report_problem: form.reportProblem.trim(),
      evidence_point: form.evidencePoint.trim(),
      // 违规取证不适用相关条例，不提交该字段，避免写入无意义文本
      related_clause:
        form.type === "violation" ? undefined : form.relatedClause.trim(),
    };
  }

  async function submitForm() {
    if (formBusy) return;
    if (isPropaganda) {
      if (!form.category.trim()) {
        setFormError("请填写宣传类别");
        return;
      }
      if (!form.location.trim()) {
        setFormError("请填写取证地点");
        return;
      }
    } else {
      if (!form.reportType.trim()) {
        setFormError("请填写举报类型");
        return;
      }
      if (!form.appealNumber.trim()) {
        setFormError("请填写申诉号码");
        return;
      }
    }

    setFormBusy(true);
    setFormError(null);
    try {
      const payload = buildPayload();
      if (formMode === "edit" && formId !== null) {
        const message = await updateQzsjRecord(formId, payload);
        showNotice(message);
      } else {
        const message = await createQzsjRecord({
          ...payload,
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
  async function reviewRecord(record: QzsjRecord, reviewed: boolean) {
    if (reviewBusy) return;
    // 已审查是终态：UI 已置灰，这里再做一层守卫，避免绕过菜单重复审批
    if (isCollectionReviewed(record.status)) {
      showNotice("该记录已审查通过，不可重复审批");
      return;
    }
    setReviewBusy(true);
    try {
      const remark = record.reviewRemark === "-" ? "" : record.reviewRemark;
      const message = await reviewQzsjRecord(record.id, remark, reviewed);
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
      const message = await deleteQzsjRecord(deleteTarget.id);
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
              placeholder="工单编号 / 地点 / 类别 / 申诉号码"
              value={draftFilters.keyword}
            />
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
            <span className="form-data-label">取证起始日</span>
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
            <span className="form-data-label">取证截止日</span>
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
              共 {total} 条{EVIDENCE_TYPE_LABELS[evidenceType]}记录
              {selectedIds.size > 0 ? `，已选 ${selectedIds.size} 条` : ""}
            </span>
          </div>

          <div className="data-admin-table-wrap">
            <table className="data-admin-table collection-table collection-table--flat">
              <thead>
                <tr>
                  <th className="data-admin-table__check">
                    <input
                      aria-label="选择本页全部取证记录"
                      checked={allSelected}
                      onChange={(event) => toggleSelectAll(event.target.checked)}
                      type="checkbox"
                    />
                  </th>
                  <th>工单编号</th>
                  <th>提交人姓名</th>
                  <th>提交人联系方式</th>
                  <th>所属部门</th>
                  {businessColumns.map((column) => (
                    <th key={column.key}>{column.label}</th>
                  ))}
                  <th>附件</th>
                  <th>状态</th>
                  <th>取证时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((record) => (
                  <tr key={record.id}>
                    <td className="data-admin-table__check">
                      <input
                        aria-label={`选择取证记录 ${record.receiptNo}`}
                        checked={selectedIds.has(record.id)}
                        onChange={(event) => toggleSelectOne(record.id, event.target.checked)}
                        type="checkbox"
                      />
                    </td>
                    <td>{record.receiptNo}</td>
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
                    {businessColumns.map((column) => (
                      <td key={column.key}>
                        <span
                          className={
                            column.long
                              ? "collection-table__ellipsis is-cell-long"
                              : "collection-table__ellipsis is-cell"
                          }
                          title={record[column.key]}
                        >
                          {record[column.key]}
                        </span>
                      </td>
                    ))}
                    <td>
                      <AttachmentButton
                        count={record.attachmentCount}
                        items={record.attachments}
                        onOpen={() => setViewerRecord(record)}
                      />
                    </td>
                    <td>{statusBadge(record.status, QZSJ_STATUS_LABELS)}</td>
                    <td>{formatDateTime(record.collectedAt)}</td>
                    <td className="collection-table__actions data-admin-table__action-cell">
                      <ActionMenu
                        items={[
                          {
                            key: "detail",
                            label: "查看",
                            onSelect: () => void openDetail(record),
                          },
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
            {loading && <div className="data-admin-state">正在加载取证收集数据...</div>}
            {!loading && errorMessage && (
              <div className="data-admin-state is-error">{errorMessage}</div>
            )}
            {!loading && !errorMessage && rows.length === 0 && (
              <div className="data-admin-state">暂无符合条件的取证收集记录</div>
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

      {/* ── 查看详情：只读，仅渲染当前取证类型适用的字段 ── */}
      <Modal
        className="edit-form-modal"
        open={detailOpen}
        subtitle={
          detailRecord?.receiptNo && detailRecord.receiptNo !== "-"
            ? detailRecord.receiptNo
            : undefined
        }
        title={`${EVIDENCE_TYPE_LABELS[evidenceType]}详情`}
        onClose={closeDetail}
      >
        {detailLoading && <div className="data-admin-state">正在加载取证详情...</div>}
        {detailError && (
          <div className="data-admin-state is-error" role="alert">
            {detailError}
          </div>
        )}
        {detailRecord && (
          <div className="collection-detail">
            <DetailSection title="基本信息">
              <DetailItem label="工单编号" value={detailRecord.receiptNo} />
              <DetailItem label="取证类型" value={detailRecord.typeLabel} />
              <DetailItem label="取证时间" value={formatDateTime(detailRecord.collectedAt)} />
              <DetailItem label="提交时间" value={formatDateTime(detailRecord.submittedAt)} />
              <DetailItem
                label="处理状态"
                value={QZSJ_STATUS_LABELS[detailRecord.status] ?? detailRecord.status}
              />
              <DetailItem label="提交人" value={detailRecord.createdByName} />
              <DetailItem label="提交人联系方式" value={detailRecord.createdByPhone} />
              <DetailItem label="所属部门" wide value={detailRecord.branchName} />
            </DetailSection>

            {detailRecord.type === "propaganda" ? (
              <DetailSection title="宣传取证信息">
                <DetailItem label="宣传类别" value={detailRecord.category} />
                <DetailItem label="取证地点" value={detailRecord.location} />
                <DetailItem label="现场反馈" wide value={detailRecord.feedback} />
              </DetailSection>
            ) : (
              <DetailSection
                title={detailRecord.type === "violation" ? "违规取证信息" : "办理取证信息"}
              >
                <DetailItem label="举报对象" value={detailRecord.reportedFrom} />
                <DetailItem label="举报类型" value={detailRecord.reportType} />
                <DetailItem label="申诉号码" value={detailRecord.appealNumber} />
                <DetailItem label="举报问题" wide value={detailRecord.reportProblem} />
                <DetailItem label="证据要点" wide value={detailRecord.evidencePoint} />
                {/* 违规取证不适用相关条例 */}
                {detailRecord.type === "handling" && (
                  <DetailItem label="相关条例" wide value={detailRecord.relatedClause} />
                )}
              </DetailSection>
            )}

            <section className="collection-detail__section">
              <div className="collection-detail__section-title">
                附件（{detailRecord.attachments.length}）
              </div>
              <div className="collection-detail__attachments">
                <AttachmentButton
                  count={detailRecord.attachments.length}
                  items={detailRecord.attachments}
                  onOpen={() => setViewerRecord(detailRecord)}
                />
              </div>
            </section>

            {detailRecord.status === "reviewed" && (
              <DetailSection title="审查信息">
                <DetailItem label="审查人" value={detailRecord.reviewedByName} />
                <DetailItem label="审查时间" value={formatDateTime(detailRecord.reviewedAt)} />
                <DetailItem label="审查备注" wide value={detailRecord.reviewRemark} />
              </DetailSection>
            )}
          </div>
        )}
      </Modal>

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
        title={
          formMode === "edit"
            ? `编辑${EVIDENCE_TYPE_LABELS[evidenceType]}`
            : `代建${EVIDENCE_TYPE_LABELS[evidenceType]}`
        }
        onClose={() => setFormMode(null)}
      >
        <ModalForm onSubmit={() => void submitForm()}>
          <ModalFormSection title="取证基本信息">
            <Field
              disabled
              label="取证类型"
              onChange={() => undefined}
              options={[{ value: evidenceType, label: EVIDENCE_TYPE_LABELS[evidenceType] }]}
              value={evidenceType}
            />
            <Field
              label="取证时间"
              onChange={(value) => setForm((current) => ({ ...current, collectedAt: value }))}
              type="datetime-local"
              value={form.collectedAt}
            />
          </ModalFormSection>

          {isPropaganda ? (
            <ModalFormSection title="宣传取证信息">
              <Field
                label="宣传类别"
                onChange={(value) => setForm((current) => ({ ...current, category: value }))}
                placeholder="如：号卡 / 融合宽带"
                required
                value={form.category}
              />
              <Field
                label="取证地点"
                onChange={(value) => setForm((current) => ({ ...current, location: value }))}
                placeholder="请输入取证地点"
                required
                value={form.location}
              />
              <Field
                label="现场反馈"
                onChange={(value) => setForm((current) => ({ ...current, feedback: value }))}
                placeholder="选填"
                textarea
                value={form.feedback}
                wide
              />
            </ModalFormSection>
          ) : (
            <ModalFormSection title="举报与凭证信息">
              <Field
                label="举报来源"
                onChange={(value) => setForm((current) => ({ ...current, reportedFrom: value }))}
                options={QZSJ_REPORTED_FROM_OPTIONS}
                required
                value={form.reportedFrom}
              />
              <Field
                label="举报类型"
                onChange={(value) => setForm((current) => ({ ...current, reportType: value }))}
                placeholder="请输入举报类型"
                required
                value={form.reportType}
              />
              <Field
                label="申诉号码"
                onChange={(value) => setForm((current) => ({ ...current, appealNumber: value }))}
                placeholder="请输入申诉号码"
                required
                value={form.appealNumber}
              />
              <Field
                label="举报问题说明"
                onChange={(value) => setForm((current) => ({ ...current, reportProblem: value }))}
                textarea
                value={form.reportProblem}
                wide
              />
              <Field
                label="凭证定位要点"
                onChange={(value) => setForm((current) => ({ ...current, evidencePoint: value }))}
                textarea
                value={form.evidencePoint}
                wide
              />
              {/* 违规取证不适用相关条例，仅办理取证展示 */}
              {form.type === "handling" && (
                <Field
                  label="相关条例"
                  onChange={(value) => setForm((current) => ({ ...current, relatedClause: value }))}
                  placeholder="多条可用中文分号分隔"
                  textarea
                  value={form.relatedClause}
                  wide
                />
              )}
            </ModalFormSection>
          )}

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
