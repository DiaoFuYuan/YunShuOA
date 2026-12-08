export type OnsiteFormState = {
  customerName: string;
  phoneNumber: string;
  wifiDataId: string;
  siteAddress: string;
};

export const EMPTY_ONSITE_FORM: OnsiteFormState = {
  customerName: "",
  phoneNumber: "",
  wifiDataId: "",
  siteAddress: "",
};
