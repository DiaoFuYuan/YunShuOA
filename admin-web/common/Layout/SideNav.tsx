import { useEffect, useState } from "react";
import { Icon, type IconName } from "../Icon";
import { classNames } from "../../utils/className";
import {
  COLLECTION_TABS,
  DATA_REPORT_GROUPS,
  filterCollectionTabs,
  filterDataReportGroups,
  type CollectionTabKey,
  type DataReportTabKey,
  type FormPermissionMap,
} from "./dataReportNav";

type NavItem = {
  key: NavigationKey;
  label: string;
  icon: IconName;
  tabKey: string;
};

export type DataReportTab = DataReportTabKey;
export type UserManagementTab = "owned" | "thirdParty";

/** 数据报表 → 收集管理 下的子选项：蓝军收集 + 三类取证各自独立入口 */
export type CollectionTab = CollectionTabKey;

export type NavigationKey =
  | "mapManagement"
  | "operationData"
  | "dataReports"
  | "collectionManagement"
  | "userManagement"
  | "teamManagement"
  | "permissionManagement"
  | "appAuthorization"
  | "departmentManagement"
  | "organizationManagement"
  | "configManagement";

/** NavigationKey → 后端授权 tab_key 映射 */
export const NAV_TAB_KEY_MAP: Record<NavigationKey, string> = {
  mapManagement: "map_management",
  operationData: "operation_data",
  dataReports: "data_reports",
  collectionManagement: "collection_management",
  userManagement: "users",
  teamManagement: "team_management",
  permissionManagement: "permission_management",
  appAuthorization: "apps",
  departmentManagement: "department_management",
  organizationManagement: "organization_management",
  configManagement: "settings",
};

export function hasNavigationAccess(
  page: NavigationKey,
  tabPermissions?: string[] | null,
): boolean {
  if (!tabPermissions || tabPermissions.length === 0) return true;
  // 部门管理对所有管理员开放，不依赖后端细粒度授权
  if (page === "departmentManagement") return true;
  return tabPermissions.includes(NAV_TAB_KEY_MAP[page]);
}

const ALL_NAV_ITEMS: NavItem[] = [
  { key: "mapManagement", label: "地图管理", icon: "mapPinned", tabKey: "map_management" },
  { key: "operationData", label: "运营数据", icon: "combinedChart", tabKey: "operation_data" },
  { key: "dataReports", label: "数据报表", icon: "report", tabKey: "data_reports" },
  { key: "userManagement", label: "用户管理", icon: "userSettings", tabKey: "users" },
  { key: "teamManagement", label: "团队管理", icon: "usersRound", tabKey: "team_management" },
  { key: "permissionManagement", label: "权限管理", icon: "shieldCheck", tabKey: "permission_management" },
  { key: "appAuthorization", label: "应用授权", icon: "apps", tabKey: "apps" },
  { key: "departmentManagement", label: "部门管理", icon: "org", tabKey: "department_management" },
  { key: "organizationManagement", label: "组织设置", icon: "network", tabKey: "organization_management" },
  { key: "configManagement", label: "配置管理", icon: "settings", tabKey: "settings" },
];

type DataReportGroupKey = "scenario" | "nonScenario";

const userManagementTabs: Array<{ key: UserManagementTab; label: string; icon: IconName }> = [
  { key: "owned", label: "自有人员", icon: "userCheck" },
  { key: "thirdParty", label: "三方人员", icon: "userHire" },
];

type SideNavProps = {
  activePage: NavigationKey;
  activeCollectionTab: CollectionTab;
  activeDataReportTab: DataReportTab;
  activeUserManagementTab: UserManagementTab;
  onPageChange: (page: NavigationKey) => void;
  onCollectionTabChange: (tab: CollectionTab) => void;
  onDataReportTabChange: (tab: DataReportTab) => void;
  onUserManagementTabChange: (tab: UserManagementTab) => void;
  /** 当前用户有权限的 tab_key 列表，用于过滤菜单项。未传时显示全部。 */
  tabPermissions?: string[];
  /**
   * form_key → 已启用的 action 列表，用于控制三级选项卡是否出现在侧边栏。
   * 未传（权限未加载）时显示全部三级选项卡。
   */
  formPermissions?: FormPermissionMap | null;
};

export function SideNav({
  activePage,
  activeCollectionTab,
  activeDataReportTab,
  activeUserManagementTab,
  onPageChange,
  onCollectionTabChange,
  onDataReportTabChange,
  onUserManagementTabChange,
  tabPermissions,
  formPermissions,
}: SideNavProps) {
  const [isDataReportsExpanded, setIsDataReportsExpanded] = useState(
    activePage === "dataReports" || activePage === "collectionManagement",
  );
  const [isUserManagementExpanded, setIsUserManagementExpanded] = useState(activePage === "userManagement");
  // 数据报表下分组标题容器（场景化工单/非场景化工单/收集管理）的展开状态
  const [expandedDataReportContainers, setExpandedDataReportContainers] = useState<Record<string, boolean>>({
    scenario: activeDataReportTab.startsWith("scenario"),
    nonScenario: activeDataReportTab.startsWith("nonScenario"),
    collection: activePage === "collectionManagement",
  });

  useEffect(() => {
    if (activePage === "dataReports") setIsDataReportsExpanded(true);
    if (activePage === "collectionManagement") {
      setIsDataReportsExpanded(true);
      setExpandedDataReportContainers((state) => ({ ...state, collection: true }));
    }
    if (activePage === "userManagement") setIsUserManagementExpanded(true);
  }, [activePage]);

  useEffect(() => {
    if (activeDataReportTab.startsWith("scenario")) {
      setExpandedDataReportContainers((state) => ({ ...state, scenario: true }));
    }
    if (activeDataReportTab.startsWith("nonScenario")) {
      setExpandedDataReportContainers((state) => ({ ...state, nonScenario: true }));
    }
  }, [activeDataReportTab]);

  function handlePageClick(page: NavigationKey) {
    if (page === "dataReports") {
      if (activePage === page) {
        setIsDataReportsExpanded((expanded) => !expanded);
      } else {
        setIsDataReportsExpanded(true);
        onPageChange(page);
      }
      return;
    }

    if (page === "userManagement") {
      if (activePage === page) {
        setIsUserManagementExpanded((expanded) => !expanded);
      } else {
        setIsUserManagementExpanded(true);
        onPageChange(page);
      }
      return;
    }

    onPageChange(page);
  }

  // 根据权限过滤菜单项：未传 tabPermissions 或权限未加载时显示全部
  const navItems: NavItem[] = tabPermissions
    ? ALL_NAV_ITEMS.filter((item) => hasNavigationAccess(item.key, tabPermissions))
    : ALL_NAV_ITEMS;

  // 三级选项卡按「身份授权管理」的启用开关过滤；开关全关时对应分组自动隐藏
  const visibleDataReportTabs = filterDataReportGroups(formPermissions);
  const visibleCollectionTabs = filterCollectionTabs(formPermissions);

  // 收集管理挂在数据报表下，是否可见取决于 collection_management 权限
  const showCollectionGroup = hasNavigationAccess("collectionManagement", tabPermissions);
  // 选中互斥：只有处于"数据报表"页时，场景化/非场景化及其子项才参与选中态
  const isDataReportsPage = activePage === "dataReports";
  const isCollectionPage = activePage === "collectionManagement";

  return (
    <aside className="side-nav">
      <nav className="side-nav__menu">
        {navItems.map((item) => {
          const hasSubmenu = item.key === "dataReports" || item.key === "userManagement";
          // 选中互斥：只有叶子项（无子菜单的页面）才使用 is-active，
          // 含子菜单的顶级项改用 is-ancestor（仅表示"其下某项被选中"）
          const isActive = item.key === activePage && !hasSubmenu;
          const isAncestor =
            hasSubmenu
            && (
              item.key === activePage
              // 收集管理挂载在数据报表下，此时数据报表作为祖先标记
              || (item.key === "dataReports" && activePage === "collectionManagement")
            );
          const isExpanded = item.key === "dataReports"
            ? isDataReportsExpanded
            : item.key === "userManagement"
              ? isUserManagementExpanded
              : false;
          const hasOpenSubmenu = item.key === "dataReports" && isExpanded;
          const hasOpenUserSubmenu = item.key === "userManagement" && isExpanded;

          return (
            <div className="side-nav__group" key={item.key}>
              <button
                aria-expanded={hasSubmenu ? isExpanded : undefined}
                className={classNames(
                  "side-nav__item",
                  isActive && "is-active",
                  isAncestor && "is-ancestor",
                )}
                onClick={() => handlePageClick(item.key)}
                type="button"
              >
                <Icon name={item.icon} />
                <span className="side-nav__item-label">{item.label}</span>
                {hasSubmenu && (
                  <Icon
                    aria-hidden="true"
                    className={classNames(
                      "side-nav__collapse-icon",
                      isExpanded && "is-expanded",
                    )}
                    name="chevron"
                    size={14}
                  />
                )}
              </button>

              {hasOpenSubmenu && (
                <div
                  className="side-nav__sub-menu side-nav__sub-menu--flat"
                  role="tablist"
                  aria-label="数据报表子选项"
                >
                    {visibleDataReportTabs.map((tab) => {
                    const isExpanded = !!expandedDataReportContainers[tab.key];
                    const childTabs = tab.children ?? [];
                    const isContainerActive =
                      isDataReportsPage
                      && childTabs.some((child) => child.key === activeDataReportTab);
                    return (
                      <div key={tab.key}>
                        <button
                          aria-expanded={isExpanded}
                          className={classNames(
                            "side-nav__sub-item",
                            isContainerActive && "is-ancestor",
                          )}
                          onClick={() => {
                            onPageChange("dataReports");
                            // 点击分组标题时若当前选中项不在该分组内，
                            // 顺带选中该分组第一个子项——否则会出现"点了非场景化，
                            // 场景化仍保持选中态"的不一致。
                            if (!isContainerActive && childTabs.length > 0) {
                              onDataReportTabChange(childTabs[0].key);
                              setExpandedDataReportContainers((state) => ({
                                ...state,
                                [tab.key]: true,
                              }));
                              return;
                            }
                            setExpandedDataReportContainers((state) => ({
                              ...state,
                              [tab.key]: !state[tab.key],
                            }));
                          }}
                          role="tab"
                          type="button"
                        >
                          <Icon name={tab.icon} size={15} />
                          <span>{tab.label}</span>
                          <Icon
                            aria-hidden="true"
                            className={classNames(
                              "side-nav__collapse-icon",
                              isExpanded && "is-expanded",
                            )}
                            name="chevron"
                            size={13}
                          />
                        </button>
                        {isExpanded && (
                          <div
                            className="side-nav__sub-menu side-nav__sub-menu--nested"
                            role="tablist"
                            aria-label={`${tab.label}子选项`}
                          >
                            {childTabs.map((child) => (
                              <button
                                aria-selected={
                                  isDataReportsPage && activeDataReportTab === child.key
                                }
                                className={classNames(
                                  "side-nav__sub-item",
                                  isDataReportsPage
                                  && activeDataReportTab === child.key
                                  && "is-active",
                                )}
                                key={child.key}
                                onClick={() => {
                                  onPageChange("dataReports");
                                  onDataReportTabChange(child.key);
                                }}
                                role="tab"
                                type="button"
                              >
                                <Icon name={child.icon} size={15} />
                                <span>{child.label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* ── 收集管理：数据报表下的第三分组，挂蓝军收集 / 取证收集 ── */}
                    {showCollectionGroup && visibleCollectionTabs.length > 0 && (
                      <div>
                        <button
                          aria-expanded={!!expandedDataReportContainers.collection}
                          className={classNames(
                            "side-nav__sub-item",
                            isCollectionPage && "is-ancestor",
                          )}
                          onClick={() => {
                            onPageChange("collectionManagement");
                            setExpandedDataReportContainers((state) => ({
                              ...state,
                              collection: !state.collection,
                            }));
                          }}
                          role="tab"
                          type="button"
                        >
                          <Icon name="filter" size={15} />
                          <span>收集管理</span>
                          <Icon
                            aria-hidden="true"
                            className={classNames(
                              "side-nav__collapse-icon",
                              expandedDataReportContainers.collection && "is-expanded",
                            )}
                            name="chevron"
                            size={13}
                          />
                        </button>
                        {expandedDataReportContainers.collection && (
                          <div
                            className="side-nav__sub-menu side-nav__sub-menu--nested"
                            role="tablist"
                            aria-label="收集管理子选项"
                          >
                          {visibleCollectionTabs.map((tab) => (
                              <button
                                aria-selected={
                                  isCollectionPage && activeCollectionTab === tab.key
                                }
                                className={classNames(
                                  "side-nav__sub-item",
                                  isCollectionPage
                                  && activeCollectionTab === tab.key
                                  && "is-active",
                                )}
                                key={tab.key}
                                onClick={() => {
                                  onPageChange("collectionManagement");
                                  onCollectionTabChange(tab.key);
                                }}
                                role="tab"
                                type="button"
                              >
                                <Icon name={tab.icon} size={15} />
                                <span>{tab.label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                  )}
                </div>
              )}

              {hasOpenUserSubmenu && (
                <div
                  className="side-nav__sub-menu side-nav__sub-menu--flat"
                  role="tablist"
                  aria-label="用户管理子选项"
                >
                  {userManagementTabs.map((tab) => (
                    <button
                      aria-selected={activeUserManagementTab === tab.key}
                      className={classNames(
                        "side-nav__sub-item",
                        activePage === "userManagement"
                        && activeUserManagementTab === tab.key
                        && "is-active",
                      )}
                      key={tab.key}
                      onClick={() => {
                        onPageChange("userManagement");
                        onUserManagementTabChange(tab.key);
                      }}
                      role="tab"
                      type="button"
                    >
                      <Icon name={tab.icon} size={15} />
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      <div className="side-nav__copyright" aria-label="版权与技术联系人">
        <div>版权归属：元工作室（刁福元）</div>
        <div>技术联系人：13800000000</div>
      </div>
    </aside>
  );
}
