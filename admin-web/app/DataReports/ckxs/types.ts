export type CkxsFormMode = "create" | "edit";

export type CkxsFormState = {
  workOrderNo: string;
  contactName: string;
  contactPhone: string;
  contactAddress: string;
  unitDoorNumber: string;
  numberAttribution: string;
  packageTier: string;
  actualConsumption: string;
  broadbandMemberCount: string;
  nextAppointmentTime: string;
  appointmentPackageRemark: string;
  appImgPath: string;
  inquiryComparisonPath: string;
  supplementaryInfo: string;
  newCustomerIntent: string;
  workOrderStatus: string;
  submitterName: string;
  submitterPhone: string;
  wifiDataId: string;
  wifiOperator: string;
  longitude: string;
  latitude: string;
  gridId: string;
  microGridId: string;
};

export const EMPTY_CKXS_FORM: CkxsFormState = {
  workOrderNo: "",
  contactName: "",
  contactPhone: "",
  contactAddress: "",
  unitDoorNumber: "",
  numberAttribution: "",
  packageTier: "",
  actualConsumption: "",
  broadbandMemberCount: "",
  nextAppointmentTime: "",
  appointmentPackageRemark: "",
  appImgPath: "",
  inquiryComparisonPath: "",
  supplementaryInfo: "",
  newCustomerIntent: "",
  workOrderStatus: "待处理",
  submitterName: "",
  submitterPhone: "",
  wifiDataId: "",
  wifiOperator: "",
  longitude: "",
  latitude: "",
  gridId: "",
  microGridId: "",
};
