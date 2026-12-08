/**
 * PermissionManagement/navigation.ts — SC 前端导航权限映射
 *
 * 定义 SC 管理台每个页面与后端授权 schema 中 tab_key / forms 的对应关系。
 * 新增业务模块时，在此文件中添加对应条目即可接入权限体系。
 *
 * 后端 schema 来源：config/menu_registry.py 的 MENU 列表（tab_key + forms）。
 */

import type { NavigationKey } from "../../common/Layout";
import {
  COLLECTION_FORM_KEYS,
  DATA_REPORT_FORM_KEYS,
  THIRD_LEVEL_FORM_NAMES,
} from "../../common/Layout/dataReportNav";

/** 单个导航项的权限配置 */
export type ScNavPermissionItem = {
  /** NavigationKey，对应 AppShell/SideNav 中的页面标识 */
  navKey: NavigationKey;
  /** 菜单显示名称 */
  name: string;
  /** 后端授权 schema 中的 tab_key */
  tabKey: string;
  /** 后端授权 schema 中的 form_key 列表（用于细粒度操作权限） */
  formKeys: string[];
};

/** 表单权限标识对应的中文名称 */
export const FORM_NAME_MAP: Record<string, string> = {
  map_form: "地图管理",
  operation_form: "运营数据",
  team_form: "团队管理",
  permission_form: "权限管理",
  app_auth_form: "应用授权",
  dept_form: "部门管理",
  org_form: "组织设置",
  config_form: "配置管理",
  user_form: "用户管理",
  // 数据报表 / 收集管理的三级选项卡名称由注册表自动派生，
  // 新增选项卡无需再改这里
  ...THIRD_LEVEL_FORM_NAMES,
};

/** SC 管理台全部导航项的权限映射 */
export const SC_NAV_PERMISSION_MAP: ScNavPermissionItem[] = [
  {
    navKey: "mapManagement",
    name: "地图管理",
    tabKey: "map_management",
    formKeys: ["map_form"],
  },
  {
    navKey: "operationData",
    name: "运营数据",
    tabKey: "operation_data",
    formKeys: ["operation_form"],
  },
  {
    navKey: "dataReports",
    name: "数据报表",
    tabKey: "data_reports",
    // 自动派生：DATA_REPORT_GROUPS 中的每个三级选项卡对应一条细粒度权限
    formKeys: DATA_REPORT_FORM_KEYS,
  },
  {
    navKey: "collectionManagement",
    name: "收集管理",
    tabKey: "collection_management",
    // 自动派生：COLLECTION_TABS 中的 4 个三级选项卡
    formKeys: COLLECTION_FORM_KEYS,
  },
  {
    navKey: "userManagement",
    name: "用户管理",
    tabKey: "users",
    formKeys: ["user_form"],
  },
  {
    navKey: "teamManagement",
    name: "团队管理",
    tabKey: "team_management",
    formKeys: ["team_form"],
  },
  {
    navKey: "permissionManagement",
    name: "权限管理",
    tabKey: "permission_management",
    formKeys: ["permission_form"],
  },
  {
    navKey: "appAuthorization",
    name: "应用授权",
    tabKey: "apps",
    formKeys: ["app_auth_form"],
  },
  {
    navKey: "departmentManagement",
    name: "部门管理",
    tabKey: "departments",
    formKeys: ["dept_form"],
  },
  {
    navKey: "organizationManagement",
    name: "组织设置",
    tabKey: "organization_management",
    formKeys: ["org_form"],
  },
  {
    navKey: "configManagement",
    name: "配置管理",
    tabKey: "settings",
    formKeys: ["config_form"],
  },
];

/** 快速查找：NavigationKey → tabKey */
export const NAV_KEY_TO_TAB_KEY: Record<string, string> = Object.fromEntries(
  SC_NAV_PERMISSION_MAP.map((item) => [item.navKey, item.tabKey]),
);

/** 快速查找：tabKey → NavigationKey */
export const TAB_KEY_TO_NAV_KEY: Record<string, NavigationKey> = Object.fromEntries(
  SC_NAV_PERMISSION_MAP.map((item) => [item.tabKey, item.navKey]),
);

/**
 * 根据当前用户可访问的 tab 列表，返回第一个可访问的 NavigationKey。
 * 若全部无权限则返回 "mapManagement"。
 */
export function getFirstAccessibleNavKey(tabPermissions: string[]): NavigationKey {
  const allowed = new Set(tabPermissions);
  for (const item of SC_NAV_PERMISSION_MAP) {
    if (allowed.has(item.tabKey)) return item.navKey;
  }
  return "mapManagement";
}

/** 表单操作类型 */
export type FormAction = "query" | "create" | "edit" | "delete" | "export" | "import" | "reset_password";

/** 所有表单操作的定义（显示名 + 描述） */
export const FORM_ACTIONS: Array<{ key: FormAction; label: string; desc: string }> = [
  { key: "query", label: "查询权限", desc: "允许查看数据列表及详情" },
  { key: "create", label: "新增权限", desc: "允许创建并提交新数据" },
  { key: "edit", label: "修改权限", desc: "允许编辑及执行高危操作" },
  { key: "delete", label: "删除权限", desc: "允许执行数据删除操作" },
];

/** 用户管理表单额外支持的操作 */
export const USER_FORM_ACTIONS: Array<{ key: FormAction; label: string; desc: string }> = [
  ...FORM_ACTIONS,
  { key: "export", label: "导出权限", desc: "允许将数据导出为文件" },
  { key: "import", label: "导入权限", desc: "允许从文件批量导入数据" },
  { key: "reset_password", label: "重置密码权限", desc: "允许重置用户登录密码" },
];

/** 根据 formKey 返回对应的操作列表 */
export function getFormActions(formKey: string): Array<{ key: FormAction; label: string; desc: string }> {
  if (formKey === "user_form") return USER_FORM_ACTIONS;
  return FORM_ACTIONS;
}
