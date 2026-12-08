import type { QjglPayload } from "../../Api/QjglApi";
import { hasFile, optionalFormValue, parseNullableNumber } from "../shared";
import type { QjglFormState } from "./types";

export function buildQjglPayload(form: QjglFormState): QjglPayload {
  return {
    work_order_no: optionalFormValue(form.workOrderNo),
    local_number: optionalFormValue(form.localNumber),
    submitter_name: optionalFormValue(form.submitterName),
    submitter_phone: optionalFormValue(form.submitterPhone),
    remote_number: optionalFormValue(form.remoteNumber),
    remote_attribution: optionalFormValue(form.remoteAttribution),
    handling_entity: optionalFormValue(form.handlingEntity),
    customer_name: optionalFormValue(form.customerName),
    id_number: optionalFormValue(form.idNumber),
    address: optionalFormValue(form.address),
    gender: optionalFormValue(form.gender),
    ethnicity: optionalFormValue(form.ethnicity),
    work_order_status: optionalFormValue(form.workOrderStatus) ?? "待处理",
    // 现场视频为单值路径；留空时不提交，避免把已有视频清空
    ...(optionalFormValue(form.videoPathText)
      ? { video_path: form.videoPathText.trim() }
      : {}),
    image_paths: JSON.stringify(parseQjglImagePaths(form.imagePathsText)),
    supplementary_info: optionalFormValue(form.supplementaryInfo),
    new_customer_intent: optionalFormValue(form.newCustomerIntent),
    // 打标资源为选填；显式传空串以便管理端能将已有值清空
    resource_primary: form.resourcePrimary.trim(),
    resource_secondary: form.resourceSecondary.trim(),
    resource_tertiary: form.resourceTertiary.trim(),
    wifi_data_id: parseNullableNumber(form.wifiDataId),
  };
}

export function parseQjglImagePaths(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item)).filter(hasFile);
    }
  } catch {
    // Users can paste one path per line or comma-separated paths.
  }
  return trimmed.split(/[\n,]+/).map((item) => item.trim()).filter(hasFile);
}
