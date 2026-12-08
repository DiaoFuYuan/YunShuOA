import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Layout, type CollectionTab, type DataReportTab, type NavigationKey, type UserManagementTab } from "../../common/Layout";
import { NAV_TAB_KEY_MAP, hasNavigationAccess } from "../../common/Layout/SideNav";
import {
  getVisibleCollectionTabKeys,
  getVisibleDataReportTabKeys,
  type FormPermissionMap,
} from "../../common/Layout/dataReportNav";
import { getInfo, logout, triggerAuthExpired } from "../Api/LoginApi";
import { getMyAuthorizationAccess, getIdentityDataScope, type MyAuthorizationAccess } from "../Api/AuthorizationApi";
import { subscribeAuthAccessUpdated } from "../Api/AuthorizationApi/accessEvents";
import { updateCurrentAdminPassword } from "../Api/UserApi";
import { subscribeMutationActivity } from "../Api/shared/ApiBaseClient";
import {
  DEFAULT_DISTRICT_MAP_ID,
  getDistrictMapCard,
} from "../MapManagement/core/DistrictMapConfig";
import { getMobileMapRequest } from "../MobileMapMode";
import { fetchCurrentUserProfile } from "../MapManagement/dispatch/CurrentUser";
import { asset } from "../../utils/assetPath";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { validateChangePassword } from "./changePassword";

const AppAuthorization = lazy(async () => ({ default: (await import("../AppAuthorization")).AppAuthorization }));
const ConfigurationManagement = lazy(async () => ({ default: (await import("../ConfigurationManagement")).ConfigurationManagement }));
const DataReports = lazy(async () => ({ default: (await import("../DataReports")).DataReports }));
const CollectionManagement = lazy(async () => ({ default: (await import("../CollectionManagement")).CollectionManagement }));
const DepartmentManagement = lazy(async () => ({ default: (await import("../DepartmentManagement")).DepartmentManagement }));
const MapManagement = lazy(async () => ({ default: (await import("../MapManagement/MapManagement")).MapManagement }));
const OperationData = lazy(async () => ({ default: (await import("../OperationData")).OperationData }));
const OrganizationManagement = lazy(async () => ({ default: (await import("../OrganizationManagement")).OrganizationManagement }));
const PermissionManagement = lazy(async () => ({ default: (await import("../PermissionManagement")).PermissionManagement }));
const TeamManagement = lazy(async () => ({ default: (await import("../TeamManagement")).TeamManagement }));
const UserManagement = lazy(async () => ({ default: (await import("../UserManagement")).UserManagement }));

const initialNotice = "系统已同步 5 个订单与 4 名骑手";

type MapWorkspaceView = "map" | "report";

type AppShellProps = {
  initialUserLoaded?: boolean;
  initialUserName?: string | null;
};

// NavigationKey ↔ URL path 映射
const PAGE_TO_PATH: Record<NavigationKey, string> = {
  mapManagement: "/dfymap",
  operationData: "/operation",
  dataReports: "/data",
  collectionManagement: "/collection",
  userManagement: "/users",
  teamManagement: "/team",
  permissionManagement: "/permission",
  appAuthorization: "/app-authorization",
  departmentManagement: "/department",
  organizationManagement: "/organization",
  configManagement: "/config",
};

const PATH_TO_PAGE: Record<string, NavigationKey> = Object.fromEntries(
  Object.entries(PAGE_TO_PATH).map(([k, v]) => [v, k as NavigationKey])
) as Record<string, NavigationKey>;

const BASE = asset("").replace(/\/$/, "") || "";

function getRoutePath(): string {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (BASE && path.startsWith(BASE)) {
    return path.slice(BASE.length) || "/";
  }
  return path;
}

function replaceRoute(path: string) {
  const search = window.location.search;
  const hash = window.location.hash;
  window.history.replaceState(null, "", `${BASE}${path}${search}${hash}`);
}

/** 从 URL 解析初始页面 */
function getPageFromUrl(): NavigationKey {
  const route = getRoutePath();
  return PATH_TO_PAGE[route] ?? "mapManagement";
}

export function AppShell({ initialUserLoaded = false, initialUserName = null }: AppShellProps) {
  const mobileMapRequest = getMobileMapRequest();
  const mobileMapParams = {
    enabled: mobileMapRequest.enabled,
    mapId: getDistrictMapCard(mobileMapRequest.mapId)?.id ?? DEFAULT_DISTRICT_MAP_ID,
  };
  const [activePage, setActivePage] = useState<NavigationKey>(getPageFromUrl);
  const [activeDataReportTab, setActiveDataReportTab] = useState<DataReportTab>("scenarioCkxs");
  const [activeCollectionTab, setActiveCollectionTab] = useState<CollectionTab>("ljsj");
  const [activeUserManagementTab, setActiveUserManagementTab] = useState<UserManagementTab>("owned");
  const [keyword, setKeyword] = useState("");
  const [notice, setNotice] = useState(initialNotice);
  const [breadcrumb, setBreadcrumb] = useState<string | null>(null);
  const [mapWorkspaceView, setMapWorkspaceView] = useState<MapWorkspaceView>("map");
  const [userName, setUserName] = useState<string | null>(initialUserName);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [isUserLoading, setIsUserLoading] = useState(!initialUserLoaded);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [changePasswordValue, setChangePasswordValue] = useState("");
  const [changePasswordConfirmValue, setChangePasswordConfirmValue] = useState("");
  const [changePasswordError, setChangePasswordError] = useState<string | null>(null);
  const [changePasswordBusy, setChangePasswordBusy] = useState(false);
  const resetDispatchRef = useRef<() => void>(() => undefined);
  const mapRefreshRef = useRef<() => Promise<void>>(async () => undefined);

  // 权限守卫状态
  const [tabPermissions, setTabPermissions] = useState<string[] | null>(null);
  // 各 form 已启用的操作；用于控制三级选项卡是否出现在侧边栏（权限页开关）
  const [formPermissions, setFormPermissions] = useState<FormPermissionMap | null>(null);
  // 权限变更计数：身份授权页保存后 +1，触发下面的权限加载 effect 重新拉取
  const [accessReloadKey, setAccessReloadKey] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  // 当前用户身份与部门（用于页面内细粒度权限控制）
  const [currentUserIdentity, setCurrentUserIdentity] = useState<string | null>(null);
  const [currentUserDepartment, setCurrentUserDepartment] = useState<string | null>(null);
  const [mutationBusy, setMutationBusy] = useState(false);

  useEffect(() => subscribeMutationActivity(setMutationBusy), []);

  // 身份授权页保存权限后重新拉取 my-access，让侧边栏三级选项卡即时跟随开关
  useEffect(
    () => subscribeAuthAccessUpdated(() => setAccessReloadKey((key) => key + 1)),
    [],
  );

  // 页面切换 → 同步 URL，同时检查权限
  const handlePageChange = useCallback((page: NavigationKey) => {
    // 权限检查：如果权限已加载且该页面的 tab 不在允许列表中，跳转到第一个可访问页面
    if (tabPermissions && tabPermissions.length > 0) {
      if (!hasNavigationAccess(page, tabPermissions)) {
        // 找到第一个有权限的页面
        const firstAllowed = Object.keys(NAV_TAB_KEY_MAP).find(
          (navKey) => hasNavigationAccess(navKey as NavigationKey, tabPermissions),
        );
        if (firstAllowed) {
          page = firstAllowed as NavigationKey;
        }
      }
    }
    setBreadcrumb(null);
    setMapWorkspaceView("map");
    setActivePage(page);
    replaceRoute(PAGE_TO_PATH[page] ?? "/home");
  }, [tabPermissions]);

  // 三级选项卡开关关闭后，若当前激活项不可见，自动切到第一个可见项，
  // 避免停留在已隐藏的页签上（例如把「场景化触客蓄水」关掉但仍停留在该页）。
  useEffect(() => {
    if (!formPermissions) return;
    const visibleDataReportTabs = getVisibleDataReportTabKeys(formPermissions);
    if (
      visibleDataReportTabs.length > 0
      && !visibleDataReportTabs.includes(activeDataReportTab)
    ) {
      setActiveDataReportTab(visibleDataReportTabs[0]);
    }
    const visibleCollectionTabs = getVisibleCollectionTabKeys(formPermissions);
    if (visibleCollectionTabs.length === 0) {
      if (activePage === "collectionManagement") handlePageChange("dataReports");
      return;
    }
    if (!visibleCollectionTabs.includes(activeCollectionTab)) {
      setActiveCollectionTab(visibleCollectionTabs[0]);
    }
  }, [
    formPermissions,
    activeDataReportTab,
    activeCollectionTab,
    activePage,
    handlePageChange,
  ]);

  // 监听浏览器前进/后退
  useEffect(() => {
    const onPopState = () => {
      const page = getPageFromUrl();
      setBreadcrumb(null);
      setMapWorkspaceView("map");
      // 权限检查
      if (tabPermissions && tabPermissions.length > 0) {
        if (!hasNavigationAccess(page, tabPermissions)) {
          const firstAllowed = Object.keys(NAV_TAB_KEY_MAP).find(
            (navKey) => hasNavigationAccess(navKey as NavigationKey, tabPermissions),
          );
          if (firstAllowed) {
            setActivePage(firstAllowed as NavigationKey);
            replaceRoute(PAGE_TO_PATH[firstAllowed as NavigationKey] ?? "/home");
            return;
          }
        }
      }
      setActivePage(page);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [tabPermissions]);

  // 获取当前用户信息
  useEffect(() => {
    if (mobileMapParams.enabled) return;
    if (initialUserLoaded && initialUserName) {
      setUserName(initialUserName);
      setIsUserLoading(false);
    }
    let cancelled = false;
    if (!initialUserLoaded) {
      setIsUserLoading(true);
    }

    void (async () => {
      try {
        const info = await getInfo();
        if (cancelled) return;
        setCurrentUserId(info.user.user_id || null);
        const name = info.user.real_name || info.user.nick_name || info.user.user_name || null;
        setUserName(name || initialUserName || null);
        // getInfo 的 department 可能只有简略值；profile 返回的 dept_full_name 更完整，
        // 因此不能用“先到先得”阻止后续完整部门路径覆盖简略值。
        if (info.user.department) {
          setCurrentUserDepartment(info.user.department);
        }
        try {
          const profile = await fetchCurrentUserProfile();
          if (!cancelled && profile?.deptName) {
            setCurrentUserDepartment(profile.deptName);
          }
        } catch {
          // profile 接口失败不影响主流程
        }
      } catch {
        if (!cancelled) setUserName(initialUserName || null);
      } finally {
        if (!cancelled) setIsUserLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialUserLoaded, initialUserName, mobileMapParams.enabled]);

  // 加载当前用户权限
  useEffect(() => {
    if (mobileMapParams.enabled) {
      setAuthLoading(false);
      return;
    }
    let cancelled = false;
    // 仅在首次加载时进入 loading；权限变更后的重载保持页面可交互，避免闪烁
    setAuthLoading(accessReloadKey === 0);

    void (async () => {
      try {
        const access: MyAuthorizationAccess | null = await getMyAuthorizationAccess();
        if (cancelled) return;
        // 防御：确保 tabs 一定是数组
        const tabs: string[] = Array.isArray(access?.tabs) ? access.tabs : [];
        if (tabs.length > 0) {
          setTabPermissions(tabs);
        } else {
          // 后端未配置权限时显示全部菜单
          setTabPermissions(null);
        }
        // forms 决定三级选项卡是否显示；加载失败时保持 null（不过滤）
        setFormPermissions(access?.forms ?? null);
        const identity = access?.identity || null;
        setCurrentUserIdentity(identity);
        // 通过 identity 的数据范围获取当前用户可操作的区县（仅在尚未获取到时兜底）
        if (identity) {
          try {
            const scope = await getIdentityDataScope(identity);
            // specialty（专业管理员）的 districts 是完整目录而非用户实际范围，
            // 实际范围按用户部门实时计算，不能用目录首项做部门兜底
            if (!cancelled && scope?.scope_level !== "specialty" && scope?.districts?.length) {
              setCurrentUserDepartment((prev) => prev || scope.districts[0].dept_name);
            }
          } catch {
            // 数据范围查询失败不影响主流程
          }
        }
      } catch {
        if (!cancelled) setTabPermissions(null);
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mobileMapParams.enabled, accessReloadKey]);

  // 权限加载完成后，检查当前页面是否有权限
  useEffect(() => {
    if (authLoading || !tabPermissions || tabPermissions.length === 0) return;
    if (!hasNavigationAccess(activePage, tabPermissions)) {
      const firstAllowed = Object.keys(NAV_TAB_KEY_MAP).find(
        (navKey) => hasNavigationAccess(navKey as NavigationKey, tabPermissions),
      );
      if (firstAllowed) {
        const newPage = firstAllowed as NavigationKey;
        setActivePage(newPage);
        replaceRoute(PAGE_TO_PATH[newPage] ?? "/home");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading]);

  // 退出登录
  const handleLogout = useCallback(() => {
    void (async () => {
      try {
        await logout();
      } finally {
        triggerAuthExpired();
      }
    })();
  }, []);

  const handleChangePassword = useCallback(() => {
    void (async () => {
      setChangePasswordError(null);
      setChangePasswordValue("");
      setChangePasswordConfirmValue("");

      if (currentUserId) {
        setIsChangePasswordOpen(true);
        return;
      }

      try {
        const info = await getInfo();
        setCurrentUserId(info.user.user_id || null);
        // WHY: 用户可能从登录回调直接进入主界面，此时顶部已有用户名但还没缓存 user_id，
        // 这里懒加载一次 getInfo，避免为了改密码额外维护重复登录上下文。
        setUserName(info.user.real_name || info.user.nick_name || info.user.user_name || userName);
        setIsChangePasswordOpen(true);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "获取当前用户信息失败");
      }
    })();
  }, [currentUserId, userName]);

  const handleCloseChangePassword = useCallback(() => {
    if (changePasswordBusy) return;
    setIsChangePasswordOpen(false);
    setChangePasswordError(null);
    setChangePasswordValue("");
    setChangePasswordConfirmValue("");
  }, [changePasswordBusy]);

  const handleSubmitChangePassword = useCallback(() => {
    const validationError = validateChangePassword(changePasswordValue, changePasswordConfirmValue);
    if (validationError) {
      setChangePasswordError(validationError);
      return;
    }

    if (!currentUserId) {
      setChangePasswordError("当前登录用户信息缺失，请重新登录后再试");
      return;
    }

    setChangePasswordBusy(true);
    setChangePasswordError(null);

    void (async () => {
      try {
        // WHY: 顶部菜单的"修改密码"对应当前登录管理员本人，应更新 sys_admin_user_sc；
        // 用户管理页中的"重置密码"仍然服务于 sys_user，两条链路不能混用。
        await updateCurrentAdminPassword(currentUserId, changePasswordValue);
        setNotice("当前用户密码已更改，自动退出登录");
        setIsChangePasswordOpen(false);
        setChangePasswordValue("");
        setChangePasswordConfirmValue("");
        // 密码修改后自动退出，让用户用新密码重新登录
        setTimeout(() => {
          handleLogout();
        }, 1500);
      } catch (error) {
        setChangePasswordError(error instanceof Error ? error.message : "修改密码失败");
      } finally {
        setChangePasswordBusy(false);
      }
    })();
  }, [changePasswordConfirmValue, changePasswordValue, currentUserId, handleLogout]);

  const handleResetReady = useCallback((reset: () => void) => {
    resetDispatchRef.current = reset;
  }, []);

  const handleMapRefreshReady = useCallback((refresh: (() => Promise<void>) | null) => {
    mapRefreshRef.current = refresh ?? (async () => undefined);
  }, []);

  function handleRefresh() {
    if (activePage === "mapManagement" && breadcrumb) {
      void mapRefreshRef.current().catch((error) => {
        console.error("重新拉取当前地图数据失败:", error);
      });
      return;
    }
    if (activePage === "dataReports") {
      // 数据报表刷新要保留当前筛选条件，并由页面清空数据缓存后重新向后端请求。
      resetDispatchRef.current();
      return;
    }

    setKeyword("");
    setNotice(initialNotice);
  }

  function handleBack() {
    setBreadcrumb(null);
    setMapWorkspaceView("map");
    if (activePage !== "mapManagement") {
      setActivePage("mapManagement");
    }
  }

  const handleBreadcrumbChange = useCallback((name: string | null) => {
    setBreadcrumb(name);
    if (name) setMapWorkspaceView("map");
  }, []);

  if (mobileMapParams.enabled) {
    return (
      <main className="mobile-map-view">
        <Suspense fallback={<PageLoadingFallback />}>
          <MapManagement
            initialMapId={mobileMapParams.mapId}
            keyword=""
            mobileMode
          />
        </Suspense>
      </main>
    );
  }

  const mapPageAuthorized = isPageAuthorized("mapManagement", tabPermissions);
  const showMapPage = activePage === "mapManagement" && mapPageAuthorized;
  const activePageContent = showMapPage
    ? null
    : renderPage(
        activePage,
        activeCollectionTab,
        activeDataReportTab,
        setActiveDataReportTab,
        activeUserManagementTab,
        keyword,
        notice,
        setNotice,
        handleResetReady,
        handleBreadcrumbChange,
        breadcrumb,
        tabPermissions,
        currentUserIdentity,
        currentUserDepartment,
        userName,
        !authLoading,
      );

  return (
    <Layout
      activePage={activePage}
      activeCollectionTab={activeCollectionTab}
      activeDataReportTab={activeDataReportTab}
      activeUserManagementTab={activeUserManagementTab}
      breadcrumb={breadcrumb}
      onBack={handleBack}
      onChangePassword={handleChangePassword}
      onLogout={handleLogout}
      onCollectionTabChange={setActiveCollectionTab}
      onDataReportTabChange={setActiveDataReportTab}
      onUserManagementTabChange={setActiveUserManagementTab}
      onPageChange={handlePageChange}
      keyword={keyword}
      onKeywordChange={setKeyword}
      onRefresh={handleRefresh}
      tabs={showMapPage && breadcrumb ? [
        {
          label: "地图工作台",
          active: mapWorkspaceView === "map",
          onClick: () => setMapWorkspaceView("map"),
        },
        {
          label: "数据报表",
          active: mapWorkspaceView === "report",
          onClick: () => setMapWorkspaceView("report"),
        },
      ] : undefined}
      userName={userName}
      userLoading={isUserLoading}
      tabPermissions={tabPermissions}
      formPermissions={formPermissions}
      mutationBusy={mutationBusy}
    >
      <Suspense fallback={<PageLoadingFallback />}>
        {showMapPage && (
          <div className="app-shell__map-keepalive">
            <MapManagement
              keyword={keyword}
              breadcrumb={breadcrumb}
              onBreadcrumbChange={handleBreadcrumbChange}
              onRefreshReady={handleMapRefreshReady}
              onWorkspaceViewChange={setMapWorkspaceView}
              workspaceView={mapWorkspaceView}
            />
          </div>
        )}
        {activePageContent}
      </Suspense>
      <ChangePasswordModal
        busy={changePasswordBusy}
        confirmPasswordValue={changePasswordConfirmValue}
        error={changePasswordError}
        open={isChangePasswordOpen}
        passwordValue={changePasswordValue}
        onClose={handleCloseChangePassword}
        onConfirmPasswordChange={(value) => {
          setChangePasswordConfirmValue(value);
          if (changePasswordError) setChangePasswordError(null);
        }}
        onPasswordChange={(value) => {
          setChangePasswordValue(value);
          if (changePasswordError) setChangePasswordError(null);
        }}
        onSubmit={handleSubmitChangePassword}
      />
    </Layout>
  );
}

function PageLoadingFallback() {
  return (
    <div className="app-shell__page-loading" role="status" aria-live="polite">
      页面加载中…
    </div>
  );
}


function renderPage(
  activePage: NavigationKey,
  activeCollectionTab: CollectionTab,
  activeDataReportTab: DataReportTab,
  onDataReportTabChange: (tab: DataReportTab) => void,
  activeUserManagementTab: UserManagementTab,
  keyword: string,
  notice: string,
  setNotice: (notice: string) => void,
  onResetReady: (reset: () => void) => void,
  onBreadcrumbChange: (name: string | null) => void,
  breadcrumb: string | null,
  tabPermissions?: string[] | null,
  currentUserIdentity?: string | null,
  currentUserDepartment?: string | null,
  currentUserName: string | null = null,
  dataScopeReady = false,
) {
  // 权限检查：如果权限已加载且该页面无权限，显示无权限提示
  const isAuthorized = isPageAuthorized(activePage, tabPermissions);

  if (!isAuthorized) {
    return (
      <div style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "calc(100vh - 150px)",
        padding: 40,
        textAlign: "center",
        color: "var(--color-text-muted)",
      }}>
        <div style={{ fontSize: 48, marginBottom: 16, opacity: 0.3 }}>🔒</div>
        <h3 style={{ margin: "0 0 8px", fontSize: 18, color: "var(--color-text)" }}>无权限访问</h3>
        <p style={{ margin: 0, fontSize: 13, maxWidth: 400, lineHeight: 1.5 }}>
          当前身份没有访问该页面的权限。如需访问，请联系系统管理员在「权限管理」中为你的角色开启对应选项卡权限。
        </p>
      </div>
    );
  }

  if (activePage === "mapManagement") {
    return <MapManagement keyword={keyword} breadcrumb={breadcrumb} onBreadcrumbChange={onBreadcrumbChange} />;
  }
  if (activePage === "dataReports") {
    return (
      <DataReports
        key={activeDataReportTab}
        activeTab={activeDataReportTab}
        currentUserDepartment={currentUserDepartment}
        currentUserIdentity={currentUserIdentity}
        currentUserName={currentUserName}
        dataScopeReady={dataScopeReady}
        keyword={keyword}
        notice={notice}
        onActiveTabChange={onDataReportTabChange}
        onNoticeChange={setNotice}
        onResetReady={onResetReady}
      />
    );
  }

  if (activePage === "collectionManagement") {
    return <CollectionManagement activeTab={activeCollectionTab} />;
  }
  if (activePage === "operationData") {
    return (
      <OperationData
        currentUserDepartment={currentUserDepartment}
        currentUserIdentity={currentUserIdentity}
      />
    );
  }
  if (activePage === "userManagement") return <UserManagement activeTab={activeUserManagementTab} currentUserIdentity={currentUserIdentity} currentUserDepartment={currentUserDepartment} />;
  if (activePage === "teamManagement") return <TeamManagement />;
  if (activePage === "permissionManagement") return <PermissionManagement />;
  if (activePage === "appAuthorization") return <AppAuthorization />;
  if (activePage === "departmentManagement") return <DepartmentManagement currentUserIdentity={currentUserIdentity} />;
  if (activePage === "organizationManagement") return <OrganizationManagement />;
  return <ConfigurationManagement />;
}

function isPageAuthorized(
  page: NavigationKey,
  tabPermissions?: string[] | null,
): boolean {
  return hasNavigationAccess(page, tabPermissions);
}
