import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataAdminPagination } from "../../common/DataAdminPagination";
import { Icon } from "../../common/Icon";
import {
  APP_AUTHORIZATION_DEPARTMENTS,
  fetchAppAuthorizationApps,
  fetchAppAuthorizationUsers,
  fetchMarketAppAuthorizationUsers,
  clearMarketAppAuthorizationUsersCache,
  matchesAppAuthorizationDepartment,
  patchMarketAppAuthorizationUsersCache,
  updateAppAuthorization,
  type AppAuthorizationApp,
  type AppAuthorizationDepartment,
  type AppAuthorizationStatus,
  type AppAuthorizationUser,
} from "../Api/AppAuthorizationApi";
import { getMyAuthorizationAccess } from "../Api/AuthorizationApi";
import { fetchMarketDepartments, isMarketDepartment } from "../Api/UserApi";
import "./styles.css";

const DEFAULT_PAGE_SIZE = 20;

type Filters = {
  realName: string;
  phonenumber: string;
};

const EMPTY_FILTERS: Filters = { realName: "", phonenumber: "" };

export function AppAuthorization() {
  const [apps, setApps] = useState<AppAuthorizationApp[]>([]);
  const [rows, setRows] = useState<AppAuthorizationUser[]>([]);
  const [total, setTotal] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [draftFilters, setDraftFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [department, setDepartment] = useState<AppAuthorizationDepartment>("全部");
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingCells, setSavingCells] = useState<Set<string>>(new Set());
  const [canEdit, setCanEdit] = useState(true);
  const [useServerPagination, setUseServerPagination] = useState<boolean | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2600);
  }, []);

  useEffect(() => () => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getMyAuthorizationAccess()
      .then((access) => {
        if (cancelled) return;
        if (!access) {
          setUseServerPagination(false);
          return;
        }
        const hasExplicitRule = Object.prototype.hasOwnProperty.call(access.forms ?? {}, "app_auth_form");
        if (hasExplicitRule) {
          setCanEdit(access.forms.app_auth_form?.includes("edit") ?? false);
        }
        // 市场类身份的后端数据范围已经限定为市场人员，可直接使用服务端分页。
        // 超级管理员仍走完整市场部门聚合，防止把其他部门人员带进此页面。
        setUseServerPagination(access.identity.trim().startsWith("market_"));
      })
      .catch(() => {
        // 兼容尚未发布 app_auth_form 的旧授权配置，最终仍由后端 RBAC 校验。
        if (!cancelled) {
          setCanEdit(true);
          setUseServerPagination(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (useServerPagination === null) return;
    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);

    const userPageRequest = useServerPagination
      ? department === "全部"
        ? fetchAppAuthorizationUsers({
            pageNum,
            pageSize,
            realName: filters.realName,
            phonenumber: filters.phonenumber,
          })
        : fetchMarketDepartments().then((departments) => {
            const selectedMarketDepartment = departments.find((item) =>
              item.name === "市场部"
              && matchesAppAuthorizationDepartment(item.path, department));
            if (!selectedMarketDepartment) return { rows: [], total: 0 };
            return fetchAppAuthorizationUsers({
              pageNum,
              pageSize,
              realName: filters.realName,
              phonenumber: filters.phonenumber,
              deptId: selectedMarketDepartment.id,
            });
          })
      : fetchMarketAppAuthorizationUsers({
          pageNum,
          pageSize,
          realName: filters.realName,
          phonenumber: filters.phonenumber,
          department,
        });

    void Promise.all([
      fetchAppAuthorizationApps(),
      userPageRequest,
    ])
      .then(([nextApps, page]) => {
        if (cancelled) return;
        setApps(nextApps);
        setRows(page.rows.map((row) => ({ ...row, auths: row.auths ?? {} })));
        setTotal(page.total);
      })
      .catch((error) => {
        if (cancelled) return;
        setRows([]);
        setTotal(0);
        setErrorMessage(error instanceof Error ? error.message : "加载应用授权失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [department, filters, pageNum, pageSize, reloadKey, useServerPagination]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const enabledCount = useMemo(() => rows.reduce((count, row) => (
    count + apps.filter((app) => row.auths[app.app_id] === "0").length
  ), 0), [apps, rows]);

  function submitFilters(event: FormEvent) {
    event.preventDefault();
    setPageNum(1);
    setFilters({
      realName: draftFilters.realName.trim(),
      phonenumber: draftFilters.phonenumber.trim(),
    });
  }

  function resetFilters() {
    setDraftFilters(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setDepartment("全部");
    setPageNum(1);
  }

  async function handleToggle(
    user: AppAuthorizationUser,
    app: AppAuthorizationApp,
    nextStatus: AppAuthorizationStatus,
  ) {
    const phone = user.phonenumber?.trim();
    if (
      !phone
      || !canEdit
      || !isMarketDepartment(user.dept_full_name)
      || app.category_name?.trim() !== "市场"
    ) return;
    const cellKey = `${phone}:${app.app_id}`;
    const previousStatus = user.auths[app.app_id] ?? "1";

    setSavingCells((current) => new Set(current).add(cellKey));
    setRows((current) => current.map((row) => row.user_id === user.user_id
      ? { ...row, auths: { ...row.auths, [app.app_id]: nextStatus } }
      : row));

    try {
      const updateResult = await updateAppAuthorization({
        phonenumber: phone,
        app_id: app.app_id,
        status: nextStatus,
      });
      let persistedStatus = updateResult.status;
      if (!updateResult.authoritative) {
        // 兼容尚未发布 data.status 的旧后端；新后端只需一次 PUT。
        const verification = await fetchAppAuthorizationUsers({
          pageNum: 1,
          pageSize: 1,
          phonenumber: phone,
        });
        const persistedUser = verification.rows.find(
          (row) => row.phonenumber?.trim() === phone,
        );
        persistedStatus = persistedUser?.auths[app.app_id] ?? "1";
        if (persistedStatus !== nextStatus) {
          throw new Error("后端返回更新成功，但重新查询后授权状态未生效");
        }
      }
      setRows((current) => current.map((row) => row.user_id === user.user_id
        ? { ...row, auths: { ...row.auths, [app.app_id]: persistedStatus } }
        : row));
      patchMarketAppAuthorizationUsersCache(user.user_id, app.app_id, persistedStatus);
      showNotice(`${user.real_name || phone}的“${app.app_name}”已${persistedStatus === "0" ? "启用" : "停用"}`);
    } catch (error) {
      setRows((current) => current.map((row) => row.user_id === user.user_id
        ? { ...row, auths: { ...row.auths, [app.app_id]: previousStatus } }
        : row));
      showNotice(error instanceof Error ? error.message : "更新应用授权失败");
    } finally {
      setSavingCells((current) => {
        const next = new Set(current);
        next.delete(cellKey);
        return next;
      });
    }
  }

  return (
    <section className="app-authorization-page data-report-page">
      {notice && <div className="app-authorization-toast" role="status">{notice}</div>}
      <div className="data-admin-surface">
        <form className="app-authorization-filter form-data-filter" onSubmit={submitFilters}>
          <label className="form-data-field">
            <span className="form-data-label">所属部门</span>
            <select
              className="form-data-control"
              value={department}
              onChange={(event) => {
                setDepartment(event.target.value as AppAuthorizationDepartment);
                setPageNum(1);
              }}
            >
              {APP_AUTHORIZATION_DEPARTMENTS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">用户姓名</span>
            <input
              className="form-data-control"
              onChange={(event) => setDraftFilters((current) => ({ ...current, realName: event.target.value }))}
              placeholder="请输入真实姓名"
              value={draftFilters.realName}
            />
          </label>
          <label className="form-data-field">
            <span className="form-data-label">手机号码</span>
            <input
              className="form-data-control"
              inputMode="numeric"
              onChange={(event) => setDraftFilters((current) => ({ ...current, phonenumber: event.target.value }))}
              placeholder="请输入手机号码"
              value={draftFilters.phonenumber}
            />
          </label>
          <button className="form-data-button form-data-button--outline" disabled={loading} type="submit">查询</button>
          <button className="form-data-button form-data-button--neutral" disabled={loading} onClick={resetFilters} type="button">重置</button>
        </form>

        <div className="data-admin-table-card app-authorization-card">
          <div className="data-admin-toolbar">
            <div className="form-data-actions">
              <button
                className="form-data-button form-data-button--neutral"
                disabled={loading}
                onClick={() => {
                  clearMarketAppAuthorizationUsersCache();
                  setReloadKey((current) => current + 1);
                }}
                type="button"
              >
                <Icon name="refresh" size={14} />
                刷新
              </button>
              <span className="app-authorization-readonly">仅市场类应用可修改</span>
              {!canEdit && <span className="app-authorization-readonly">当前为只读权限</span>}
            </div>
            <div className="app-authorization-summary" aria-label="应用授权统计">
              <div className="app-authorization-summary__metric">
                <span className="app-authorization-summary__label">用户</span>
                <strong>{total}</strong>
                <span className="app-authorization-summary__unit">名</span>
              </div>
              <div className="app-authorization-summary__metric">
                <span className="app-authorization-summary__label">应用</span>
                <strong>{apps.length}</strong>
                <span className="app-authorization-summary__unit">个</span>
              </div>
              <div className="app-authorization-summary__metric">
                <span className="app-authorization-summary__label">本页启用</span>
                <strong>{enabledCount}</strong>
                <span className="app-authorization-summary__unit">项</span>
              </div>
            </div>
          </div>

          <div className="data-admin-table-wrap app-authorization-table-wrap">
            <table className="data-admin-table app-authorization-table">
              <thead>
                <tr>
                  <th className="app-authorization-table__name">姓名</th>
                  <th className="app-authorization-table__phone">手机号</th>
                  <th className="app-authorization-table__dept">部门</th>
                  {apps.map((app) => (
                    <th className="app-authorization-table__app" key={app.app_id}>
                      <span>{app.app_name}</span>
                      {app.category_name && <small>{app.category_name}</small>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((user) => (
                  <tr key={user.user_id}>
                    <td className="app-authorization-table__name"><strong>{user.real_name || "-"}</strong></td>
                    <td className="app-authorization-table__phone">{user.phonenumber || "-"}</td>
                    <td className="app-authorization-table__dept">
                      <span className="data-admin-table__ellipsis" title={user.dept_full_name || "-"}>{user.dept_full_name || "-"}</span>
                    </td>
                    {apps.map((app) => {
                      const cellKey = `${user.phonenumber ?? ""}:${app.app_id}`;
                      const enabled = user.auths[app.app_id] === "0";
                      const saving = savingCells.has(cellKey);
                      return (
                        <td className="app-authorization-table__app" key={app.app_id}>
                          <label
                            className={`app-authorization-switch${saving ? " is-saving" : ""}`}
                            title={app.category_name?.trim() === "市场" ? undefined : `${app.category_name || "其他"}类应用仅展示`}
                          >
                            <input
                              aria-label={`${user.real_name || user.phonenumber || "该用户"} ${app.app_name}`}
                              checked={enabled}
                              disabled={
                                !canEdit
                                || !user.phonenumber
                                || saving
                                || app.category_name?.trim() !== "市场"
                              }
                              onChange={(event) => void handleToggle(user, app, event.target.checked ? "0" : "1")}
                              type="checkbox"
                            />
                            <span aria-hidden="true" />
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {loading && <div className="data-admin-state">正在加载应用授权...</div>}
            {!loading && errorMessage && <div className="data-admin-state is-error">{errorMessage}</div>}
            {!loading && !errorMessage && rows.length === 0 && <div className="data-admin-state">暂无符合条件的用户</div>}
          </div>

          <DataAdminPagination
            currentPage={pageNum}
            disabled={loading}
            onPageChange={setPageNum}
            onPageSizeChange={(nextPageSize) => {
              setPageSize(nextPageSize);
              setPageNum(1);
            }}
            pageCount={pageCount}
            pageSize={pageSize}
            total={total}
          />
        </div>
      </div>
    </section>
  );
}
