/**
 * DispatchUserDrawer.tsx — 任务派发用户选择侧边弹窗
 *
 * 从 map-list-panel 右边缘滑出。包含：
 * - 搜索栏（按姓名/账号/服务中心本地过滤）
 * - 三级级联下拉（区县分公司 → 部门 → 服务中心）
 * - 用户列表（单选，按筛选条件后端分页加载）
 * - 底部操作按钮（取消/确认派发）
 */

import { useEffect, useMemo, useState } from "react";
import { Icon } from "../../../common/Icon";
import {
  buildDepartmentHierarchyFromUsers,
  fetchUsersPage,
  userDisplayName,
  type DepartmentNode,
  type User,
  type UserFilter,
} from "../../Api/Api";
import {
  DEFAULT_DISPATCH_CITY,
  DEFAULT_DISPATCH_COUNTIES,
} from "./CurrentUser";
import { DispatchUserFilters } from "./DispatchUserFilters";
import { DispatchUserList } from "./DispatchUserList";
import type { DispatchUserInfo } from "./TaskSelection";

type DispatchUserDrawerProps = {
  taskName: string;
  pointCount: number;
  onConfirm: (info: DispatchUserInfo) => void;
  onClose: () => void;
};

async function fetchHierarchyUsers(filter: UserFilter): Promise<User[]> {
  const pageSize = 200;
  const firstPage = await fetchUsersPage(1, pageSize, filter);
  const users = [...firstPage.users];
  const pageCount = Math.ceil(firstPage.total / pageSize);

  // 分批（每批最多 4 页）并发拉取后续分页，单页失败只降级、不丢弃已取到的数据。
  // WHY: 层级下拉只需要部门/服务中心名称，第 1 页通常已覆盖；此前用 Promise.all
  // 聚合全部分页，任一页失败（如数据库连接被打满、偶发 5xx）会让整个层级被丢弃，
  // 表现为「部门」下拉只剩“全部”且「服务中心」被禁用。
  for (let page = 2; page <= pageCount; page += 4) {
    const batchPages = Array.from(
      { length: Math.min(4, pageCount - page + 1) },
      (_, index) => page + index,
    );
    const settled = await Promise.allSettled(
      batchPages.map((pageNum) => fetchUsersPage(pageNum, pageSize, filter)),
    );
    settled.forEach((result, index) => {
      if (result.status === "fulfilled") {
        users.push(...result.value.users);
      } else {
        console.warn(
          `[DispatchUserDrawer] 层级分页加载失败 page=${batchPages[index]}:`,
          result.reason?.message || result.reason,
        );
      }
    });
  }
  return users;
}

export function DispatchUserDrawer({
  taskName,
  pointCount,
  onConfirm,
  onClose,
}: DispatchUserDrawerProps) {
  // 层级树
  const [hierarchy, setHierarchy] = useState<DepartmentNode[]>([]);
  const [hierarchyLoading, setHierarchyLoading] = useState(false);
  const [hierarchyError, setHierarchyError] = useState(false);
  const [hierarchyReloadToken, setHierarchyReloadToken] = useState(0);

  // 三级级联选中值
  const [selectedCounty, setSelectedCounty] = useState<string>("");
  const [selectedDept, setSelectedDept] = useState<string>("");
  const [selectedCenter, setSelectedCenter] = useState<string>("");

  // 用户列表（按筛选条件分页加载）
  const [users, setUsers] = useState<User[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersPage, setUsersPage] = useState(1);
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersLoadingMore, setUsersLoadingMore] = useState(false);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);

  const PAGE_SIZE = 100;

  // 搜索关键字
  const [keyword, setKeyword] = useState("");
  const searchKeyword = keyword.trim();
  const [debouncedSearchKeyword, setDebouncedSearchKeyword] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearchKeyword(searchKeyword),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [searchKeyword]);

  /** 市级前缀 */
  const cityPrefix = DEFAULT_DISPATCH_CITY;

  /** 区县分公司列表 */
  const countyOptions = useMemo<string[]>(
    () => [...DEFAULT_DISPATCH_COUNTIES],
    [],
  );

  /** 选中区县下的部门列表 */
  const deptOptions = useMemo<string[]>(() => {
    if (!selectedCounty) return [];
    const county = hierarchy
      .flatMap((city) => city.children)
      .find((c) => c.name === selectedCounty);
    return county ? county.children.map((d) => d.name) : [];
  }, [hierarchy, selectedCounty]);

  /** 选中部门下的服务中心列表 */
  const centerOptions = useMemo<string[]>(() => {
    if (!selectedCounty || !selectedDept) return [];
    const county = hierarchy
      .flatMap((city) => city.children)
      .find((c) => c.name === selectedCounty);
    const dept = county?.children.find((d) => d.name === selectedDept);
    return dept ? dept.children.map((s) => s.name) : [];
  }, [hierarchy, selectedCounty, selectedDept]);

  /** 筛选条件 */
  // 初始不加载全市人员；选择区县或输入关键词后才请求。
  const shouldLoadUsers = Boolean(selectedCounty || debouncedSearchKeyword);
  const userFilter = useMemo<UserFilter>(() => {
    const f: UserFilter = {};
    if (cityPrefix) f.city = cityPrefix;
    if (selectedCounty) f.county = selectedCounty;
    if (selectedDept) f.dept = selectedDept;
    if (selectedCenter) f.center = selectedCenter;
    if (debouncedSearchKeyword) f.keyword = debouncedSearchKeyword;
    return f;
  }, [cityPrefix, selectedCounty, selectedDept, selectedCenter, debouncedSearchKeyword]);

  /** 选择区县后，才加载该区县人员并提取部门/服务中心层级。 */
  useEffect(() => {
    if (!selectedCounty) {
      setHierarchy([]);
      setHierarchyLoading(false);
      setHierarchyError(false);
      setSelectedDept("");
      setSelectedCenter("");
      return;
    }

    let cancelled = false;
    setHierarchyLoading(true);
    setHierarchyError(false);

    fetchHierarchyUsers({
      city: DEFAULT_DISPATCH_CITY,
      county: selectedCounty,
    })
      .then((hierarchyUsers) => {
        if (cancelled) return;
        const tree = buildDepartmentHierarchyFromUsers(hierarchyUsers);
        setHierarchy(tree);

        // 部门树第 3 级（市场部）作为「部门」默认值；该区县没有市场部时留空。
        const countyNode = tree
          .flatMap((city) => city.children)
          .find((node) => node.name === selectedCounty);
        const deptNames = countyNode
          ? countyNode.children.map((node) => node.name)
          : [];
        const defaultDept =
          deptNames.find((name) => name.includes("市场部")) ?? "";
        setSelectedDept(defaultDept);
        setSelectedCenter("");
        setHierarchyError(tree.length === 0);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("[DispatchUserDrawer] 层级加载失败:", err?.message || err);
        setHierarchy([]);
        setSelectedDept("");
        setSelectedCenter("");
        setHierarchyError(true);
      })
      .finally(() => {
        if (!cancelled) setHierarchyLoading(false);
      });

    return () => { cancelled = true; };
  }, [selectedCounty, hierarchyReloadToken]);

  /** 选择区县后加载人员；部门、服务中心或搜索变化时重新加载第 1 页。 */
  useEffect(() => {
    // 部门范围尚未确定且没有筛选或搜索时，暂不请求用户列表。
    if (!shouldLoadUsers) {
      setUsers([]);
      setUsersTotal(0);
      setUsersHasMore(false);
      setUsersLoaded(false);
      setUsersLoading(false);
      setUsersLoadingMore(false);
      setSelectedUserId(null);
      return;
    }

    let cancelled = false;
    setUsersLoading(true);
    setUsersPage(1);
    setUsersLoaded(false);

    const loadUsers = debouncedSearchKeyword
      ? fetchHierarchyUsers({ ...userFilter, keyword: undefined }).then((allUsers) => {
          const matchedUsers = allUsers.filter((user) =>
            matchesDispatchUserKeyword(user, debouncedSearchKeyword),
          );
          return {
            users: matchedUsers,
            total: matchedUsers.length,
            pageNum: 1,
            pageSize: matchedUsers.length,
            hasMore: false,
          };
        })
      : fetchUsersPage(1, PAGE_SIZE, userFilter);

    loadUsers
      .then((result) => {
        if (cancelled) return;
        setUsers(result.users);
        setUsersTotal(result.total);
        setUsersHasMore(result.hasMore);
        setUsersLoaded(true);
        setSelectedUserId(null);
      })
      .catch(() => {
        if (!cancelled) {
          setUsers([]);
          setUsersTotal(0);
          setUsersHasMore(false);
          setUsersLoaded(true);
          setSelectedUserId(null);
        }
      })
      .finally(() => {
        if (!cancelled) setUsersLoading(false);
      });

    return () => { cancelled = true; };
  }, [debouncedSearchKeyword, userFilter, shouldLoadUsers]);

  /** 加载更多 */
  function handleLoadMore() {
    if (usersLoadingMore || !usersHasMore) return;
    const nextPage = usersPage + 1;
    setUsersLoadingMore(true);
    fetchUsersPage(nextPage, PAGE_SIZE, userFilter)
      .then((result) => {
        setUsers((prev) => [...prev, ...result.users]);
        setUsersPage(nextPage);
        setUsersHasMore(result.hasMore);
      })
      .catch(() => {})
      .finally(() => setUsersLoadingMore(false));
  }

  /** 级联重置 */
  function handleCountyChange(name: string) {
    setSelectedCounty(name);
    setSelectedDept("");
    setSelectedCenter("");
  }
  function handleDeptChange(name: string) {
    setSelectedDept(name);
    setSelectedCenter("");
  }

  /** 搜索过滤（本地） */
  const filteredUsers = useMemo(() => {
    if (!keyword.trim()) return users;
    return users.filter((user) => matchesDispatchUserKeyword(user, keyword));
  }, [users, keyword]);

  const selectedUser = users.find((u) => u.id === selectedUserId) || null;

  function handleConfirm() {
    if (!selectedUser) return;
    // 使用完整部门树路径（如 "遂宁分公司 / 蓬溪分公司 / 集客部 / 高质量发展服务中心"）
    const serviceCenter = selectedCenter
      || (selectedUser.department ? selectedUser.department.replace(/\//g, " / ") : "");
    onConfirm({
      userName: userDisplayName(selectedUser),
      phone: selectedUser.phone || "",
      serviceCenter,
    });
  }

  return (
    <>
      <div className="dispatch-user-drawer__overlay" onClick={onClose} />
      <aside className="dispatch-user-drawer" aria-label="派发任务选择用户">
        <header className="dispatch-user-drawer__header">
          <div>
            <div className="dispatch-user-drawer__title-row">
              <h2>派发任务 — {taskName}</h2>
              <span className="dispatch-user-drawer__count-pill">{pointCount} 个点位</span>
            </div>
            <p>为当前区域选择一名服务人员</p>
          </div>
          <button type="button" className="dispatch-user-drawer__close" onClick={onClose} aria-label="关闭">
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="dispatch-user-drawer__search">
          <Icon className="dispatch-user-drawer__search-icon" name="search" size={15} />
          <input
            value={keyword}
            placeholder="搜索姓名/账号/手机号/服务中心"
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>

        {hierarchyError && !hierarchyLoading && (
          <div className="dispatch-user-drawer__hierarchy-alert" role="status">
            <span>部门层级加载失败，请重试</span>
            <button
              type="button"
              onClick={() => setHierarchyReloadToken((token) => token + 1)}
            >
              重试
            </button>
          </div>
        )}

        <DispatchUserFilters
          centerOptions={centerOptions}
          countyOptions={countyOptions}
          deptOptions={deptOptions}
          hierarchyLoading={hierarchyLoading}
          selectedCenter={selectedCenter}
          selectedCounty={selectedCounty}
          selectedDept={selectedDept}
          onCenterChange={setSelectedCenter}
          onCountyChange={handleCountyChange}
          onDeptChange={handleDeptChange}
        />

        <DispatchUserList
          filteredUsers={filteredUsers}
          keyword={keyword}
          selectedUserId={selectedUserId}
          shouldLoadUsers={shouldLoadUsers}
          users={users}
          usersHasMore={usersHasMore}
          usersLoaded={usersLoaded}
          usersLoading={usersLoading}
          usersLoadingMore={usersLoadingMore}
          usersTotal={usersTotal}
          onLoadMore={handleLoadMore}
          onSelectUser={setSelectedUserId}
        />

        <footer className="dispatch-user-drawer__footer">
          <button type="button" className="dispatch-user-drawer__btn" onClick={onClose}>取消</button>
          <button
            type="button"
            className="dispatch-user-drawer__btn dispatch-user-drawer__btn--primary"
            onClick={handleConfirm}
            disabled={!selectedUser}
          >
            确认派发
          </button>
        </footer>
      </aside>
    </>
  );
}

export function matchesDispatchUserKeyword(user: User, keyword: string): boolean {
  const normalizedKeyword = keyword.trim().toLowerCase();
  if (!normalizedKeyword) return true;
  return [
    userDisplayName(user),
    user.account,
    user.phone,
    user.department,
  ].some((value) => (value || "").toLowerCase().includes(normalizedKeyword));
}
