import type { CSSProperties } from "react";
import { Icon } from "../../common/Icon";
import {
  ActionMenu as ActionMenuBase,
  type ActionMenuItem as CommonActionMenuItem,
} from "../../common/ActionMenu";
import { buildApiUrl } from "../Api/shared/ApiBaseClient";
/** 预览弹窗右侧「客户信息」的一条键值对 */
export type FilePreviewDetail = {
  label: string;
  value: string;
  /** 长文本（住址等）允许换行，默认单行省略 */
  multiline?: boolean;
};

export type FilePreview = {
  title: string;
  type: "video" | "image" | "document";
  urls: string[];
  fileName: string;
  /**
   * 右侧对照信息（客户姓名 / 身份证号 / 住址 等）。
   *
   * WHY (2026-12-04): 现场视频里常常能看到证件、门牌、套餐页，审核时需要
   * 把视频内容与工单填写的信息逐项比对；原来必须先关掉视频再回到表格里看，
   * 记不住细节。这里把客户信息固定在弹窗右侧，随视频一起可见。
   * 为空时不渲染右栏，弹窗保持原宽度。
   */
  details?: FilePreviewDetail[];
};

export const WORK_ORDER_STATUSES = ["待处理", "进行中", "待管理员审批", "已通过", "已拒绝", "已完结"];

/**
 * 已出具审核结论的工单状态：「通过」或「拒绝」。
 *
 * WHY (2026-11-22): 这些工单已经有人参与过审批（人工或系统），再点「通过」
 * 会把原审核人覆盖成当前操作人，也会重写通过/拒绝结论。因此操作菜单的「审批」
 * 需要置灰不可选。
 *   · 触客蓄水通过态 = 已蓄水（历史数据可能写作「已通过」，由 API 层归一化）
 *   · 弃降通过态     = 已弃降
 *   · 拒绝态         = 已拒绝 / 重复拒绝
 */
export const AUDITED_WORK_ORDER_STATUSES: ReadonlySet<string> = new Set([
  "已蓄水",
  "已弃降",
  "已通过",
  "已拒绝",
  "重复拒绝",
]);

/** 该工单是否已经出具过审核结论（通过 / 拒绝） */
export function isWorkOrderAudited(status: string | null | undefined): boolean {
  return AUDITED_WORK_ORDER_STATUSES.has((status ?? "").trim());
}

export type ActionMenuProps = {
  recordId: number;
  openActionId: number | null;
  openApprovalId: number | null;
  approvedStatus?: string;
  /** 当前行的工单状态：用于判断是否已审核（通过/拒绝）而禁用「审批」 */
  workOrderStatus?: string;
  /**
   * 历史驳回记录条数。
   *
   * WHY (2026-12-02): 「历史驳回原因」按钮在二级审批菜单里、位于「通过」上方；
   * 没有历史时置灰不可点，有历史时显示蓝色并可展开时间线。
   */
  rejectHistoryCount?: number;
  disabled?: boolean;
  onApprove?: (nextStatus: string) => void;
  /** 点击「历史驳回原因」 */
  onShowRejectHistory?: () => void;
  onDelete?: () => void;
  onEdit?: () => void;
  onToggleAction: (recordId: number) => void;
  onToggleApproval: (recordId: number) => void;
};

export function ActionMenu({
  recordId,
  openActionId,
  openApprovalId,
  approvedStatus = "已通过",
  workOrderStatus = "",
  rejectHistoryCount = 0,
  disabled = false,
  onApprove,
  onDelete,
  onEdit,
  onShowRejectHistory,
  onToggleAction,
  onToggleApproval,
}: ActionMenuProps) {
  const menuOpen = openActionId === recordId;
  const approvalOpen = openApprovalId === recordId;
  // 已通过/已拒绝的工单不再允许重新审批（避免覆盖原审核人与审核结论）
  const auditFinished = isWorkOrderAudited(workOrderStatus);
  const hasRejectHistory = rejectHistoryCount > 0;
  // 父项「审批」：有历史时仍可展开，否则已拒绝的工单将无法回看历史
  const approvalDisabled = !onApprove || (auditFinished && !hasRejectHistory);
  const approvalDisabledReason = auditFinished
    ? "该工单已审核完成（通过/拒绝），不可重复审批"
    : undefined;
  // 子项「通过 / 拒绝」：已审核完成即禁用（历史按钮不受此限制）
  const rejectActionDisabled = !onApprove || auditFinished;
  const historyDisabledReason = hasRejectHistory
    ? undefined
    : "该工单暂无历史驳回记录";

  const items: CommonActionMenuItem[] = [
    {
      key: "edit",
      label: "编辑",
      disabled: !onEdit,
      onSelect: () => onEdit?.(),
    },
    {
      key: "approval",
      label: "审批",
      disabled: approvalDisabled,
      disabledReason: approvalDisabledReason,
      children: [
        {
          key: "reject-history",
          label: hasRejectHistory
            ? `历史驳回原因 (${rejectHistoryCount})`
            : "历史驳回原因",
          // 有历史 → 蓝色可点；无历史 → 灰色不可点
          primary: hasRejectHistory,
          disabled: !hasRejectHistory,
          disabledReason: historyDisabledReason,
          onSelect: () => onShowRejectHistory?.(),
        },
        {
          key: "approve",
          label: "通过",
          success: true,
          disabled: rejectActionDisabled,
          disabledReason: approvalDisabledReason,
          onSelect: () => onApprove?.(approvedStatus),
        },
        {
          key: "reject",
          label: "拒绝",
          danger: true,
          disabled: rejectActionDisabled,
          disabledReason: approvalDisabledReason,
          onSelect: () => onApprove?.("已拒绝"),
        },
      ],
    },
    {
      key: "delete",
      label: "删除",
      danger: true,
      disabled: !onDelete,
      onSelect: () => onDelete?.(),
    },
  ];

  return (
    <ActionMenuBase
      disabled={disabled}
      items={items}
      open={menuOpen}
      openChildKey={approvalOpen ? "approval" : null}
      onOpenChange={(next) => {
        if (next !== menuOpen) onToggleAction(recordId);
      }}
      onOpenChildChange={(key) => {
        const next = key === "approval";
        if (next !== approvalOpen) onToggleApproval(recordId);
      }}
    />
  );
}

export function EllipsisCell({
  className,
  style,
  value,
}: {
  /** 冻结列等场景需要给 <td> 追加类名 */
  className?: string;
  style?: CSSProperties;
  value: string;
}) {
  return (
    <td className={className} style={style}>
      <span className="data-admin-table__ellipsis" title={value}>
        {value}
      </span>
    </td>
  );
}

export function FileButton({ disabled, label, onClick }: { disabled: boolean; label: string; onClick: () => void }) {
  return (
    <button className="data-admin-file-button" disabled={disabled} onClick={onClick} type="button">
      {label}
    </button>
  );
}

export function StatusTag({ status }: { status: string }) {
  return <span className={`data-admin-status ${getStatusClass(status)}`}>{status}</span>;
}

export function formatDateTime(value: string): string {
  if (!value || value === "-") return "-";
  return value.replace("T", " ").slice(0, 19);
}

export function hasFile(path: string): boolean {
  return Boolean(path && path !== "-");
}

/**
 * 构建文件预览 URL。
 *
 * WHY:
 * - DB 可能存储相对路径
 * - 同源 <video>/<img>/<iframe> 请求会自动携带 HttpOnly 会话 Cookie
 * - Token 不进入 URL，避免被浏览器历史、代理日志和 Referer 泄露
 * - sc_qjgl / sc_ckxs 附件必须经过后端文件接口，不能再直连管理后台 StaticFiles，
 *   否则只要知道磁盘映射路径就可能绕过业务鉴权直接访问原始文件
 */
export function buildPreviewUrl(dbPath: string): string {
  if (dbPath.startsWith("/api/") || /^https?:\/\//i.test(dbPath)) return dbPath;

  // sc_qjgl 现场照片/视频 → Dash 后端鉴权下载端点
  // WHY: 已移除公开 StaticFiles 挂载，统一走鉴权端点（Session Cookie 自动鉴权）
  if (dbPath.startsWith("/sc_qjgl/files/")) {
    return buildApiUrl(dbPath.replace("/sc_qjgl/files", "/api/sc/system/sc_qjgl/files"));
  }

  // sc_ckxs APP图片/问查算比单 → Dash 后端鉴权下载端点
  if (dbPath.startsWith("/sc_ckxs/files/")) {
    return buildApiUrl(dbPath.replace("/sc_ckxs/files", "/api/sc/system/sc_ckxs/files"));
  }

  return `/api${dbPath}`;
}

export function cleanFormValue(value: string): string {
  return value === "-" ? "" : value;
}

export function optionalFormValue(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function parseNullableNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getFileName(path: string): string {
  const cleanPath = path.split("?")[0];
  const fileName = cleanPath.split("/").filter(Boolean).pop();
  return fileName || "文件预览";
}

export function isImageFile(fileName: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(fileName);
}

function getStatusClass(status: string): string {
  if (status === "已通过" || status === "已弃降" || status === "已完结") return "is-success";
  if (status === "已蓄水") return "is-processing";
  if (status === "已拒绝") return "is-danger";
  if (status === "待管理员审批") return "is-warning";
  if (status === "进行中") return "is-processing";
  return "is-pending";
}
