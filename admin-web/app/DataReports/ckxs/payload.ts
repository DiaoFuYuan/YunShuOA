import type { CkxsPayload } from "../../Api/CkxsApi";
import { optionalFormValue, parseNullableNumber } from "../shared";
import type { CkxsFormState } from "./types";

export function buildCkxsPayload(form: CkxsFormState): CkxsPayload {
  return {
    work_order_no: optionalFormValue(form.workOrderNo),
    contact_name: optionalFormValue(form.contactName),
    contact_phone: optionalFormValue(form.contactPhone),
    contact_address: optionalFormValue(form.contactAddress),
    unit_door_number: optionalFormValue(form.unitDoorNumber),
    number_attribution: optionalFormValue(form.numberAttribution),
    package_tier: optionalFormValue(form.packageTier),
    actual_consumption: optionalFormValue(form.actualConsumption),
    broadband_member_count: optionalFormValue(form.broadbandMemberCount),
    next_appointment_time: optionalFormValue(form.nextAppointmentTime),
    appointment_package_remark: optionalFormValue(form.appointmentPackageRemark),
    app_imgs_path: optionalFormValue(form.appImgPath),
    inquiry_comparison_path: optionalFormValue(form.inquiryComparisonPath),
    supplementary_info: optionalFormValue(form.supplementaryInfo),
    new_customer_intent: optionalFormValue(form.newCustomerIntent),
    work_order_status: optionalFormValue(form.workOrderStatus) ?? "待处理",
    submitter_name: optionalFormValue(form.submitterName),
    submitter_phone: optionalFormValue(form.submitterPhone),
    wifi_data_id: parseNullableNumber(form.wifiDataId),
  };
}
