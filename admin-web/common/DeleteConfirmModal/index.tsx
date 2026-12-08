import type { ReactNode } from "react";
import { Icon } from "../Icon";
import { Modal } from "../Modal";

type DeleteConfirmModalProps = {
  open: boolean;
  /** 默认主文案为「确定删除“itemName”吗？」；需要别的措辞时传 message 覆盖 */
  itemName?: string;
  message?: string;
  description?: string;
  busy?: boolean;
  busyLabel?: string;
  error?: string | null;
  title?: string;
  titleIcon?: ReactNode;
  confirmLabel?: string;
  /** primary 用于「批量修改密码」等非破坏性操作：标题图标与确认按钮改用主色 */
  variant?: "danger" | "primary";
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
};

export function DeleteConfirmModal({
  open,
  itemName,
  message,
  description,
  busy = false,
  busyLabel,
  error,
  title = "确认删除",
  titleIcon,
  confirmLabel = "确认删除",
  variant = "danger",
  onCancel,
  onConfirm,
}: DeleteConfirmModalProps) {
  const handleClose = () => {
    if (!busy) onCancel();
  };

  return (
    <Modal
      className={`delete-confirm-modal${variant === "primary" ? " delete-confirm-modal--primary" : ""}`}
      open={open}
      title={title}
      titleIcon={titleIcon ?? <Icon name="trash" size={16} />}
      onClose={handleClose}
    >
      <div className="delete-confirm-modal__content">
        <div className="delete-confirm-modal__message">
          <span className="delete-confirm-modal__warning-icon" aria-hidden="true">
            <Icon name="warningTriangle" size={22} />
          </span>
          <div className="delete-confirm-modal__message-copy">
            <strong>{message ?? `确定删除“${itemName ?? ""}”吗？`}</strong>
            {description ? <p>{description}</p> : null}
          </div>
        </div>

        {error ? <div className="delete-confirm-modal__error" role="alert">{error}</div> : null}

        <div className="delete-confirm-modal__actions">
          <button type="button" disabled={busy} onClick={handleClose}>取消</button>
          <button
            type="button"
            className={variant === "primary" ? "is-primary" : "is-danger"}
            disabled={busy}
            onClick={() => void onConfirm()}
          >
            {busy ? (busyLabel ?? "删除中...") : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
