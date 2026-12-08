/**
 * PermissionManagement — 身份授权管理页面
 *
 * 功能：
 * 1. 按身份（角色）配置 Tab 访问权限和表单操作权限
 * 2. 配置数据权限范围（全部/自定义区县/本部门及以下/仅本人）
 * 3. 按手机号搜索用户并分配身份和区县
 *
 * 布局：左侧菜单树 + 右侧配置区（数据范围 + 按电话赋权 + 细粒度权限）
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "../../common/Icon";
import { classNames } from "../../utils/className";
import {
  getFormActions,
  SC_NAV_PERMISSION_MAP,
  type FormAction,
  type ScNavPermissionItem,
} from "./navigation";
import { findUnexpectedTabPermissionChanges, useAuthorization } from "./useAuthorization";
import { saveAuthorizationPermission } from "../Api/AuthorizationApi";
import { notifyAuthAccessUpdated } from "../Api/AuthorizationApi/accessEvents";

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 组件
// ---------------------------------------------------------------------------

export function PermissionManagement() {
  const auth = useAuthorization();

  // 左侧选中菜单
  const [selectedNavKey, setSelectedNavKey] = useState<string>("");

  // 保存状态
  const [savingTabKey, setSavingTabKey] = useState("");
  const [savingFormKey, setSavingFormKey] = useState("");
  const isPermissionSaving = Boolean(savingTabKey || savingFormKey);

  // 消息提示（简易 toast）
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "warning" } | null>(null);

  const showToast = useCallback((message: string, type: "success" | "error" | "warning" = "error") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // 默认选中第一个导航项
  useEffect(() => {
    if (!selectedNavKey && SC_NAV_PERMISSION_MAP.length > 0) {
      setSelectedNavKey(SC_NAV_PERMISSION_MAP[0].navKey);
    }
  }, [selectedNavKey]);

  // 选中的导航项
  const selectedItem = useMemo(
    () => SC_NAV_PERMISSION_MAP.find((item) => item.navKey === selectedNavKey) ?? null,
    [selectedNavKey],
  );

  // 选中的 schema（后端返回的）
  const selectedSchema = useMemo(() => {
    if (!selectedItem) return null;
    return auth.schemaList.find((s) => s.tabKey === selectedItem.tabKey) ?? null;
  }, [auth.schemaList, selectedItem]);

  // ---- 权限操作 ----

  const saveOne = useCallback(
    async (
      permissionType: "tab" | "form",
      resourceKey: string,
      resourceName: string,
      action: string,
      status: "0" | "1",
    ) => {
      const current = auth.permissions.find(
        (p) =>
          p.permission_type === permissionType &&
          p.resource_key === resourceKey &&
          p.action === action,
      );
      await saveAuthorizationPermission({
        permission_id: current?.permission_id,
        identity_key: auth.identityKey,
        permission_type: permissionType,
        resource_key: resourceKey,
        resource_name: resourceName,
        action,
        status,
      });
      // 通知 AppShell 重新拉取 my-access，使侧边栏的三级选项卡即时跟随开关变化
      notifyAuthAccessUpdated();
    },
    [auth.identityKey, auth.permissions],
  );

  const handleToggleTab = useCallback(
    async (item: ScNavPermissionItem, enabled: boolean) => {
      setSavingTabKey(item.tabKey);
      const permissionsBeforeSave = auth.permissions;
      try {
        // 子表单权限的禁用级联由后端事务统一处理。
        await saveOne("tab", item.tabKey, item.name, "access", enabled ? "0" : "1");
        const refreshed = await auth.refreshPermissions();
        const persisted = refreshed.find((permission) =>
          permission.permission_type === "tab"
          && permission.resource_key === item.tabKey
          && permission.action === "access",
        );
        if (enabled ? persisted?.status !== "0" : persisted?.status === "0") {
          throw new Error(`后端未保存 ${item.tabKey} 权限，请检查权限注册配置`);
        }
        const unexpectedChanges = findUnexpectedTabPermissionChanges(
          permissionsBeforeSave,
          refreshed,
          item.tabKey,
          new Set(SC_NAV_PERMISSION_MAP.map((navItem) => navItem.tabKey)),
        );
        if (unexpectedChanges.length > 0) {
          const affectedNames = unexpectedChanges.map((resourceKey) => (
            SC_NAV_PERMISSION_MAP.find((navItem) => navItem.tabKey === resourceKey)?.name
            ?? resourceKey
          ));
          throw new Error(`后端同时修改了其他菜单权限：${affectedNames.join("、")}`);
        }
        showToast(enabled ? `已启用 ${item.name}` : `已禁用 ${item.name}`, "success");
      } catch (e: any) {
        console.error("[PermissionManagement] toggle tab failed:", e);
        showToast(`保存权限失败: ${e?.message || String(e)}`, "error");
      } finally {
        setSavingTabKey("");
      }
    },
    [auth.permissions, auth.refreshPermissions, saveOne, showToast],
  );

  const handleToggleFormAction = useCallback(
    async (
      formKey: string,
      formName: string,
      action: FormAction,
      enabled: boolean,
    ) => {
      if (!selectedItem) return;
      if (!auth.canIdentityTabAccess(selectedItem.tabKey)) {
        showToast("请先启用选项卡权限", "warning");
        return;
      }
      const actionLabel = getFormActions(formKey).find((a) => a.key === action)?.label ?? action;
      setSavingFormKey(`${formKey}:${action}`);
      try {
        await saveOne("form", formKey, formName, action, enabled ? "0" : "1");
        const refreshed = await auth.refreshPermissions();
        const persisted = refreshed.find((permission) =>
          permission.permission_type === "form"
          && permission.resource_key === formKey
          && permission.action === action,
        );
        if (enabled ? persisted?.status !== "0" : persisted?.status === "0") {
          throw new Error(`后端未保存 ${formKey}:${action} 权限，请检查权限注册配置`);
        }
        showToast(`${formName} ${actionLabel}权限已${enabled ? "启用" : "禁用"}`, "success");
      } catch (e: any) {
        showToast(e?.message || "操作失败", "error");
      } finally {
        setSavingFormKey("");
      }
    },
    [auth.canIdentityTabAccess, auth.refreshPermissions, saveOne, selectedItem, showToast],
  );

  /**
   * 三级选项卡的显示开关。
   *
   * WHY: 每个 form 分组对应侧边栏的一个三级选项卡。开关关闭时把该 form 的
   * 全部操作一并禁用（后端 my-access 不再返回该 form），侧边栏因此隐藏该项；
   * 开关打开则恢复全部操作。用「任一操作启用」反推开关状态，不需要额外的
   * 可见性字段，避免两套状态不一致。
   */
  const handleToggleFormEnabled = useCallback(
    async (formKey: string, formName: string, enabled: boolean) => {
      if (!selectedItem) return;
      if (!auth.canIdentityTabAccess(selectedItem.tabKey)) {
        showToast("请先启用选项卡权限", "warning");
        return;
      }
      setSavingFormKey(`${formKey}:__all__`);
      try {
        const actions = getFormActions(formKey).map((action) => action.key);
        // 顺序提交：并行写会让后端事务与随后的权限刷新互相竞争
        for (const action of actions) {
          await saveOne("form", formKey, formName, action, enabled ? "0" : "1");
        }
        await auth.refreshPermissions();
        showToast(
          enabled
            ? `${formName} 已开启，将显示在菜单中`
            : `${formName} 已关闭，菜单中将隐藏`,
          "success",
        );
      } catch (e: any) {
        showToast(e?.message || "操作失败", "error");
      } finally {
        setSavingFormKey("");
      }
    },
    [auth.canIdentityTabAccess, auth.refreshPermissions, saveOne, selectedItem, showToast],
  );

  // 当前选中的身份名称
  const currentIdentityName = useMemo(() => {
    const found = auth.identities.find((i) => i.value === auth.identityKey);
    return found?.label ?? auth.identityKey;
  }, [auth.identities, auth.identityKey]);

  // 专业管理员的数据范围由后端按用户所在服务中心实时计算（GET 短路），
  // 按身份固定保存会产生静默不一致，因此该身份不提供数据范围编辑，仅展示只读说明。
  const isSpecialtyIdentity = auth.identityKey === "market_specialty_admin";

  // 整体是否在加载
  const isPageLoading = auth.identitiesLoading || auth.schemaLoading;

  // ---- 渲染 ----

  return (
    <section className="perm-mgmt">
      {/* Toast 提示 */}
      {toast && (
        <div
          className={`perm-mgmt__toast perm-mgmt__toast--${toast.type}`}
          style={{
            position: "fixed",
            top: 16,
            right: 16,
            zIndex: 99999,
            padding: "10px 18px",
            borderRadius: 8,
            fontSize: 13,
            fontWeight: 500,
            color: "#fff",
            background:
              toast.type === "success"
                ? "var(--color-success)"
                : toast.type === "warning"
                  ? "var(--color-warning)"
                  : "var(--color-danger)",
            boxShadow: "0 4px 14px rgba(0,0,0,0.15)",
          }}
        >
          {toast.message}
        </div>
      )}

      {/* 头部 */}
      <div className="perm-mgmt__header">
        <div className="perm-mgmt__header-left">
          <h1>身份授权管理</h1>
          <p>按身份配置菜单访问权限、数据范围，以及为用户分配角色和区县</p>
        </div>
        <div className="perm-mgmt__header-right">
          <span className="perm-mgmt__identity-label">
            当前身份：{currentIdentityName || (auth.identitiesLoading ? "加载中..." : "无")}
          </span>
          <select
            className="perm-mgmt__identity-select"
            value={auth.identityKey}
            onChange={(e) => auth.setIdentityKey(e.target.value)}
            disabled={
              auth.identitiesLoading
              || auth.permissionsLoading
              || auth.dataScopeLoading
              || isPermissionSaving
              || auth.identities.length === 0
            }
          >
            {auth.identities.length === 0 && (
              <option value="">暂无可用身份</option>
            )}
            {auth.identities.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <button
            className="perm-mgmt__btn-refresh"
            onClick={auth.refreshAll}
            disabled={
              isPageLoading
              || auth.permissionsLoading
              || auth.dataScopeLoading
              || isPermissionSaving
            }
            type="button"
          >
            <Icon name="refresh" size={14} />
            刷新
          </button>
        </div>
      </div>

      {/* 主体 */}
      {isPageLoading ? (
        <div className="perm-mgmt__loading">
          <div className="perm-mgmt__spinner" />
          正在加载授权配置...
        </div>
      ) : (
        <div className="perm-mgmt__body">
          {/* 左侧菜单树 */}
          <nav className="perm-mgmt__nav">
            <div className="perm-mgmt__nav-title">菜单权限配置</div>
            {SC_NAV_PERMISSION_MAP.map((item) => {
              const isActive = item.navKey === selectedNavKey;
              const tabEnabled = auth.canIdentityTabAccess(item.tabKey);
              const schema = auth.schemaList.find((s) => s.tabKey === item.tabKey);

              return (
                <div
                  key={item.navKey}
                  className={classNames(
                    "perm-mgmt__nav-item",
                    isActive && "is-active",
                  )}
                  onClick={() => {
                    if (!isPermissionSaving && !auth.permissionsLoading) {
                      setSelectedNavKey(item.navKey);
                    }
                  }}
                >
                  <span className="perm-mgmt__nav-item-name">{item.name}</span>
                  <span
                    className={classNames(
                      "perm-mgmt__nav-status",
                      schema
                        ? tabEnabled
                          ? "perm-mgmt__nav-status--enabled"
                          : "perm-mgmt__nav-status--disabled"
                        : "perm-mgmt__nav-status--disabled",
                    )}
                  >
                    {!schema ? "未接入" : tabEnabled ? "已启用" : "已禁用"}
                  </span>
                </div>
              );
            })}
          </nav>

          {/* 右侧配置区 */}
          <div className="perm-mgmt__content">
            {/* 专业管理员：数据范围只读说明（不可按身份配置） */}
            {isSpecialtyIdentity && (
              <div className="perm-mgmt__scope-note" role="note">
                <strong>数据范围为系统自动计算，无需配置</strong>
                <p>
                  {auth.dataScope?.note
                    ?? "专业管理员实际范围=其所在第4级服务中心（按用户部门实时计算），非按身份固定。"}
                </p>
              </div>
            )}
            {/* 细粒度操作权限 */}
            {selectedItem ? (
              !selectedSchema ? (
                /* 未接入权限模型的菜单 */
                <div className="perm-mgmt__not-connected">
                  <h4>{selectedItem.name}</h4>
                  <p>
                    当前菜单已出现在主界面侧边栏中，但暂未接入权限模型，因此这里不提供单独配置。请联系管理员在 menu_registry.py 中添加对应的 tab_key 和 form_key。
                  </p>
                </div>
              ) : (
                /* 权限配置 */
                <>
                  {/* Tab 启用开关 */}
                  <div
                    className={classNames(
                      "perm-mgmt__tab-toggle",
                      auth.canIdentityTabAccess(selectedItem.tabKey) ? "is-enabled" : "is-disabled",
                    )}
                  >
                    <div className="perm-mgmt__tab-info">
                      <h3>
                        {selectedItem.name}
                        <span className="perm-mgmt__tab-key">{selectedSchema.tabKey}</span>
                      </h3>
                      <p>菜单路径：{selectedItem.name}</p>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span
                        className={classNames(
                          "perm-mgmt__tab-status",
                          auth.canIdentityTabAccess(selectedItem.tabKey)
                            ? "perm-mgmt__tab-status--on"
                            : "perm-mgmt__tab-status--off",
                        )}
                      >
                        {savingTabKey === selectedItem.tabKey
                          ? "处理中..."
                          : auth.canIdentityTabAccess(selectedItem.tabKey)
                            ? "已启用"
                            : "已禁用"}
                      </span>
                      <label className="perm-mgmt__toggle">
                        <input
                          type="checkbox"
                          checked={auth.canIdentityTabAccess(selectedItem.tabKey)}
                          disabled={isPermissionSaving || auth.permissionsLoading}
                          onChange={(e) => handleToggleTab(selectedItem, e.target.checked)}
                        />
                        <span className="perm-mgmt__toggle-slider" />
                      </label>
                    </div>
                  </div>

                  {/* 表单操作权限 */}
                  <div className="perm-mgmt__form-actions">
                    <div className="perm-mgmt__form-actions-header">
                      <span>细粒度操作权限</span>
                      <span style={{ fontSize: 11, fontWeight: 400, color: "var(--color-text-muted)" }}>
                        若上方模块被禁用，以下子权限将自动失效
                      </span>
                    </div>
                    <div className="perm-mgmt__form-actions-body">
                      {selectedSchema.forms.length === 0 ? (
                        <div className="perm-mgmt__empty">
                          <p>该模块暂无细粒度表单配置</p>
                        </div>
                      ) : (
                        selectedSchema.forms.map((form) => {
                          const actions = getFormActions(form.formKey);
                          const tabEnabled = auth.canIdentityTabAccess(selectedItem.tabKey);
                          const enabledActionCount = actions.filter((action) =>
                            auth.canIdentityFormAction(form.formKey, action.key),
                          ).length;
                          // 开关状态 = 该三级选项卡是否有任一启用的操作
                          const formEnabled = tabEnabled && enabledActionCount > 0;
                          const formSaving = savingFormKey === `${form.formKey}:__all__`;

                          return (
                          <div key={form.formKey} className="perm-mgmt__form-group">
                            <div className="perm-mgmt__form-group-header">
                              <span className="perm-mgmt__form-group-name">{form.formName}</span>
                              <span className="perm-mgmt__form-group-key">{form.formKey}</span>
                              <label
                                className="perm-mgmt__form-toggle"
                                title="开启后该选项卡显示在前端菜单中，关闭则隐藏"
                              >
                                <span
                                  className={classNames(
                                    "perm-mgmt__form-toggle-label",
                                    formEnabled && "is-on",
                                  )}
                                >
                                  {formSaving
                                    ? "处理中..."
                                    : formEnabled
                                      ? "已显示"
                                      : "已隐藏"}
                                </span>
                                <span className="perm-mgmt__toggle">
                                  <input
                                    type="checkbox"
                                    checked={formEnabled}
                                    disabled={
                                      !tabEnabled || isPermissionSaving || auth.permissionsLoading || formSaving
                                    }
                                    onChange={(e) =>
                                      handleToggleFormEnabled(
                                        form.formKey,
                                        form.formName,
                                        e.target.checked,
                                      )
                                    }
                                  />
                                  <span className="perm-mgmt__toggle-slider" />
                                </span>
                              </label>
                            </div>
                            <div className="perm-mgmt__action-grid">
                              {actions.map((action) => {
                                const busy = savingFormKey === `${form.formKey}:${action.key}`;
                                const checked =
                                  auth.canIdentityTabAccess(selectedItem.tabKey) &&
                                  auth.canIdentityFormAction(form.formKey, action.key);
                                const disabled =
                                  !auth.canIdentityTabAccess(selectedItem.tabKey) ||
                                  isPermissionSaving ||
                                  auth.permissionsLoading;

                                return (
                                  <label
                                    key={action.key}
                                    className={classNames(
                                      "perm-mgmt__action-item",
                                      checked && "is-checked",
                                      disabled && "is-disabled",
                                    )}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={disabled}
                                      onChange={(e) =>
                                        handleToggleFormAction(
                                          form.formKey,
                                          form.formName,
                                          action.key,
                                          e.target.checked,
                                        )
                                      }
                                    />
                                    <div>
                                      <div className="perm-mgmt__action-label">
                                        {action.label}
                                        {busy && (
                                          <span
                                            className="perm-mgmt__spinner"
                                            style={{
                                              display: "inline-block",
                                              width: 12,
                                              height: 12,
                                              marginLeft: 6,
                                              verticalAlign: "middle",
                                            }}
                                          />
                                        )}
                                      </div>
                                      <div className="perm-mgmt__action-desc">{action.desc}</div>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              )
            ) : (
              /* 未选中菜单 */
              <div className="perm-mgmt__empty">
                <div className="perm-mgmt__empty-icon">
                  <Icon name="check" size={40} />
                </div>
                <h4>选择一个菜单开始配置权限</h4>
                <p>从左侧菜单中选择一个页面，即可在此处配置其访问权限和操作权限。</p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
