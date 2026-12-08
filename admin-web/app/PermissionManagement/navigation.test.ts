import { describe, expect, it } from "vitest";
import { FORM_NAME_MAP, SC_NAV_PERMISSION_MAP, getFormActions } from "./navigation";

describe("permission navigation schema", () => {
  it("maps data reports to the third-level tab permissions", () => {
    const dataReports = SC_NAV_PERMISSION_MAP.find(
      (item) => item.navKey === "dataReports",
    );

    expect(dataReports?.formKeys).toEqual([
      "sc_ckxs_form",
      "sc_qjgl_form",
      "sc_xcbj_form",
      "sc_non_scenario_ckxs_form",
      "sc_non_scenario_qjgl_form",
    ]);
  });

  it("provides a display name for every fallback form", () => {
    const formKeys = SC_NAV_PERMISSION_MAP.flatMap((item) => item.formKeys);

    expect(formKeys.filter((formKey) => !FORM_NAME_MAP[formKey])).toEqual([]);
  });

  it("registers user management and its extended actions", () => {
    const userManagement = SC_NAV_PERMISSION_MAP.find(
      (item) => item.navKey === "userManagement",
    );

    expect(userManagement).toMatchObject({
      tabKey: "users",
      formKeys: ["user_form"],
    });
    expect(getFormActions("user_form").map((item) => item.key)).toEqual([
      "query",
      "create",
      "edit",
      "delete",
      "export",
      "import",
      "reset_password",
    ]);
  });

  it("uses the backend registered tab key for application authorization", () => {
    const appAuthorization = SC_NAV_PERMISSION_MAP.find(
      (item) => item.navKey === "appAuthorization",
    );

    expect(appAuthorization).toMatchObject({
      tabKey: "apps",
      formKeys: ["app_auth_form"],
    });
  });

  it("uses the backend registered tab key for authorization management", () => {
    const permissionManagement = SC_NAV_PERMISSION_MAP.find(
      (item) => item.navKey === "permissionManagement",
    );

    expect(permissionManagement).toMatchObject({
      tabKey: "permission_management",
      formKeys: ["permission_form"],
    });
  });

  it("maps configuration management to the schema tab containing config_form", () => {
    const configManagement = SC_NAV_PERMISSION_MAP.find(
      (item) => item.navKey === "configManagement",
    );

    expect(configManagement).toMatchObject({
      tabKey: "settings",
      formKeys: ["config_form"],
    });
  });
});
