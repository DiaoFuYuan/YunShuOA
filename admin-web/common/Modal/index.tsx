import type { ReactNode } from "react";
import { classNames } from "../../utils/className";

type ModalProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  headerExtra?: ReactNode;
  subtitle?: string;
  titleIcon?: ReactNode;
  /**
   * 点击遮罩层是否关闭弹窗，默认 true。
   *
   * WHY: 审核类弹窗（如「拒绝工单」）里已填写的意见会因为误点遮罩而整体丢失，
   *      因此这些场景需要传 false，只允许通过「取消 / 关闭 / 提交」退出。
   */
  closeOnOverlayClick?: boolean;
};

export function Modal({
  open,
  title,
  onClose,
  children,
  className,
  headerExtra,
  subtitle,
  titleIcon,
  closeOnOverlayClick = true,
}: ModalProps) {
  if (!open) return null;

  return (
    <div
      className="ui-modal-overlay"
      onClick={closeOnOverlayClick ? onClose : undefined}
    >
      <div
        aria-label={title}
        aria-modal="true"
        className={classNames("ui-modal", className)}
        role="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ui-modal__header">
          <div className="ui-modal__title-group">
            <h2>
              {titleIcon && <span className="ui-modal__title-icon">{titleIcon}</span>}
              {title}
            </h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {headerExtra ? <div className="ui-modal__header-extra">{headerExtra}</div> : null}
          <button aria-label="关闭" className="ui-modal__close" onClick={onClose} type="button">
            ×
          </button>
        </header>
        <div className="ui-modal__body">{children}</div>
      </div>
    </div>
  );
}
