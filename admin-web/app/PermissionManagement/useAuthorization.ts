/**
 * PermissionManagement/useAuthorization.ts — 授权状态管理 Hook
 *
 * 管理授权相关的所有状态：身份列表、权限 schema、当前身份的权限、数据范围、
 * 以及当前登录用户的访问能力。替代 JK 前端中 zustand store 的角色，
 * 适配 SC 前端的组件级状态管理模式。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getAuthorizationSchema,
  getIdentityDataScope,
  getMyAuthorizationAccess,
  listAuthorizationIdentities,
  listAuthorizationPermissions,
  type AuthorizationPermission,
  type AuthorizationTabSchema,
  type IdentityDataScope,
  type IdentityOption,
  type MyAuthorizationAccess,
} from "../Api/AuthorizationApi";
import {
  FORM_NAME_MAP,
  SC_NAV_PERMISSION_MAP,
  getFormActions,
  type FormAction,
} from "./navigation";

// ---------------------------------------------------------------------------
// 前端使用的 Tab Schema（扁平化）
// ---------------------------------------------------------------------------

export type TabPermissionSchema = {
  tabKey: string;
  tabName: string;
  forms: Array<{ formKey: string; formName: string }>;
};

/** 从 navigation.ts 构建本地 fallback schema（后端 schema 接口未部署时使用） */
function buildFallbackSchema(): TabPermissionSchema[] {
  return SC_NAV_PERMISSION_MAP.map((item) => ({
    tabKey: item.tabKey,
    tabName: item.name,
    forms: item.formKeys.map((formKey) => ({
      formKey,
      formName: FORM_NAME_MAP[formKey] ?? `${formKey}表单`,
    })),
  }));
}

/**
 * 合并后端 Schema 与前端导航契约。
 *
 * 后端名称优先；后端暂未部署、返回空 forms 或只返回部分 forms 时，
 * 使用本地配置补齐，避免整个细粒度权限区变成空白。
 */
export function mergeAuthorizationSchema(
  backendSchema: TabPermissionSchema[],
): TabPermissionSchema[] {
  const fallbackSchema = buildFallbackSchema();
  const backendTabs = new Map(
    backendSchema.map((tab) => [tab.tabKey, tab]),
  );
  const knownTabKeys = new Set(fallbackSchema.map((tab) => tab.tabKey));

  const mergedKnownTabs = fallbackSchema.map((fallbackTab) => {
    const backendTab = backendTabs.get(fallbackTab.tabKey);
    if (!backendTab) return fallbackTab;

    const backendForms = new Map(
      backendTab.forms.map((form) => [form.formKey, form]),
    );
    const knownFormKeys = new Set(
      fallbackTab.forms.map((form) => form.formKey),
    );
    const mergedForms = fallbackTab.forms.map((fallbackForm) => {
      const backendForm = backendForms.get(fallbackForm.formKey);
      if (!backendForm) return fallbackForm;
      return {
        formKey: backendForm.formKey,
        formName: backendForm.formName || fallbackForm.formName,
      };
    });

    backendTab.forms.forEach((form) => {
      if (!knownFormKeys.has(form.formKey)) mergedForms.push(form);
    });

    return {
      tabKey: backendTab.tabKey,
      tabName: backendTab.tabName || fallbackTab.tabName,
      forms: mergedForms,
    };
  });

  const backendOnlyTabs = backendSchema.filter(
    (tab) => !knownTabKeys.has(tab.tabKey),
  );
  return [...mergedKnownTabs, ...backendOnlyTabs];
}

/** SC 业务默认身份列表（后端 identities 接口未部署时的 fallback） */
const FALLBACK_IDENTITIES: IdentityOption[] = [
  { label: "超级管理员", value: "super_admin" },
  { label: "系统管理员", value: "system_admin" },
  { label: "市场管理员", value: "market_admin" },
  { label: "专业管理员", value: "market_specialty_admin" },
  { label: "集客管理员", value: "customer_admin" },
  { label: "云网管理员", value: "cloud_network_admin" },
  { label: "倒三角管理员", value: "inverted_triangle_admin" },
];

function toTabPermissionSchema(list: AuthorizationTabSchema[] = []): TabPermissionSchema[] {
  return list.map((item) => ({
    tabKey: item.tab_key,
    tabName: item.tab_name,
    forms: (item.forms || []).map((form: AuthorizationTabSchema["forms"][number]) => ({
      formKey: form.form_key,
      formName: form.form_name,
    })),
  }));
}

/** 兼容后端将 status 返回为数字 0/1，避免严格比较导致已启用显示为关闭。 */
export function normalizeAuthorizationPermissions(
  list: AuthorizationPermission[] = [],
): AuthorizationPermission[] {
  const uniquePermissions = new Map<string, AuthorizationPermission>();

  list.forEach((item) => {
    const normalized: AuthorizationPermission = {
      ...item,
      status: String(item.status) === "0" ? "0" : "1",
    };
    const key = `${normalized.permission_type}:${normalized.resource_key}:${normalized.action}`;
    const current = uniquePermissions.get(key);
    if (!current || isNewerPermission(normalized, current)) {
      uniquePermissions.set(key, normalized);
    }
  });

  return [...uniquePermissions.values()];
}

/** 保存一个 Tab 后，检查后端是否意外改变了其他 Tab。 */
export function findUnexpectedTabPermissionChanges(
  before: AuthorizationPermission[],
  after: AuthorizationPermission[],
  targetResourceKey: string,
  managedResourceKeys?: ReadonlySet<string>,
): string[] {
  const enabledMap = (list: AuthorizationPermission[]) => new Map(
    list
      .filter((item) => item.permission_type === "tab" && item.action === "access")
      .map((item) => [item.resource_key, String(item.status) === "0"]),
  );
  const beforeMap = enabledMap(before);
  const afterMap = enabledMap(after);
  const keys = new Set([...beforeMap.keys(), ...afterMap.keys()]);

  return [...keys].filter((resourceKey) => (
    resourceKey !== targetResourceKey
    && (!managedResourceKeys || managedResourceKeys.has(resourceKey))
    && (beforeMap.get(resourceKey) ?? false) !== (afterMap.get(resourceKey) ?? false)
  ));
}

function isNewerPermission(
  candidate: AuthorizationPermission,
  current: AuthorizationPermission,
): boolean {
  const candidateTime = Date.parse(candidate.update_time ?? "");
  const currentTime = Date.parse(current.update_time ?? "");
  const candidateHasTime = Number.isFinite(candidateTime);
  const currentHasTime = Number.isFinite(currentTime);

  if (candidateHasTime || currentHasTime) {
    if (candidateHasTime !== currentHasTime) return candidateHasTime;
    if (candidateTime !== currentTime) return candidateTime > currentTime;
  }

  const candidateId = Number(candidate.permission_id);
  const currentId = Number(current.permission_id);
  const candidateHasId = Number.isFinite(candidateId);
  const currentHasId = Number.isFinite(currentId);
  if (candidateHasId || currentHasId) {
    if (candidateHasId !== currentHasId) return candidateHasId;
    if (candidateId !== currentId) return candidateId > currentId;
  }

  // 无版本字段时以接口最后返回的记录为准，保证展示和后续更新使用同一条。
  return true;
}

// ---------------------------------------------------------------------------
// Hook 类型
// ---------------------------------------------------------------------------

export type UseAuthorizationReturn = {
  /** 可用身份（角色）列表 */
  identities: IdentityOption[];
  /** 授权 schema（Tab 和表单定义） */
  schemaList: TabPermissionSchema[];
  /** 当前选中身份的权限列表 */
  permissions: AuthorizationPermission[];
  /** 当前选中身份的数据范围 */
  dataScope: IdentityDataScope | null;
  /** 当前登录用户的授权访问信息 */
  myAccess: MyAuthorizationAccess | null;

  /** 加载中标志 */
  identitiesLoading: boolean;
  schemaLoading: boolean;
  permissionsLoading: boolean;
  dataScopeLoading: boolean;
  myAccessLoading: boolean;

  /** 当前选中的身份 key */
  identityKey: string;
  setIdentityKey: (key: string) => void;

  /** 判断当前登录用户是否有某 Tab 的访问权限 */
  canTabAccess: (tabKey: string) => boolean;
  /** 判断当前登录用户是否有某表单的某操作权限 */
  canFormAction: (formKey: string, action: FormAction) => boolean;
  /** 判断指定身份是否有某 Tab 的访问权限 */
  canIdentityTabAccess: (tabKey: string) => boolean;
  /** 判断指定身份是否有某表单的某操作权限 */
  canIdentityFormAction: (formKey: string, action: FormAction) => boolean;

  /** 重新加载所有数据 */
  refreshAll: () => Promise<void>;
  /** 重新加载当前身份的权限列表 */
  refreshPermissions: () => Promise<AuthorizationPermission[]>;
  /** 重新加载当前身份的数据范围 */
  refreshDataScope: () => Promise<void>;
};

// ---------------------------------------------------------------------------
// Hook 实现
// ---------------------------------------------------------------------------

export function useAuthorization(): UseAuthorizationReturn {
  // 数据状态
  const [identities, setIdentities] = useState<IdentityOption[]>([]);
  const [schemaList, setSchemaList] = useState<TabPermissionSchema[]>([]);
  const [permissions, setPermissions] = useState<AuthorizationPermission[]>([]);
  const [dataScope, setDataScope] = useState<IdentityDataScope | null>(null);
  const [myAccess, setMyAccess] = useState<MyAuthorizationAccess | null>(null);

  // 加载状态
  const [identitiesLoading, setIdentitiesLoading] = useState(false);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [dataScopeLoading, setDataScopeLoading] = useState(false);
  const [myAccessLoading, setMyAccessLoading] = useState(false);

  // 选中身份
  const [identityKey, setIdentityKey] = useState("");

  // 防止重复加载
  const loadedRef = useRef(false);
  // 身份切换或重复刷新时，只允许最后一次请求更新界面。
  const permissionsRequestRef = useRef(0);
  const dataScopeRequestRef = useRef(0);

  // ---- 加载函数 ----

  const loadIdentities = useCallback(async () => {
    setIdentitiesLoading(true);
    try {
      const raw = await listAuthorizationIdentities();
      const data: IdentityOption[] = Array.isArray(raw) ? raw : [];
      // 后端无数据时使用本地 fallback
      const list = data.length > 0 ? data : FALLBACK_IDENTITIES;
      setIdentities(list);
      // 默认选中超级管理员或第一个
      setIdentityKey((prev) => {
        if (list.some((item) => item.value === prev)) return prev;
        const preferred = list.find(
          (item) =>
            (item as any)?.role_key === "admin" ||
            (item as any)?.role_id === 1 ||
            item?.label === "超级管理员",
        );
        return preferred?.value ?? list[0].value;
      });
    } catch {
      // 后端异常时也用本地 fallback
      setIdentities(FALLBACK_IDENTITIES);
      setIdentityKey(FALLBACK_IDENTITIES[0].value);
    } finally {
      setIdentitiesLoading(false);
    }
  }, []);

  const loadSchema = useCallback(async () => {
    setSchemaLoading(true);
    try {
      const raw = await getAuthorizationSchema();
      const data = Array.isArray(raw) ? raw : [];
      const backendSchema = toTabPermissionSchema(data);
      setSchemaList(mergeAuthorizationSchema(backendSchema));
    } catch {
      // 后端异常时也使用本地 fallback
      setSchemaList(buildFallbackSchema());
    } finally {
      setSchemaLoading(false);
    }
  }, []);

  const loadPermissions = useCallback(async (throwOnError = false): Promise<AuthorizationPermission[]> => {
    if (!identityKey) return [];
    const requestId = ++permissionsRequestRef.current;
    const requestedIdentityKey = identityKey;
    setPermissionsLoading(true);
    try {
      const raw = await listAuthorizationPermissions(requestedIdentityKey);
      const data = Array.isArray(raw) ? raw : [];
      const normalized = normalizeAuthorizationPermissions(data);
      if (requestId === permissionsRequestRef.current) {
        setPermissions(normalized);
      }
      return normalized;
    } catch (error) {
      if (requestId === permissionsRequestRef.current) {
        setPermissions([]);
      }
      if (throwOnError) throw error;
      return [];
    } finally {
      if (requestId === permissionsRequestRef.current) {
        setPermissionsLoading(false);
      }
    }
  }, [identityKey]);

  const loadDataScope = useCallback(async () => {
    if (!identityKey) return;
    const requestId = ++dataScopeRequestRef.current;
    const requestedIdentityKey = identityKey;
    setDataScopeLoading(true);
    try {
      const data = await getIdentityDataScope(requestedIdentityKey);
      if (requestId === dataScopeRequestRef.current) {
        setDataScope(data || null);
      }
    } catch {
      if (requestId === dataScopeRequestRef.current) {
        setDataScope(null);
      }
    } finally {
      if (requestId === dataScopeRequestRef.current) {
        setDataScopeLoading(false);
      }
    }
  }, [identityKey]);

  const selectIdentityKey = useCallback((key: string) => {
    // 先清空上一身份的数据，避免新请求完成前显示并误操作旧权限。
    permissionsRequestRef.current += 1;
    dataScopeRequestRef.current += 1;
    setPermissions([]);
    setDataScope(null);
    setPermissionsLoading(Boolean(key));
    setDataScopeLoading(Boolean(key));
    setIdentityKey(key);
  }, []);

  const loadMyAccess = useCallback(async () => {
    setMyAccessLoading(true);
    try {
      const raw = await getMyAuthorizationAccess();
      if (raw && typeof raw === "object") {
        setMyAccess({
          identity: raw.identity ?? "",
          tabs: Array.isArray(raw.tabs) ? raw.tabs : [],
          forms: raw.forms && typeof raw.forms === "object" ? raw.forms : {},
          role_keys: Array.isArray(raw.role_keys) ? raw.role_keys : [],
        });
      } else {
        setMyAccess(null);
      }
    } catch {
      setMyAccess(null);
    } finally {
      setMyAccessLoading(false);
    }
  }, []);

  // ---- 初始化加载 ----

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;

    void (async () => {
      await Promise.all([loadIdentities(), loadSchema(), loadMyAccess()]);
    })();
  }, [loadIdentities, loadMyAccess, loadSchema]);

  // 切换身份时重新加载权限和数据范围
  useEffect(() => {
    loadPermissions();
    loadDataScope();
  }, [loadPermissions, loadDataScope]);

  // ---- 权限判断 ----

  const permissionMap = useMemo(() => {
    const map = new Map<string, AuthorizationPermission>();
    permissions.forEach((item) => {
      map.set(`${item.permission_type}:${item.resource_key}:${item.action}`, item);
    });
    return map;
  }, [permissions]);

  /** 当前登录用户的 tab 权限集合 */
  const myTabSet = useMemo(() => new Set(myAccess?.tabs ?? []), [myAccess]);

  /** 当前登录用户的 form 权限集合 */
  const myFormMap = useMemo(() => myAccess?.forms ?? {}, [myAccess]);

  const canTabAccess = useCallback(
    (tabKey: string): boolean => {
      if (!myAccess) return true; // 未加载时默认放行
      if (!myAccess.tabs?.length) return tabKey === "map_management";
      return myTabSet.has(tabKey);
    },
    [myAccess, myTabSet],
  );

  const canFormAction = useCallback(
    (formKey: string, action: FormAction): boolean => {
      if (!myAccess) return true;
      const allowedActions = myFormMap[formKey] || [];
      return allowedActions.includes(action);
    },
    [myAccess, myFormMap],
  );

  const canIdentityTabAccess = useCallback(
    (tabKey: string): boolean => {
      return permissionMap.get(`tab:${tabKey}:access`)?.status === "0";
    },
    [permissionMap],
  );

  const canIdentityFormAction = useCallback(
    (formKey: string, action: FormAction): boolean => {
      return permissionMap.get(`form:${formKey}:${action}`)?.status === "0";
    },
    [permissionMap],
  );

  // ---- 刷新 ----

  const refreshAll = useCallback(async () => {
    await Promise.all([
      loadIdentities(),
      loadSchema(),
      loadMyAccess(),
      loadPermissions(),
      loadDataScope(),
    ]);
  }, [loadDataScope, loadIdentities, loadMyAccess, loadPermissions, loadSchema]);

  const refreshPermissions = useCallback(async (): Promise<AuthorizationPermission[]> => {
    return loadPermissions(true);
  }, [loadPermissions]);

  const refreshDataScope = useCallback(async () => {
    await loadDataScope();
  }, [loadDataScope]);

  return {
    identities,
    schemaList,
    permissions,
    dataScope,
    myAccess,
    identitiesLoading,
    schemaLoading,
    permissionsLoading,
    dataScopeLoading,
    myAccessLoading,
    identityKey,
    setIdentityKey: selectIdentityKey,
    canTabAccess,
    canFormAction,
    canIdentityTabAccess,
    canIdentityFormAction,
    refreshAll,
    refreshPermissions,
    refreshDataScope,
  };
}
