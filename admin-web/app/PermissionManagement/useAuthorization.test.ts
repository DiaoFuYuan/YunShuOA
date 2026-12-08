import { describe, expect, it } from "vitest";
import {
  findUnexpectedTabPermissionChanges,
  mergeAuthorizationSchema,
  normalizeAuthorizationPermissions,
} from "./useAuthorization";

describe("authorization schema fallback", () => {
  it("fills all data report forms when the backend tab has no forms", () => {
    const schema = mergeAuthorizationSchema([
      {
        tabKey: "data_reports",
        tabName: "数据报表",
        forms: [],
      },
    ]);
    const dataReports = schema.find((tab) => tab.tabKey === "data_reports");

    expect(dataReports?.forms).toEqual([
      { formKey: "sc_ckxs_form", formName: "场景化触客蓄水" },
      { formKey: "sc_qjgl_form", formName: "场景化弃降管理" },
      { formKey: "sc_xcbj_form", formName: "场景化现场办结" },
      { formKey: "sc_non_scenario_ckxs_form", formName: "非场景化触客蓄水" },
      { formKey: "sc_non_scenario_qjgl_form", formName: "非场景化弃降管理" },
    ]);
  });

  it("preserves backend names and supplements missing forms", () => {
    const schema = mergeAuthorizationSchema([
      {
        tabKey: "data_reports",
        tabName: "业务数据报表",
        forms: [
          {
            formKey: "sc_ckxs_form",
            formName: "后端触客蓄水",
          },
        ],
      },
    ]);
    const dataReports = schema.find((tab) => tab.tabKey === "data_reports");

    expect(dataReports).toEqual({
      tabKey: "data_reports",
      tabName: "业务数据报表",
      forms: [
        { formKey: "sc_ckxs_form", formName: "后端触客蓄水" },
        { formKey: "sc_qjgl_form", formName: "场景化弃降管理" },
        { formKey: "sc_xcbj_form", formName: "场景化现场办结" },
        { formKey: "sc_non_scenario_ckxs_form", formName: "非场景化触客蓄水" },
        { formKey: "sc_non_scenario_qjgl_form", formName: "非场景化弃降管理" },
      ],
    });
  });
});

describe("authorization permission normalization", () => {
  it("treats numeric zero returned by the backend as enabled", () => {
    const permissions = normalizeAuthorizationPermissions([{
      identity_key: "super_admin",
      permission_type: "tab",
      resource_key: "apps",
      resource_name: "应用授权",
      action: "access",
      status: 0 as unknown as "0",
    }]);

    expect(permissions[0].status).toBe("0");
  });

  it("keeps one deterministic latest record when the backend returns duplicates", () => {
    const permissions = normalizeAuthorizationPermissions([
      {
        permission_id: 11,
        identity_key: "market_admin",
        permission_type: "tab",
        resource_key: "apps",
        resource_name: "应用授权",
        action: "access",
        status: "0",
        update_time: "2026-08-04T10:00:00+08:00",
      },
      {
        permission_id: 12,
        identity_key: "market_admin",
        permission_type: "tab",
        resource_key: "apps",
        resource_name: "应用授权",
        action: "access",
        status: "1",
        update_time: "2026-08-04T10:01:00+08:00",
      },
    ]);

    expect(permissions).toHaveLength(1);
    expect(permissions[0]).toMatchObject({ permission_id: 12, status: "1" });
  });
});

describe("authorization tab save verification", () => {
  it("reports when saving one tab changes another tab", () => {
    const permission = (
      resourceKey: string,
      status: "0" | "1",
    ) => ({
      identity_key: "market_admin",
      permission_type: "tab" as const,
      resource_key: resourceKey,
      resource_name: resourceKey,
      action: "access",
      status,
    });

    const changed = findUnexpectedTabPermissionChanges(
      [permission("permission_management", "0"), permission("apps", "0")],
      [permission("permission_management", "1"), permission("apps", "1")],
      "permission_management",
    );

    expect(changed).toEqual(["apps"]);
  });

  it("ignores backend-internal menu keys outside the public tab contract", () => {
    const permission = (
      resourceKey: string,
      status: "0" | "1",
    ) => ({
      identity_key: "market_admin",
      permission_type: "tab" as const,
      resource_key: resourceKey,
      resource_name: resourceKey,
      action: "access",
      status,
    });

    const changed = findUnexpectedTabPermissionChanges(
      [permission("permission_management", "0"), permission("sc_config", "0")],
      [permission("permission_management", "1"), permission("sc_config", "1")],
      "permission_management",
      new Set(["permission_management", "apps", "organization_management", "settings"]),
    );

    expect(changed).toEqual([]);
  });
});
