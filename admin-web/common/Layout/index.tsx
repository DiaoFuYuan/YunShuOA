import { useEffect, useState, type ReactNode } from "react";
import { SideNav, type CollectionTab, type DataReportTab, type NavigationKey, type UserManagementTab } from "./SideNav";
import type { FormPermissionMap } from "./dataReportNav";
import { TopBar } from "./TopBar";

export type { CollectionTab, DataReportTab, NavigationKey, UserManagementTab };

type Tab = {
  label: string;
  active: boolean;
  onClick?: () => void;
};

type LayoutProps = {
  activePage: NavigationKey;
  activeCollectionTab: CollectionTab;
  activeDataReportTab: DataReportTab;
  activeUserManagementTab: UserManagementTab;
  onPageChange: (page: NavigationKey) => void;
  onCollectionTabChange: (tab: CollectionTab) => void;
  onDataReportTabChange: (tab: DataReportTab) => void;
  onUserManagementTabChange: (tab: UserManagementTab) => void;
  keyword: string;
  onKeywordChange: (value: string) => void;
  onRefresh: () => void;
  breadcrumb?: string | null;
  onBack?: () => void;
  tabs?: Tab[];
  userName?: string | null;
  userLoading?: boolean;
  onChangePassword?: () => void;
  onLogout?: () => void;
  children: ReactNode;
  /** 当前用户有权限的 tab_key 列表，用于过滤侧边栏菜单 */
  tabPermissions?: string[] | null;
  /** 各 form 已启用的操作，用于控制三级选项卡是否出现在侧边栏 */
  formPermissions?: FormPermissionMap | null;
  /** 是否有写请求正在进行，用于锁定整个工作区 */
  mutationBusy?: boolean;
};

export function Layout({
  activePage,
  activeCollectionTab,
  activeDataReportTab,
  activeUserManagementTab,
  breadcrumb,
  children,
  keyword,
  onBack,
  onCollectionTabChange,
  onDataReportTabChange,
  onUserManagementTabChange,
  onKeywordChange,
  onChangePassword,
  onLogout,
  onRefresh,
  onPageChange,
  tabs,
  userName,
  userLoading,
  tabPermissions,
  formPermissions,
  mutationBusy = false,
}: LayoutProps) {
  // 延迟 200ms 才显示：本地/局域网内的写请求通常 100~300ms 就结束，
  // 立刻显示会导致进度条一闪而过，反而视觉上更嘈杂。
  const [showMutationProgress, setShowMutationProgress] = useState(false);

  useEffect(() => {
    if (!mutationBusy) {
      setShowMutationProgress(false);
      return;
    }
    const timer = window.setTimeout(() => setShowMutationProgress(true), 200);
    return () => window.clearTimeout(timer);
  }, [mutationBusy]);

  return (
    <div className="dispatch-app">
      <TopBar
        breadcrumb={breadcrumb}
        keyword={keyword}
        onBack={onBack}
        onChangePassword={onChangePassword}
        onKeywordChange={onKeywordChange}
        onLogout={onLogout}
        onRefresh={onRefresh}
        tabs={tabs}
        userLoading={userLoading}
        userName={userName}
      />
      <div className="dispatch-app__body">
        <SideNav
          activePage={activePage}
          activeCollectionTab={activeCollectionTab}
          activeDataReportTab={activeDataReportTab}
          activeUserManagementTab={activeUserManagementTab}
          onCollectionTabChange={onCollectionTabChange}
          onDataReportTabChange={onDataReportTabChange}
          onUserManagementTabChange={onUserManagementTabChange}
          onPageChange={onPageChange}
          tabPermissions={tabPermissions ?? undefined}
          formPermissions={formPermissions}
        />
        <main className="dispatch-workspace">{children}</main>
      </div>
      {showMutationProgress && (
        <div aria-live="polite" className="layout-operation-progress" role="status">
          <span className="layout-operation-progress__bar" />
          <span className="layout-operation-progress__text">正在更新数据…</span>
        </div>
      )}
    </div>
  );
}
