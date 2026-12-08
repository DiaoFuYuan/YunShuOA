import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ActionMenu } from "../../common/ActionMenu";
import { Icon } from "../../common/Icon";
import { Modal } from "../../common/Modal";
import { PhotoPreviewGallery } from "../../common/PhotoPreviewGallery";
import { VideoPreviewPlayer } from "../../common/VideoPreviewPlayer";
import { classNames } from "../../utils/className";

// 操作列下拉菜单统一由 common/ActionMenu 提供（与「数据报表」页同一实现）
export { ActionMenu };
export type { ActionMenuItem } from "../../common/ActionMenu";

export type AttachmentItem = {
  fileId: string;
  name: string;
  size: number;
  fileType: string;
  mimeType: string;
  category: string;
  createdAt: string;
  previewUrl: string;
};

export type FieldOption = { value: string; label: string };

type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  wide?: boolean;
  textarea?: boolean;
  type?: "text" | "datetime-local";
  options?: FieldOption[];
  disabled?: boolean;
};

/** 弹窗表单字段（支持 text / datetime-local / textarea / 带值的 select） */
export function Field({
  label,
  value,
  onChange,
  placeholder,
  required = false,
  wide = false,
  textarea = false,
  type = "text",
  options,
  disabled = false,
}: FieldProps) {
  return (
    <label className={classNames("modal-form__field", wide && "is-wide")}>
      <span className="modal-form__field-label">
        {label}
        {required && <span className="modal-form__field-required">*</span>}
      </span>
      {options ? (
        <select
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : textarea ? (
        <textarea
          disabled={disabled}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          disabled={disabled}
          placeholder={placeholder}
          type={type}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}

/**
 * 只读详情区块：标题 + 字段网格
 *
 * 与 `ModalFormSection` 的区别是不含表单控件，仅用于「查看详情」弹窗，
 * 字段与取证类型无关的部分由调用方按 type 决定是否渲染。
 */
export function DetailSection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="collection-detail__section">
      <div className="collection-detail__section-title">{title}</div>
      <dl className="collection-detail__grid">{children}</dl>
    </section>
  );
}

type DetailItemProps = {
  label: string;
  value?: string | null;
  /** 占两列（长文本 / 部门全路径） */
  wide?: boolean;
};

/** 只读详情字段：空值与后端占位符 "-" 统一显示为 "-" */
export function DetailItem({ label, value, wide = false }: DetailItemProps) {
  const text = (value ?? "").trim();
  return (
    <div className={classNames("collection-detail__item", wide && "is-wide")}>
      <dt>{label}</dt>
      <dd>{text && text !== "-" ? text : "-"}</dd>
    </div>
  );
}

/** 判断附件是否可按图片内联展示（MIME 优先，扩展名兜底） */
export function isImageAttachment(item: {
  fileType: string;
  mimeType?: string;
  name?: string;
}): boolean {
  const mime = (item.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return true;
  if (item.fileType === "image") return true;
  return /\.(jpe?g|png|gif|webp|bmp|tiff?|heic|heif)$/i.test(item.name ?? "");
}

/** 判断附件是否可按视频内联播放 */
export function isVideoAttachment(item: {
  fileType: string;
  mimeType?: string;
  name?: string;
}): boolean {
  const mime = (item.mimeType ?? "").toLowerCase();
  if (mime.startsWith("video/")) return true;
  if (item.fileType === "video") return true;
  return /\.(mp4|mov|avi|webm|mkv|mpe?g|3gp|m4v)$/i.test(item.name ?? "");
}


/**
 * 列表「附件」列：查看附件按钮（带数量角标）
 *
 * 点击后打开 AttachmentViewerModal，图片走通用 PhotoPreviewGallery 查看器
 * （缩放 / 旋转 / 拖动 / 多图切换），视频内联播放，文档提供下载。
 */
export function AttachmentButton({
  items,
  count,
  onOpen,
}: {
  items: AttachmentItem[];
  count?: number;
  onOpen: () => void;
}) {
  const total = count ?? items.length;
  if (total === 0) {
    return <span className="collection-attach-btn is-empty">无附件</span>;
  }
  const imageCount = items.filter((item) => isImageAttachment(item)).length;
  return (
    <button
      className="collection-attach-btn"
      onClick={onOpen}
      title={`查看附件（共 ${total} 个，其中图片 ${imageCount} 张）`}
      type="button"
    >
      <Icon aria-hidden name="image" size={14} />
      查看附件
      <span className="collection-attach-btn__count">{total}</span>
    </button>
  );
}

/** 附件查看弹窗：图片用 PhotoPreviewGallery，视频内联播放，文档下载 */
export function AttachmentViewerModal({
  open,
  items,
  title = "查看附件",
  onClose,
}: {
  open: boolean;
  items: AttachmentItem[];
  title?: string;
  onClose: () => void;
}) {
  const images = items.filter((item) => isImageAttachment(item));
  const videos = items.filter((item) => isVideoAttachment(item));
  const documents = items.filter(
    (item) => !isImageAttachment(item) && !isVideoAttachment(item),
  );

  return (
    <Modal
      className="edit-form-modal data-admin-preview-modal collection-attach-modal"
      onClose={onClose}
      open={open}
      title={title}
      titleIcon={<Icon aria-hidden name="image" size={18} />}
    >
      <div className="data-admin-preview">
        {items.length === 0 && (
          <div className="data-admin-state">该记录暂无附件</div>
        )}

        {images.length > 0 && (
          <PhotoPreviewGallery key={images.map((item) => item.previewUrl).join("|")} urls={images.map((item) => item.previewUrl)} />
        )}

        {videos.length > 0 && (
          <div className="collection-attach-videos">
            {videos.map((item) => (
              <div className="collection-attach-video" key={item.fileId}>
                <VideoPreviewPlayer name={item.name} src={item.previewUrl} />
              </div>
            ))}
          </div>
        )}

        {documents.length > 0 && (
          <div className="collection-attach-docs">
            <div className="collection-detail__section-title">
              文档附件（{documents.length}）
            </div>
            {documents.map((item) => (
              <a
                className="collection-attach-doc"
                download={item.name}
                href={item.previewUrl}
                key={item.fileId}
                rel="noreferrer"
                target="_blank"
              >
                <Icon aria-hidden name="download" size={14} />
                <span className="collection-attach-doc__name" title={item.name}>
                  {item.name}
                </span>
                <span className="collection-attach-doc__meta">
                  {formatFileSize(item.size)}
                </span>
              </a>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function statusBadge(status: string, labels: Record<string, string>) {
  const normalized = status === "reviewed" ? "reviewed" : "submitted";
  return (
    <span className={classNames("collection-badge", `is-${normalized}`)}>
      {labels[normalized] ?? normalized}
    </span>
  );
}

/**
 * 收集记录是否已审查通过（终态）。
 *
 * WHY (2026-11-22): 「已审查」（status === 'reviewed'）的记录已经出具过审核结论，
 * 再点「审批」会覆盖原审查人与审查备注，因此需要把「审批」置灰。
 * 注意「拒绝」在本模块是把状态退回 `submitted`（待审查），不是终态，
 * 所以只有 `reviewed` 才锁审批。
 */
export function isCollectionReviewed(status: string | null | undefined): boolean {
  return (status ?? "").trim() === "reviewed";
}

export function formatFileSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "-";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** 后端返回的时间字符串统一裁剪到秒，空值显示占位符 */
export function formatDateTime(value: string): string {
  if (!value || value === "-") return "-";
  return value.replace("T", " ").slice(0, 19);
}

/** datetime-local 输入框需要 YYYY-MM-DDTHH:mm */
export function toDateTimeLocal(value: string): string {
  if (!value || value === "-") return "";
  return value.replace(" ", "T").slice(0, 16);
}

/** YYYY-MM-DDTHH:mm → 后端可解析的 YYYY-MM-DD HH:MM:SS */
export function fromDateTimeLocal(value: string): string {
  if (!value) return "";
  const normalized = value.replace("T", " ");
  return normalized.length === 16 ? `${normalized}:00` : normalized;
}

/** 当前本地时间，输出 datetime-local 需要的 YYYY-MM-DDTHH:mm */
export function nowDateTimeLocal(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    now.getFullYear(),
    "-",
    pad(now.getMonth() + 1),
    "-",
    pad(now.getDate()),
    "T",
    pad(now.getHours()),
    ":",
    pad(now.getMinutes()),
  ].join("");
}
