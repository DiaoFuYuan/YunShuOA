/**
 * dataReportNav.ts — 「数据报表 / 收集管理」三级选项卡的单一数据源
 *
 * WHY
 * ----
 * 侧边栏（SideNav）与身份授权页（PermissionManagement）都需要这份三级选项卡列表。
 * 以前侧边栏写一份、权限页再手写一份 formKeys，新增选项卡时容易漏改，
 * 导致权限页缺少对应项或出现早已不存在的项。
 *
 * 这里集中定义一次：新增三级选项卡只需在此追加一条（并带上后端注册的 formKey），
 * 侧边栏与细粒度权限页都会自动跟着变化。
 *
 * formKey 需与后端 `config/menu_registry.py` 的 `SYSTEM_FORM_TAB_MAP` 保持一致。
 */

import type { IconName } from "../Icon";

/** 数据报表三级选项卡 key（与侧边栏选中态一致） */
export type DataReportTabKey =
  | "scenarioCkxs"
  | "scenarioAbandon"
  | "scenarioOnsite"
  | "nonScenarioCkxs"
  | "nonScenarioAbandon";

/** 收集管理三级选项卡 key */
export type CollectionTabKey = "ljsj" | "propaganda" | "handling" | "violation";

/** 三级选项卡定义 */
export type ThirdLevelTab<K extends string = string> = {
  /** 侧边栏选中项 key */
  key: K;
  /** 侧边栏显示名 */
  label: string;
  icon: IconName;
  /** 身份授权页「细粒度操作权限」对应的 form_key */
  formKey: string;
};

/** 数据报表下的分组（场景化 / 非场景化） */
export type DataReportGroup = {
  key: "scenario" | "nonScenario";
  label: string;
  icon: IconName;
  children: Array<ThirdLevelTab<DataReportTabKey>>;
};

/** 数据报表 → 场景化 / 非场景化 及其三级选项卡 */
export const DATA_REPORT_GROUPS: DataReportGroup[] = [
  {
    key: "scenario",
    label: "场景化",
    icon: "briefcase",
    children: [
      { key: "scenarioCkxs", label: "触客蓄水", icon: "userSearch", formKey: "sc_ckxs_form" },
      { key: "scenarioAbandon", label: "弃降管理", icon: "trendingDown", formKey: "sc_qjgl_form" },
      { key: "scenarioOnsite", label: "现场办结", icon: "check", formKey: "sc_xcbj_form" },
    ],
  },
  {
    key: "nonScenario",
    label: "非场景化",
    icon: "order",
    children: [
      {
        key: "nonScenarioCkxs",
        label: "触客蓄水",
        icon: "userSearch",
        formKey: "sc_non_scenario_ckxs_form",
      },
      {
        key: "nonScenarioAbandon",
        label: "弃降管理",
        icon: "trendingDown",
        formKey: "sc_non_scenario_qjgl_form",
      },
    ],
  },
];

/** 收集管理 → 蓝军收集 / 三类取证 */
export const COLLECTION_TABS: Array<ThirdLevelTab<CollectionTabKey>> = [
  { key: "ljsj", label: "蓝军收集", icon: "report", formKey: "sc_ljsj_form" },
  { key: "propaganda", label: "宣传取证", icon: "bell", formKey: "sc_qzsj_propaganda_form" },
  { key: "handling", label: "办理取证", icon: "onsite", formKey: "sc_qzsj_handling_form" },
  { key: "violation", label: "违规取证", icon: "warningTriangle", formKey: "sc_qzsj_violation_form" },
];

/** 数据报表 tab 下的全部三级选项卡（自动派生，供权限页使用） */
export const DATA_REPORT_THIRD_LEVEL_TABS: Array<
  ThirdLevelTab<DataReportTabKey> & { formName: string }
> = DATA_REPORT_GROUPS.flatMap((group) =>
    group.children.map((child) => ({
      ...child,
      // 权限项名称带上分组前缀，避免「场景化 / 非场景化」同名子项难以区分
      formName: `${group.label}${child.label}`,
    })),
  );

/** 收集管理 tab 下的全部三级选项卡（自动派生，供权限页使用） */
export const COLLECTION_THIRD_LEVEL_TABS: Array<
  ThirdLevelTab<CollectionTabKey> & { formName: string }
> = COLLECTION_TABS.map((tab) => ({ ...tab, formName: tab.label }));

/** 所有三级选项卡的 formKey（顺序即权限页展示顺序） */
export const DATA_REPORT_FORM_KEYS = DATA_REPORT_THIRD_LEVEL_TABS.map((tab) => tab.formKey);
export const COLLECTION_FORM_KEYS = COLLECTION_THIRD_LEVEL_TABS.map((tab) => tab.formKey);

/** formKey → 权限页显示名 */
export const THIRD_LEVEL_FORM_NAMES: Record<string, string> = Object.fromEntries(
  [...DATA_REPORT_THIRD_LEVEL_TABS, ...COLLECTION_THIRD_LEVEL_TABS].map((tab) => [
    tab.formKey,
    tab.formName,
  ]),
);

/**
 * form_key → 已启用的 action 列表（后端 my-access 的 forms 字段）。
 * 值为 undefined 表示权限未加载，此时不做过滤（保持旧行为，避免菜单闪空）。
 */
export type FormPermissionMap = Record<string, string[]>;

/**
 * 三级选项卡是否应显示在侧边栏。
 *
 * WHY: 「身份授权管理」为每个三级选项卡提供了启用开关，关闭后该选项卡不应出现在
 * 侧边栏。判定依据是后端 my-access 里该 form 是否存在任一已启用操作，
 * 与权限页的开关状态同源，不需要额外维护一份「可见性」字段。
 */
export function isThirdLevelTabVisible(
  formKey: string,
  formPermissions?: FormPermissionMap | null,
): boolean {
  // 未加载权限（undefined/null）时不过滤，避免菜单整体消失
  if (!formPermissions) return true;
  const actions = formPermissions[formKey];
  return Array.isArray(actions) && actions.length > 0;
}

/** 按开关状态过滤数据报表明细分组（空分组自动隐藏） */
export function filterDataReportGroups(
  formPermissions?: FormPermissionMap | null,
): DataReportGroup[] {
  if (!formPermissions) return DATA_REPORT_GROUPS;
  return DATA_REPORT_GROUPS.map((group) => ({
    ...group,
    children: group.children.filter((child) =>
      isThirdLevelTabVisible(child.formKey, formPermissions),
    ),
  })).filter((group) => group.children.length > 0);
}

/** 按开关状态过滤收集管理三级选项卡 */
export function filterCollectionTabs(
  formPermissions?: FormPermissionMap | null,
): Array<ThirdLevelTab<CollectionTabKey>> {
  if (!formPermissions) return COLLECTION_TABS;
  return COLLECTION_TABS.filter((tab) =>
    isThirdLevelTabVisible(tab.formKey, formPermissions),
  );
}

/** 数据报表当前可见的三级选项卡 key（用于切换激活项兜底） */
export function getVisibleDataReportTabKeys(
  formPermissions?: FormPermissionMap | null,
): DataReportTabKey[] {
  return filterDataReportGroups(formPermissions).flatMap((group) =>
    group.children.map((child) => child.key),
  );
}

/** 收集管理当前可见的三级选项卡 key */
export function getVisibleCollectionTabKeys(
  formPermissions?: FormPermissionMap | null,
): CollectionTabKey[] {
  return filterCollectionTabs(formPermissions).map((tab) => tab.key);
}
