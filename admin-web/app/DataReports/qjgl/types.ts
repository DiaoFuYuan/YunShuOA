export type QjglFormMode = "create" | "edit";

export type QjglFormState = {
  workOrderNo: string;
  localNumber: string;
  submitterName: string;
  submitterPhone: string;
  remoteNumber: string;
  remoteAttribution: string;
  handlingEntity: string;
  customerName: string;
  idNumber: string;
  address: string;
  gender: string;
  ethnicity: string;
  workOrderStatus: string;
  videoPathText: string;
  imagePathsText: string;
  supplementaryInfo: string;
  newCustomerIntent: string;
  resourcePrimary: string;
  resourceSecondary: string;
  resourceTertiary: string;
  wifiDataId: string;
  wifiOperator: string;
  longitude: string;
  latitude: string;
  gridId: string;
  microGridId: string;
};

export const EMPTY_QJGL_FORM: QjglFormState = {
  workOrderNo: "",
  localNumber: "",
  submitterName: "",
  submitterPhone: "",
  remoteNumber: "",
  remoteAttribution: "",
  handlingEntity: "",
  customerName: "",
  idNumber: "",
  address: "",
  gender: "",
  ethnicity: "",
  workOrderStatus: "待处理",
  videoPathText: "",
  imagePathsText: "",
  supplementaryInfo: "",
  newCustomerIntent: "",
  resourcePrimary: "",
  resourceSecondary: "",
  resourceTertiary: "",
  wifiDataId: "",
  wifiOperator: "",
  longitude: "",
  latitude: "",
  gridId: "",
  microGridId: "",
};
