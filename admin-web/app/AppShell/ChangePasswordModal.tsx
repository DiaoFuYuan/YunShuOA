import { Icon } from "../../common/Icon";
import { Modal } from "../../common/Modal";
import {
  ModalForm,
  ModalFormField,
  ModalFormFooter,
  ModalFormSection,
} from "../../common/ModalForm";

type ChangePasswordModalProps = {
  open: boolean;
  busy: boolean;
  passwordValue: string;
  confirmPasswordValue: string;
  error: string | null;
  onClose: () => void;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onSubmit: () => void;
};

export function ChangePasswordModal({
  open,
  busy,
  passwordValue,
  confirmPasswordValue,
  error,
  onClose,
  onPasswordChange,
  onConfirmPasswordChange,
  onSubmit,
}: ChangePasswordModalProps) {
  return (
    <Modal
      className="edit-form-modal user-password-modal"
      open={open}
      title="修改密码"
      titleIcon={<Icon className="change-password-modal__title-icon" name="settings" size={18} />}
      onClose={onClose}
    >
      <ModalForm onSubmit={onSubmit}>
        <ModalFormSection title="安全设置">
          <ModalFormField
            inputType="password"
            label="新密码"
            placeholder="至少 6 位"
            required
            value={passwordValue}
            onChange={onPasswordChange}
          />
          <ModalFormField
            inputType="password"
            label="确认密码"
            placeholder="请再次输入新密码"
            required
            value={confirmPasswordValue}
            onChange={onConfirmPasswordChange}
          />
        </ModalFormSection>
        {error && <div className="user-form-error" role="alert">{error}</div>}
        <ModalFormFooter>
          <button className="form-data-button form-data-button--neutral" disabled={busy} onClick={onClose} type="button">
            取消
          </button>
          <button className="form-data-button form-data-button--primary" disabled={busy} type="submit">
            {busy ? "提交中..." : "确认修改"}
          </button>
        </ModalFormFooter>
      </ModalForm>
    </Modal>
  );
}
