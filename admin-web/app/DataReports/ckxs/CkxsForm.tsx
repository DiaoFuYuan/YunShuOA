import {
  ModalAttachmentPathField,
  ModalForm,
  ModalFormField,
  ModalFormFooter,
  ModalFormSection,
} from "../../../common/ModalForm";
import type { CkxsFormMode, CkxsFormState } from "./types";
import type { WifiDataSummaryState } from "../wifiSummary";

const CKXS_WORK_ORDER_STATUSES = ["待处理", "进行中", "待管理员审批", "已蓄水", "已拒绝", "已完结"];

type CkxsFormProps = {
  busy: boolean;
  form: CkxsFormState;
  mode: CkxsFormMode;
  onChange: (field: keyof CkxsFormState, value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
  wifiSummary?: WifiDataSummaryState;
};

export function CkxsForm({ busy, form, mode, onChange, onCancel, onSubmit, wifiSummary }: CkxsFormProps) {
  return (
    <ModalForm onSubmit={onSubmit}>
      <ModalFormSection title="基础信息">
        <ModalFormField label="工单号" value={form.workOrderNo} onChange={(value) => onChange("workOrderNo", value)} />
        <ModalFormField label="工单状态" value={form.workOrderStatus} onChange={(value) => onChange("workOrderStatus", value)} options={CKXS_WORK_ORDER_STATUSES} type="select" />
        <ModalFormField label="单元门牌号" value={form.unitDoorNumber} onChange={(value) => onChange("unitDoorNumber", value)} />
        <ModalFormField label="号码归属" value={form.numberAttribution} onChange={(value) => onChange("numberAttribution", value)} />
        <ModalFormField label="套餐档次" value={form.packageTier} onChange={(value) => onChange("packageTier", value)} />
        <ModalFormField label="实际消费" value={form.actualConsumption} onChange={(value) => onChange("actualConsumption", value)} />
        <ModalFormField label="宽带成员数" value={form.broadbandMemberCount} onChange={(value) => onChange("broadbandMemberCount", value)} />
        <ModalFormField label="下次预约时间" value={form.nextAppointmentTime} onChange={(value) => onChange("nextAppointmentTime", value)} />
      </ModalFormSection>

      <ModalFormSection title="客户与地址">
        <ModalFormField label="关键人姓名" value={form.contactName} onChange={(value) => onChange("contactName", value)} />
        <ModalFormField label="手机号" value={form.contactPhone} onChange={(value) => onChange("contactPhone", value)} />
        <ModalFormField label="地址" value={form.contactAddress} onChange={(value) => onChange("contactAddress", value)} wide />
        <ModalFormField label="提交人" value={form.submitterName} onChange={(value) => onChange("submitterName", value)} />
        <ModalFormField label="提交人手机号" value={form.submitterPhone} onChange={(value) => onChange("submitterPhone", value)} />
      </ModalFormSection>

      <ModalFormSection title="业务资料">
        <ModalFormField label="关联WiFi数据ID" value={form.wifiDataId} onChange={(value) => onChange("wifiDataId", value)} />
        <WifiSummaryPanel summary={wifiSummary} />
        <ModalFormField label="预约套餐备注" value={form.appointmentPackageRemark} onChange={(value) => onChange("appointmentPackageRemark", value)} textarea wide />
        <ModalFormField label="补充信息" value={form.supplementaryInfo} onChange={(value) => onChange("supplementaryInfo", value)} textarea wide />
        <ModalFormField label="新增客户意向" value={form.newCustomerIntent} onChange={(value) => onChange("newCustomerIntent", value)} textarea wide />
      </ModalFormSection>

      <ModalFormSection title="附件路径">
        <ModalAttachmentPathField
          icon="image"
          label="现场照片路径"
          value={form.appImgPath}
          onChange={(value) => onChange("appImgPath", value)}
        />
        <ModalAttachmentPathField
          icon="document"
          label="问查算比单路径"
          value={form.inquiryComparisonPath}
          onChange={(value) => onChange("inquiryComparisonPath", value)}
        />
      </ModalFormSection>
      <ModalFormFooter>
        <button className="form-data-button form-data-button--neutral" disabled={busy} onClick={onCancel} type="button">
          取消
        </button>
        <button className="form-data-button form-data-button--primary" disabled={busy} type="submit">
          {busy ? "处理中..." : mode === "create" ? "确认新建" : "保存修改"}
        </button>
      </ModalFormFooter>
    </ModalForm>
  );
}

function WifiSummaryPanel({ summary }: { summary?: WifiDataSummaryState }) {
  if (!summary) {
    return (
      <div className="ckxs-wifi-summary-panel">
        <span className="ckxs-wifi-summary-panel__empty">输入关联 WiFi 数据 ID 后显示绑定任务数据</span>
      </div>
    );
  }

  if (summary.status === "loading") {
    return (
      <div className="ckxs-wifi-summary-panel">
        <span className="ckxs-wifi-summary-panel__empty">正在加载 WiFi 任务数据...</span>
      </div>
    );
  }

  if (summary.status === "error") {
    return (
      <div className="ckxs-wifi-summary-panel is-error">
        <span className="ckxs-wifi-summary-panel__empty">{summary.message}</span>
      </div>
    );
  }

  const { data } = summary;
  return (
    <div className="ckxs-wifi-summary-panel" aria-label="绑定WiFi任务数据">
      <WifiSummaryItem label="经纬度" value={formatCoordinate(data.longitude, data.latitude)} />
      <WifiSummaryItem label="运营商" value={data.wifiOperator} />
      <WifiSummaryItem label="区县/服务中心" value={data.serviceArea} />
      <WifiSummaryItem label="Village ID" value={data.villageId} />
    </div>
  );
}

function WifiSummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <span className="ckxs-wifi-summary-panel__item">
      <em>{label}</em>
      <strong>{value}</strong>
    </span>
  );
}

function formatCoordinate(longitude: number | null, latitude: number | null): string {
  if (longitude === null || latitude === null) return "-";
  return `${longitude}, ${latitude}`;
}
