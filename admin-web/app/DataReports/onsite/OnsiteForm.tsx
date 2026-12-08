import {
  ModalForm,
  ModalFormField,
  ModalFormFooter,
  ModalFormSection,
} from "../../../common/ModalForm";
import type { OnsiteFormState } from "./types";

type OnsiteFormProps = {
  busy: boolean;
  errorMessage: string | null;
  form: OnsiteFormState;
  onChange: (field: keyof OnsiteFormState, value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
};

export function OnsiteForm({
  busy,
  errorMessage,
  form,
  onChange,
  onCancel,
  onSubmit,
}: OnsiteFormProps) {
  return (
    <ModalForm onSubmit={onSubmit}>
      <ModalFormSection title="登记信息">
        <ModalFormField
          label="客户姓名"
          value={form.customerName}
          onChange={(value) => onChange("customerName", value)}
        />
        <ModalFormField
          label="电话号码"
          value={form.phoneNumber}
          onChange={(value) => onChange("phoneNumber", value)}
        />
        <ModalFormField
          label="关联 WiFi 数据 ID"
          value={form.wifiDataId}
          onChange={(value) => onChange("wifiDataId", value)}
        />
        <ModalFormField
          label="点位地址"
          value={form.siteAddress}
          onChange={(value) => onChange("siteAddress", value)}
        />
      </ModalFormSection>
      {errorMessage && <div className="onsite-form__error" role="alert">{errorMessage}</div>}
      <ModalFormFooter>
        <button
          className="form-data-button form-data-button--neutral"
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          取消
        </button>
        <button
          className="form-data-button form-data-button--primary"
          disabled={busy}
          type="submit"
        >
          {busy ? "处理中..." : "保存"}
        </button>
      </ModalFormFooter>
    </ModalForm>
  );
}
