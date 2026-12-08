/**
 * Api/AuthorizationApi — 身份授权管理接口客户端
 *
 * 对应后端 /api/sys/system/authorization/* 端点。
 * 全部使用 ApiBaseClient 的 fetchJsonData / postJsonMessage / putJsonMessage，
 * 它们内部自动处理 AES-256-GCM 解密和错误抛出。
 */

import {
  fetchJsonData,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
} from "../shared/ApiBaseClient";

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

export type IdentityOption = { label: string; value: string };

export type AuthorizationPermission = {
  permission_id?: number;
  identity_key: string;
  identity_name?: string;
  permission_type: "tab" | "form";
  resource_key: string;
  resource_name: string;
  action: string;
  status: "0" | "1";
  update_time?: string | null;
};

export type AuthorizationFormSchema = { form_key: string; form_name: string };

export type AuthorizationTabSchema = {
  tab_key: string;
  tab_name: string;
  forms: AuthorizationFormSchema[];
};

export type DistrictDept = { dept_id: number; dept_name: string };

export type IdentityDataScope = {
  /** 身份 key（后端短路响应等场景回显） */
  identity?: string;
  data_scope: string;
  dept_ids: number[];
  districts: DistrictDept[];
  /** 范围级别：specialty 表示按用户所在服务中心实时计算 */
  scope_level?: string;
  /** 后端附加说明（如专业管理员范围说明） */
  note?: string;
};

export type PhoneUser = {
  user_id: number;
  user_name: string;
  nick_name: string;
  phonenumber: string;
  dept_id: number | null;
  dept_name: string;
  current_role_id: number | null;
  current_role_name: string;
  current_role_key: string | null;
};

export type MyAuthorizationAccess = {
  identity: string;
  tabs: string[];
  forms: Record<string, string[]>;
  role_keys: string[];
};

// ---------------------------------------------------------------------------
// API 函数
// ---------------------------------------------------------------------------

/** 获取可用身份（角色）列表 */
export async function listAuthorizationIdentities(): Promise<IdentityOption[]> {
  return fetchJsonData<IdentityOption[]>(
    "/api/sys/system/authorization/identities",
    "获取身份列表失败",
  );
}

/** 获取授权 schema（Tab 和表单定义） */
export async function getAuthorizationSchema(): Promise<AuthorizationTabSchema[]> {
  return fetchJsonData<AuthorizationTabSchema[]>(
    "/api/sys/system/authorization/schema",
    "获取授权 Schema 失败",
  );
}

/** 获取指定身份的权限列表 */
export async function listAuthorizationPermissions(
  identityKey: string,
): Promise<AuthorizationPermission[]> {
  return fetchJsonData<AuthorizationPermission[]>(
    `/api/sys/system/authorization/list?identity_key=${encodeURIComponent(identityKey)}`,
    "获取权限列表失败",
  );
}

/** 保存单条权限 */
export async function saveAuthorizationPermission(payload: {
  permission_id?: number;
  identity_key: string;
  permission_type: "tab" | "form";
  resource_key: string;
  resource_name: string;
  action: string;
  status: "0" | "1";
}): Promise<string> {
  console.log("[AuthorizationApi] saveAuthorizationPermission payload:", payload);
  try {
    const result = await postJsonMessage("/api/sys/system/authorization/save", payload, "保存权限失败");
    console.log("[AuthorizationApi] save result:", result);
    return result;
  } catch (e: any) {
    console.error("[AuthorizationApi] save error:", e);
    throw e;
  }
}

/** 获取身份的数据范围 */
export async function getIdentityDataScope(
  identityKey: string,
): Promise<IdentityDataScope | null> {
  return fetchJsonData<IdentityDataScope>(
    `/api/sys/system/authorization/data-scope/${encodeURIComponent(identityKey)}`,
    "获取数据范围失败",
  );
}

/** 保存身份的数据范围 */
export async function saveIdentityDataScope(
  identityKey: string,
  scopeType: string,
  deptIds: number[],
): Promise<string> {
  return putJsonMessage(
    "/api/sys/system/authorization/data-scope",
    { identity_key: identityKey, scope_type: scopeType, dept_ids: deptIds },
    "保存数据范围失败",
  );
}

/** 按手机号搜索用户 */
export async function searchUsersByPhone(phone: string): Promise<PhoneUser[]> {
  return fetchJsonData<PhoneUser[]>(
    `/api/sys/system/authorization/user-by-phone?phone=${encodeURIComponent(phone)}`,
    "搜索用户失败",
  );
}

/** 给用户分配身份（角色） */
export async function setUserIdentity(userId: number, identityKey: string): Promise<string> {
  return putJsonMessage(
    "/api/sys/system/authorization/user-identity",
    { user_id: userId, identity_key: identityKey },
    "分配身份失败",
  );
}

/** 给用户分配部门 */
export async function setUserDept(userId: number, deptId: number | null): Promise<string> {
  return putJsonMessage(
    "/api/sys/system/authorization/user-dept",
    { user_id: userId, dept_id: deptId },
    "分配部门失败",
  );
}

/** 获取当前登录用户的授权访问信息 */
export async function getMyAuthorizationAccess(): Promise<MyAuthorizationAccess | null> {
  return fetchJsonData<MyAuthorizationAccess>(
    "/api/sys/system/authorization/my-access",
    "获取当前用户权限失败",
  );
}
