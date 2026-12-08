import {
  ModalForm,
  ModalFormField,
  ModalFormFooter,
  ModalFormSection,
} from "../../../common/ModalForm";
import type { QjglFormMode, QjglFormState } from "./types";

const QJGL_WORK_ORDER_STATUSES = ["待处理", "进行中", "待管理员审批", "已弃降", "已拒绝", "已完结"];

type QjglFormProps = {
  busy: boolean;
  form: QjglFormState;
  mode: QjglFormMode;
  onCancel: () => void;
  onChange: (field: keyof QjglFormState, value: string) => void;
  onSubmit: () => void;
};

export function QjglForm({
  busy,
  form,
  mode,
  onCancel,
  onChange,
  onSubmit,
}: QjglFormProps) {
  return (
    <ModalForm onSubmit={onSubmit}>
      <ModalFormSection title="工单信息">
        {mode === "create" ? (
          <>
            <ModalFormField label="工单号" value={form.workOrderNo} onChange={(value) => onChange("workOrderNo", value)} />
            <ModalFormField label="工单状态" value={form.workOrderStatus} onChange={(value) => onChange("workOrderStatus", value)} options={QJGL_WORK_ORDER_STATUSES} type="select" />
          </>
        ) : null}
        <ModalFormField label="本网号码" value={form.localNumber} onChange={(value) => onChange("localNumber", value)} />
        <ModalFormField label="异网号码" value={form.remoteNumber} onChange={(value) => onChange("remoteNumber", value)} />
        <ModalFormField label="异网归属" value={form.remoteAttribution} onChange={(value) => onChange("remoteAttribution", value)} />
        <ModalFormField label="办理主体" value={form.handlingEntity} onChange={(value) => onChange("handlingEntity", value)} />
      </ModalFormSection>

      <ModalFormSection title="提交人信息">
        <ModalFormField label="提交人姓名" value={form.submitterName} onChange={(value) => onChange("submitterName", value)} />
        <ModalFormField label="提交人联系方式" value={form.submitterPhone} onChange={(value) => onChange("submitterPhone", value)} />
      </ModalFormSection>

      <ModalFormSection title="客户信息">
        <ModalFormField label="客户姓名" value={form.customerName} onChange={(value) => onChange("customerName", value)} />
        <ModalFormField label="身份证号" value={form.idNumber} onChange={(value) => onChange("idNumber", value)} />
        <ModalFormField label="性别" value={form.gender} onChange={(value) => onChange("gender", value)} />
        <ModalFormField label="民族" value={form.ethnicity} onChange={(value) => onChange("ethnicity", value)} />
        <ModalFormField label="住址" value={form.address} onChange={(value) => onChange("address", value)} wide />
      </ModalFormSection>

      <ModalFormSection title="打标资源">
        <ModalFormField label="一级科目" value={form.resourcePrimary} onChange={(value) => onChange("resourcePrimary", value)} />
        <ModalFormField label="二级科目" value={form.resourceSecondary} onChange={(value) => onChange("resourceSecondary", value)} />
        <ModalFormField label="目标库编号" value={form.resourceTertiary} onChange={(value) => onChange("resourceTertiary", value)} />
      </ModalFormSection>

      <ModalFormSection title="关联WIFI与补充信息">
        <ModalFormField label="关联WiFi数据ID" value={form.wifiDataId} onChange={(value) => onChange("wifiDataId", value)} wide />
        {mode === "create" ? (
          <>
            <ModalFormField label="现场视频路径" value={form.videoPathText} onChange={(value) => onChange("videoPathText", value)} wide />
            <ModalFormField label="现场照片路径" value={form.imagePathsText} onChange={(value) => onChange("imagePathsText", value)} textarea wide />
          </>
        ) : null}
        <ModalFormField label="补充信息" value={form.supplementaryInfo} onChange={(value) => onChange("supplementaryInfo", value)} textarea />
        <ModalFormField label="新增客户意向" value={form.newCustomerIntent} onChange={(value) => onChange("newCustomerIntent", value)} textarea />
      </ModalFormSection>

      <ModalFormFooter>
        <button className="form-data-button form-data-button--neutral" disabled={busy} onClick={onCancel} type="button">
          取消
        </button>
        <button className="form-data-button form-data-button--primary" disabled={busy} type="submit">
          {busy ? "处理中..." : "保存"}
        </button>
      </ModalFormFooter>
    </ModalForm>
  );
}
