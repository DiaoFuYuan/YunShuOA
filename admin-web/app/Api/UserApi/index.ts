import {
  buildApiUrl,
  buildQueryString,
  deleteJsonMessage,
  encryptedFetch,
  fetchJsonResponse,
  fetchPageRows,
  postJsonMessage,
  putJsonMessage,
  readApiJsonResponse,
} from "../shared/ApiBaseClient";
import { getPublicKey, rsaEncrypt } from "../LoginApi";

/**
 * Api/UserApi — 系统用户接口客户端
 *
 * 对应后端 /api/sys/system/user/*。
 */

/** 用户信息（前端派发抽屉使用的稳定形状） */
export type User = {
  id: number;
  account: string;
  nickname: string | null;
  realName: string | null;
  gender: string | null;
  role: string;
  department: string | null;
  position: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  lastLogin: string | null;
  createdAt: string;
  updatedAt: string;
  workOrderNo: string | null;
};

/** 部门层级树节点（前端级联筛选使用的稳定形状） */
export type DepartmentNode = {
  name: string;
  deptId: number;
  userCount: number;
  children: DepartmentNode[];
};

export type PersonnelType = "0" | "1";

type ManagedUserFetchOptions = {
  signal?: AbortSignal;
};

type ManagedUserCacheOptions = {
  forceRefresh?: boolean;
};

export type ManagedUser = User & {
  avatar: string | null;
  deptId: number | null;
  postType: string | null;
  roleIds: number[];
  workType: PersonnelType;
};

export type MarketDepartment = {
  id: number;
  name: string;
  path: string;
};

export type ManagedRoleOption = {
  id: number;
  name: string;
  selected: boolean;
};

const MANAGED_MARKET_USERS_CACHE_KEY = "dash:sc-center:managed-market-users";

let managedMarketUsersCache: ManagedUser[] | null = readManagedMarketUsersSessionCache();
let managedMarketUsersRequest: Promise<ManagedUser[]> | null = null;
let managedMarketUsersGeneration = 0;
let marketDepartmentsCache: MarketDepartment[] | null = null;
let marketDepartmentsRequest: Promise<MarketDepartment[]> | null = null;

export type ManagedUserPayload = {
  account: string;
  deptId: number | null;
  email: string;
  gender: string;
  nickname: string;
  password?: string;
  phone: string;
  postType: string;
  realName: string;
  roleIds?: number[];
  status: "0" | "1";
  workType: PersonnelType;
  workOrderNo: string;
};

type SysUserRecord = Record<string, unknown>;
type SysDeptTreeNode = Record<string, unknown> & {
  children?: SysDeptTreeNode[];
  childList?: SysDeptTreeNode[];
  deptList?: SysDeptTreeNode[];
  nodes?: SysDeptTreeNode[];
};

type SysUserListResponse = {
  code?: number;
  msg?: string;
  message?: string;
  rows?: SysUserRecord[];
  total?: number;
  data?: {
    rows?: SysUserRecord[];
    total?: number;
    items?: SysUserRecord[];
    list?: SysUserRecord[];
    records?: SysUserRecord[];
  } | SysUserRecord[];
};

type SysUserDetailResponse = {
  code?: number;
  msg?: string;
  message?: string;
  data?: SysUserRecord;
  user?: SysUserRecord;
};

type SysDeptTreeResponse = {
  code?: number;
  msg?: string;
  message?: string;
  data?: SysDeptTreeNode[] | Record<string, unknown>;
  depts?: SysDeptTreeNode[];
};

/** 显示名：realName 优先，回退 nickname，再回退 account */
export function userDisplayName(
  user: Pick<User, "realName" | "nickname" | "account">,
): string {
  return user.realName || user.nickname || user.account;
}

/** 获取部门层级树（四级：市级/区县/部门/服务中心） */
export async function fetchDepartmentHierarchy(): Promise<DepartmentNode[]> {
  const json = await fetchJson<SysDeptTreeResponse>("/api/sys/system/user/deptTree");
  assertSuccess(json, "获取部门层级失败");
  const rawNodes = readDeptTreeNodes(json.data) ?? json.depts ?? [];
  return normalizeSysDeptTree(rawNodes);
}

// ---- 全量部门树（/api/sys/system/dept/list） ----

/** 部门原始记录（后端返回的树形结构） */
export type SysDept = {
  dept_id: number;
  parent_id?: number | null;
  dept_name: string;
  dept_full_name?: string | null;
  order_num?: number | null;
  leader?: string | null;
  phone?: string | null;
  email?: string | null;
  status?: "0" | "1" | null;
  create_time?: string | null;
  children?: SysDept[];
};

type DeptListResponse = {
  code?: number;
  msg?: string;
  message?: string;
  data?: SysDept[];
};

/** 获取全量部门树（支持按名称和状态筛选） */
export async function fetchDeptList(query?: {
  deptName?: string;
  status?: string;
}): Promise<SysDept[]> {
  const params: Record<string, string> = {};
  if (query?.deptName) params.dept_name = query.deptName;
  if (query?.status !== undefined && query.status !== "") params.status = query.status;

  const queryString = buildQueryString(params);
  const path = `/api/sys/system/dept/list${queryString ? `?${queryString}` : ""}`;
  const json = await fetchJson<DeptListResponse>(path);
  assertSuccess(json, "获取部门列表失败");
  return Array.isArray(json.data) ? json.data : [];
}

// ---- 部门 CRUD ----

export type CreateDeptPayload = {
  parent_id: number;
  dept_name: string;
  order_num: number;
  leader?: string;
  phone?: string;
  email?: string;
  status?: "0" | "1";
};

/** 新增部门 */
export async function createDept(payload: CreateDeptPayload): Promise<string> {
  const message = await postJsonMessage("/api/sys/system/dept", payload, "新增部门失败");
  return message;
}

/** 删除部门（支持逗号分隔的多 ID） */
export async function deleteDepts(deptIds: string): Promise<string> {
  const message = await deleteJsonMessage(`/api/sys/system/dept/${deptIds}`, "删除部门失败");
  return message;
}

export type UserPageResult = {
  users: User[];
  total: number;
  pageNum: number;
  pageSize: number;
  hasMore: boolean;
};

export type UserFilter = {
  city?: string;
  county?: string;
  dept?: string;
  center?: string;
  keyword?: string;
};

/**
 * 根据筛选条件构建 dept_path 参数。
 * 优先级：center > dept > county（取最具体的路径）
 * 下拉框显示格式为 "A / B / C"，API 需要 "A/B/C"，去掉空格。
 */
function buildDeptPath(filter?: UserFilter): string {
  const selected = [filter?.center, filter?.dept, filter?.county, filter?.city]
    .map(normalizeDeptPath)
    .find(Boolean);
  if (!selected) return "";

  if (selected.includes("/")) return selected;

  const levels = [filter?.city, filter?.county, filter?.dept, filter?.center]
    .map(normalizeDeptPath)
    .filter(Boolean);
  return Array.from(new Set(levels)).join("/");
}

function normalizeDeptPath(path: string | undefined): string {
  return (path ?? "")
    .split("/")
    .map((level) => level.trim())
    .filter(Boolean)
    .join("/");
}

function normalizeSearchKeyword(keyword: string | undefined): string {
  return (keyword ?? "").trim();
}

/**
 * 根据部门路径获取用户列表（需登录且具备 system:user:list 权限，由后端校验）。
 * API: /api/sc/system/dept_user/listByDeptPath?dept_path=遂宁分公司/船山分公司&page_num=1&page_size=100
 * 返回该部门及其子部门下的所有用户。
 */
export async function fetchUsersPage(
  pageNum: number,
  pageSize: number,
  filter?: UserFilter,
): Promise<UserPageResult> {
  const deptPath = buildDeptPath(filter);
  const keyword = normalizeSearchKeyword(filter?.keyword);
  if (!deptPath) {
    // listByDeptPath 后端要求 dept_path。没有选择部门时不发 keyword-only 请求，
    // 避免接口返回 422；搜索词只在已加载的部门用户列表里做本地过滤。
    return { users: [], total: 0, pageNum, pageSize, hasMore: false };
  }

  const query: Record<string, string | number> = {
    page_num: pageNum,
    page_size: pageSize,
  };
  if (deptPath) query.dept_path = deptPath;
  if (keyword) query.keyword = keyword;

  const queryString = buildQueryString(query);
  const json = await fetchJson<SysUserListResponse>(`/api/sc/system/dept_user/listByDeptPath?${queryString}`);
  const rows = readUserRows(json).map(normalizeSysUser);
  const total = readUserTotal(json, rows.length);

  return {
    users: rows,
    total,
    pageNum,
    pageSize,
    hasMore: pageNum * pageSize < total,
  };
}

/**
 * 用户管理列表读取共享管理库 sys_AppData.sys_user。
 * work_type: 0=自有人员，1=三方人员；dept=市场部用于后端层级筛选。
 */
export async function fetchManagedMarketUsers(
  workType: PersonnelType,
  options?: ManagedUserFetchOptions,
): Promise<ManagedUser[]> {
  const users = await fetchAllManagedMarketUsers(options);
  return users.filter((user) => user.workType === workType);
}

/**
 * 一次加载市场部的全部人员，调用方可在内存中按 workType 切换。
 * 这样自有/三方页签不会重复下载同一批 sys_user 数据。
 */
export async function fetchAllManagedMarketUsers(
  options?: ManagedUserFetchOptions,
): Promise<ManagedUser[]> {
  // sys_user 列表会为每名用户组装角色信息；无条件读取全部用户会触发大量无用查询。
  // 先从部门树拿到真实的"市场部"节点，再按 deptId（后端同时包含子部门）并发读取，
  // 让数据库只处理用户管理页真正需要的人员，并在合并时按 userId 去重。
  const marketDepartments = await fetchMarketDepartments(options);
  if (marketDepartments.length === 0) {
    throw new Error("未找到市场部部门信息");
  }
  const rowGroups: SysUserRecord[][] = [];
  const departmentConcurrency = 4;
  try {
    for (let index = 0; index < marketDepartments.length; index += departmentConcurrency) {
      const batch = marketDepartments.slice(index, index + departmentConcurrency);
      rowGroups.push(...await Promise.all(
        batch.map((department) => fetchManagedRowsForDepartment(department, options)),
      ));
    }
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    // 某个部门查询异常时不能返回不完整名单；退回单次全量读取保证数据完整。
    rowGroups.length = 0;
    rowGroups.push(await fetchAllManagedUserRows({}, options));
  }
  const rows = Array.from(
    new Map(
      rowGroups
        .flat()
        .map((row) => [readNumber(row.user_id ?? row.userId ?? row.id), row] as const),
    ).values(),
  );

  // WHY: deptId 精确查询路径命中时用户必然属于市场部层级，不需要 department
  // 字符串校验；仅在 deptId 查询全部失败回退全量读取时才用 deptId + 字符串
  // 双重校验，避免 sys_user.department 只存叶节点名（如"凯旋服务中心"）
  // 导致 isMarketDepartment 误判过滤。
  const marketDeptIds = new Set(marketDepartments.map((dept) => dept.id));
  return rows
    .map(normalizeManagedSysUser)
    .filter((user) =>
      isMarketDepartment(user.department) || (user.deptId !== null && marketDeptIds.has(user.deptId)),
    );
}

async function fetchManagedRowsForDepartment(
  department: MarketDepartment,
  options?: ManagedUserFetchOptions,
): Promise<SysUserRecord[]> {
  try {
    return await fetchAllManagedUserRows({ deptId: department.id }, options);
  } catch (error) {
    if (options?.signal?.aborted) throw error;
  }

  try {
    // WHY: 线上部分后端版本在 dept_id 过滤时会触发 500，但 dept=市场部 仍能正常返回
    // 同一批人员。这里先回退到更窄的名称过滤，只有再次失败时才走全量查询，尽量减轻后端压力。
    return await fetchAllManagedUserRows({ dept: department.name }, options);
  } catch (error) {
    if (options?.signal?.aborted) throw error;
  }

  return fetchAllManagedUserRows({}, options);
}

/**
 * 读取当前会话内的市场部用户缓存。
 * 页面切走后 UserManagement 会被卸载，因此缓存必须放在组件生命周期之外。
 */
export function getCachedManagedMarketUsers(): ManagedUser[] | null {
  return managedMarketUsersCache;
}

/**
 * 用户管理页的会话级缓存入口。
 * 普通进入页面直接复用缓存；手动刷新或数据变更后可强制重新请求。
 */
export async function fetchCachedManagedMarketUsers(
  options: ManagedUserCacheOptions = {},
): Promise<ManagedUser[]> {
  if (!options.forceRefresh && managedMarketUsersCache && managedMarketUsersCache.length > 0) {
    return managedMarketUsersCache;
  }

  // WHY: forceRefresh 时必须发起全新请求，不能复用之前缓存或在途请求。
  // 之前在途请求返回的是新增/编辑/删除前的旧数据，直接返回会导致页面看不到最新变更。
  if (options.forceRefresh) {
    managedMarketUsersRequest = null;
  }

  if (managedMarketUsersRequest) return managedMarketUsersRequest;

  const generation = ++managedMarketUsersGeneration;
  const request = fetchAllManagedMarketUsers()
    .then((rows) => {
      // WHY: 只有在当前请求是最新一次 fetch 时才写入缓存，
      // 避免旧请求（forceRefresh 前发起的）返回后覆盖新数据。
      if (generation === managedMarketUsersGeneration) {
        managedMarketUsersCache = rows;
        writeManagedMarketUsersSessionCache(rows);
      }
      return rows;
    })
    .finally(() => {
      if (managedMarketUsersRequest === request) {
        managedMarketUsersRequest = null;
      }
    });
  managedMarketUsersRequest = request;
  return request;
}

/** 仅供退出登录、权限上下文切换或测试时主动清空会话缓存。 */
export function clearManagedMarketUsersCache(): void {
  managedMarketUsersCache = null;
  managedMarketUsersRequest = null;
  managedMarketUsersGeneration += 1;
  marketDepartmentsCache = null;
  marketDepartmentsRequest = null;
  try {
    window.sessionStorage?.removeItem(MANAGED_MARKET_USERS_CACHE_KEY);
  } catch {
    // 浏览器禁用会话存储时仍保留内存缓存能力。
  }
}

function readManagedMarketUsersSessionCache(): ManagedUser[] | null {
  try {
    const raw = window.sessionStorage?.getItem(MANAGED_MARKET_USERS_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    // WHY: 用户管理理论上不应长期稳定为"0 人"。一旦某次异常响应被缓存成空数组，
    // 页面会持续显示空白且不再自恢复，所以这里把空列表视为"待重新校验"。
    return parsed.length > 0 && parsed.every(isManagedUserCacheRow) ? parsed : null;
  } catch {
    return null;
  }
}

function writeManagedMarketUsersSessionCache(rows: ManagedUser[]): void {
  try {
    if (rows.length === 0) {
      window.sessionStorage?.removeItem(MANAGED_MARKET_USERS_CACHE_KEY);
      return;
    }
    window.sessionStorage?.setItem(MANAGED_MARKET_USERS_CACHE_KEY, JSON.stringify(rows));
  } catch {
    // 存储空间不足或被禁用时退回当前模块的内存缓存。
  }
}

function isManagedUserCacheRow(value: unknown): value is ManagedUser {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<ManagedUser>;
  return typeof row.id === "number"
    && typeof row.account === "string"
    && (row.workType === "0" || row.workType === "1");
}

async function fetchAllManagedUserRows(
  filter: { dept?: string; deptId?: number },
  options?: ManagedUserFetchOptions,
): Promise<SysUserRecord[]> {
  // 后端会对每页用户做完整字段组装和加密；单页 1000 条时首屏需要等待
  // 一个很大的响应，且市场部人员只能在响应后由前端筛选。拆成较小分页后，
  // 首页更快返回，其余分页并发读取，仍保证所有有权限的数据完整加载。
  const pageSize = 250;
  const pageConcurrency = 6;
  const query = {
    page_num: 1,
    page_size: pageSize,
    ...(filter.dept ? { dept: filter.dept } : {}),
    ...(filter.deptId ? { dept_id: filter.deptId } : {}),
  };
  const firstPage = await fetchPageRows<SysUserRecord>(
    "/api/sys/system/user/list",
    query,
    "获取市场部用户失败",
    options,
  );
  const rows = [...firstPage.rows];
  const pageCount = Math.ceil(firstPage.total / pageSize);
  for (let startPage = 2; startPage <= pageCount; startPage += pageConcurrency) {
    const endPage = Math.min(pageCount, startPage + pageConcurrency - 1);
    const pageNumbers = Array.from(
      { length: endPage - startPage + 1 },
      (_, index) => startPage + index,
    );
    const pages = await Promise.all(
      pageNumbers.map((pageNum) => fetchPageRows<SysUserRecord>(
        "/api/sys/system/user/list",
        { ...query, page_num: pageNum },
        "获取市场部用户失败",
        options,
      )),
    );
    for (const page of pages) rows.push(...page.rows);
  }
  return rows;
}

/** 获取市场部部门节点及其子节点（服务中心等），用于创建用户时选择归属部门。 */
export async function fetchMarketDepartments(
  options?: ManagedUserFetchOptions,
): Promise<MarketDepartment[]> {
  const cacheable = !options?.signal;
  if (cacheable && marketDepartmentsCache) return marketDepartmentsCache;
  if (cacheable && marketDepartmentsRequest) return marketDepartmentsRequest;

  const request = fetchJson<SysDeptTreeResponse>("/api/sys/system/user/deptTree", options)
    .then((json) => {
      assertSuccess(json, "获取市场部部门信息失败");
      const nodes = readDeptTreeNodes(json.data) ?? json.depts ?? [];
      const result: MarketDepartment[] = [];
      collectMarketDepartments(nodes as Record<string, unknown>[], [], result);
      if (cacheable) marketDepartmentsCache = result;
      return result;
    })
    .finally(() => {
      if (cacheable && marketDepartmentsRequest === request) {
        marketDepartmentsRequest = null;
      }
    });

  if (cacheable) marketDepartmentsRequest = request;
  return request;
}

export async function createManagedUser(payload: ManagedUserPayload): Promise<string> {
  const request = toManagedUserRequest(payload);
  // 只有手填了密码才提交；留空时不传该字段，统一由后端套用默认初始密码
  // （参数配置 sys.user.initPassword，当前为 112233）。
  // 前端曾在此处硬编码 123456 兜底，导致「单个新增」与「批量导入」默认密码不一致。
  const password = payload.password?.trim();
  if (password) {
    const { publicKey } = await getPublicKey();
    request.password = await rsaEncrypt(password, publicKey);
  }
  const message = await postJsonMessage(
    "/api/sys/system/user",
    request,
    "新增用户失败",
  );
  clearManagedMarketUsersCache();
  return message;
}

export async function updateManagedUser(
  userId: number,
  payload: ManagedUserPayload,
): Promise<string> {
  const message = await putJsonMessage(
    "/api/sys/system/user",
    { user_id: userId, ...toManagedUserRequest(payload) },
    "更新用户失败",
  );
  clearManagedMarketUsersCache();
  return message;
}

export async function deleteManagedUser(userId: number): Promise<string> {
  return deleteManagedUsers([userId]);
}

export async function deleteManagedUsers(userIds: number[]): Promise<string> {
  const normalizedIds = Array.from(new Set(userIds))
    .filter((userId) => Number.isInteger(userId) && userId > 0)
    .sort((left, right) => left - right);
  if (normalizedIds.length === 0) {
    throw new Error("请选择需要删除的用户");
  }
  const message = await deleteJsonMessage(
    `/api/sys/system/user/${normalizedIds.join(",")}`,
    normalizedIds.length > 1 ? "批量删除用户失败" : "删除用户失败",
  );
  clearManagedMarketUsersCache();
  return message;
}

export async function changeManagedUserStatus(
  userId: number,
  status: "0" | "1",
): Promise<string> {
  const message = await putJsonMessage(
    "/api/sys/system/user/changeStatus",
    { user_id: userId, status },
    "修改用户状态失败",
  );
  clearManagedMarketUsersCache();
  return message;
}

export async function resetManagedUserPassword(
  userId: number,
  password: string,
): Promise<string> {
  const { publicKey, kid } = await getPublicKey();
  const passwordCipher = await rsaEncrypt(password, publicKey);
  const message = await putJsonMessage(
    "/api/sys/system/user/resetPwd",
    { user_id: userId, password_cipher: passwordCipher, kid },
    "重置用户密码失败",
  );
  clearManagedMarketUsersCache();
  return message;
}

/**
 * 批量把选中用户的密码重置为统一初始密码（后端参数配置 sys.user.initPassword，当前 112233）。
 *
 * WHY 不走前端逐个调用 resetManagedUserPassword：
 * - 前端不再持有默认密码（唯一来源在后端配置），批量操作也不需要 RSA 加密与公钥请求；
 * - 一次请求即可完成，避免 N 个用户产生 2N 个往返请求。
 */
export async function resetManagedUserPasswords(userIds: number[]): Promise<string> {
  const normalizedIds = Array.from(new Set(userIds))
    .filter((userId) => Number.isInteger(userId) && userId > 0)
    .sort((left, right) => left - right);
  if (normalizedIds.length === 0) {
    throw new Error("请选择需要重置密码的用户");
  }
  const message = await putJsonMessage(
    "/api/sys/system/user/resetPwdBatch",
    { user_ids: normalizedIds },
    normalizedIds.length > 1 ? "批量重置用户密码失败" : "重置用户密码失败",
  );
  // 密码不体现在用户列表里，因此不失效列表/部门缓存：
  // 否则下次进入页面或切换页签要重新串行拉取全量用户（更慢）。
  return message;
}

export async function updateCurrentAdminPassword(
  userId: number,
  password: string,
): Promise<string> {
  // WHY: 顶部"修改密码"针对的是当前登录的 SC 管理员本人，真实数据源是
  // sys_admin_user_sc。使用 /profile/updatePwd 端点（无需 admin_user_sc:edit 权限），
  // 后端从当前会话中获取 user_id，任何已登录用户均可修改自身密码。
  return putJsonMessage(
    `/api/sc/system/admin_user_sc/profile/updatePwd`,
    { password },
    "修改密码失败",
  );
}

export async function checkManagedUserPhone(phone: string): Promise<boolean> {
  const query = buildQueryString({ phonenumber: phone.trim() });
  const json = await fetchJson<{
    code?: number;
    exists?: boolean;
    data?: { exists?: boolean };
    msg?: string;
    message?: string;
  }>(`/api/sys/system/user/checkPhone?${query}`);
  assertSuccess(json, "手机号校验失败");
  return Boolean(json.data?.exists ?? json.exists);
}

export async function downloadManagedUserImportTemplate(): Promise<void> {
  const link = document.createElement("a");
  link.href = getManagedUserImportTemplateUrl();
  link.download = "用户导入模板.xlsx";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function getManagedUserImportTemplateUrl(
  baseUrl = import.meta.env.BASE_URL || "/",
): string {
  const normalizedBaseUrl = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${normalizedBaseUrl}templates/user-import-template.xlsx`;
}

export async function importManagedUsers(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  // 导入以手机号为唯一标识：号码已存在时按表格内容更新该用户（含跨部门迁移），
  // 不存在则新建。原实现传 false 会把已存在的行当成错误跳过。
  const query = buildQueryString({ update_support: true });
  const response = await encryptedFetch(
    buildApiUrl(`/api/sys/system/user/importData?${query}`),
    {
      method: "POST",
      headers: { "X-Dash-Center": "sc-center" },
      body: form,
    },
  );
  const json = await readMutationResponse(response, "导入用户失败");
  clearManagedMarketUsersCache();
  return json.msg || json.message || "用户导入完成";
}

export async function fetchManagedUserRoles(userId: number): Promise<ManagedRoleOption[]> {
  const json = await fetchJson<{
    code?: number;
    data?: unknown;
    roles?: unknown[];
    msg?: string;
    message?: string;
  }>(`/api/sys/system/user/authRole/${userId}`);
  assertSuccess(json, "获取用户角色失败");
  const wrapper = readRecord(json.data) ?? json as Record<string, unknown>;
  const roles = Array.isArray(wrapper.roles)
    ? wrapper.roles
    : Array.isArray(json.roles)
      ? json.roles
      : [];
  return roles
    .map((item) => {
      const role = readRecord(item);
      const id = readNullableNumber(role?.role_id ?? role?.roleId ?? role?.id);
      const name = readString(role?.role_name ?? role?.roleName ?? role?.name);
      if (id === null || !name) return null;
      return {
        id,
        name,
        selected: readBoolean(role?.flag ?? role?.selected ?? role?.checked),
      };
    })
    .filter((item): item is ManagedRoleOption => item !== null);
}

/** 按 ID 获取单个用户 */
export async function fetchUserById(id: number): Promise<User | null> {
  const json = await fetchJson<SysUserDetailResponse>(`/api/sys/system/user/${id}`);
  if (!isSuccess(json)) return null;

  const record = json.data ?? json.user;
  return record ? normalizeSysUser(record) : null;
}

export function normalizeSysUser(row: SysUserRecord): User {
  const dept = readRecord(row.dept);
  // WHY: 优先使用 join 后 dept 记录的 dept_name（后端已将其替换为 dept_full_name），
  // 再回退到 sys_user.department 等冗余字段。原顺序把 row.department（可能是叶节点名
  // 如"凯旋服务中心"）排在 dept?.dept_name 之前，导致编辑用户归属部门后 department
  // 变成不含"市场部"的叶子名，被 isMarketDepartment 过滤掉，整页搜不到该用户。
  const department = readString(
    dept?.dept_name ??
      dept?.deptName ??
      dept?.ancestorsName ??
      row.dept_name ??
      row.deptName ??
      row.dept_name_path ??
      row.deptNamePath ??
      row.department,
  );

  return {
    id: readNumber(row.userId ?? row.user_id ?? row.id),
    // WHY: 存量 sys_user.user_name 可能为空（小程序注册/历史导入未同步），
    // 而业务规则约定用户账号与手机号始终一致，这里直接回退到手机号，
    // 避免编辑表单校验"请填写用户账号和真实姓名"时账号为空。
    account: readString(row.userName ?? row.user_name ?? row.account)
      ?? readString(row.phonenumber ?? row.phoneNumber ?? row.phone)
      ?? "",
    nickname: readString(row.nickName ?? row.nick_name ?? row.nickname),
    realName: readString(row.realName ?? row.real_name ?? row.nickName ?? row.nick_name),
    gender: readString(row.sex ?? row.gender),
    role: readRoleNames(row.roleName ?? row.role_name ?? row.role ?? row.roles),
    department,
    position: readString(row.postName ?? row.position),
    phone: readString(row.phonenumber ?? row.phoneNumber ?? row.phone),
    email: readString(row.email),
    status: readString(row.status) ?? "",
    lastLogin: readString(row.login_date ?? row.loginDate ?? row.lastLogin ?? row.last_login),
    createdAt: readString(row.create_time ?? row.createTime ?? row.createdAt ?? row.created_at) ?? "",
    updatedAt: readString(row.update_time ?? row.updateTime ?? row.updatedAt ?? row.updated_at) ?? "",
    workOrderNo: readString(row.work_order_no ?? row.workOrderNo),
  };
}

export function normalizeManagedSysUser(row: SysUserRecord): ManagedUser {
  const user = normalizeSysUser(row);
  const dept = readRecord(row.dept);
  return {
    ...user,
    avatar: readString(row.avatar ?? row.avatar_url ?? row.avatarUrl),
    deptId: readNullableNumber(row.deptId ?? row.dept_id ?? dept?.deptId ?? dept?.dept_id ?? dept?.id),
    postType: readString(row.post_type ?? row.postType ?? row.post_name ?? row.postName),
    roleIds: readNumberList(row.role_ids ?? row.roleIds ?? row.roles),
    workType: normalizePersonnelType(
      row.work_type ?? row.workType,
      user,
    ),
  };
}

export function normalizePersonnelType(value: unknown, user?: User): PersonnelType {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["1", "third", "third_party", "external", "outsource", "三方", "第三方", "外包"].includes(normalized)) {
    return "1";
  }
  if (["0", "own", "internal", "self", "自有", "正式"].includes(normalized)) {
    return "0";
  }
  const identityText = [user?.role, user?.position].filter(Boolean).join(" ");
  return /三方|第三方|外包|合作方/.test(identityText) ? "1" : "0";
}

export function isMarketDepartment(department: string | null | undefined): boolean {
  if (!department) return false;
  return department
    .split("/")
    .map((level) => level.trim())
    .some((level) => level === "市场部");
}

export function normalizeSysDeptTree(nodes: SysDeptTreeNode[]): DepartmentNode[] {
  // WHY: 后端 deptTree 返回的字段名可能因 Ruoyi 版本/插件不同而不同，
  // 这里尽可能多匹配常见字段名，确保不同后端都能正确解析
  return nodes.map((node) => {
    const children = node.children ?? node.childList ?? node.deptList ?? node.nodes;
    return {
      name: readString(
        node.label ?? node.deptName ?? node.dept_name ?? node.name ??
        node.title ?? node.text ?? node.deptLabel ?? node.dept_label ?? node.value
      ) ?? "",
      // deptTree 节点自带 dept_id（value/key），必须保留，
      // 否则新增部门时无法确定父部门，parent_id 会被传成 0 建到顶级
      deptId: readNumber(node.value ?? node.key ?? node.deptId ?? node.dept_id) || 0,
      userCount: readNumber(node.userCount ?? node.user_count) || 0,
      children: normalizeSysDeptTree(Array.isArray(children) ? children : []),
    };
  }).filter((node) => node.name);
}

/** 兼容 deptTree 接口常见的 data.rows / data.list / data.tree 等包装。 */
export function readDeptTreeNodes(value: unknown, depth = 0): SysDeptTreeNode[] | null {
  if (Array.isArray(value)) return value as SysDeptTreeNode[];
  const record = readRecord(value);
  if (!record || depth > 3) return null;

  for (const key of ["rows", "items", "list", "records", "tree", "deptTree", "nodes", "children"]) {
    const nodes = record[key];
    if (Array.isArray(nodes)) return nodes as SysDeptTreeNode[];
  }

  // 部分网关会再包一层 data/result；递归解开，但限制深度避免误扫任意响应。
  for (const key of ["data", "result", "payload"]) {
    const nested = readDeptTreeNodes(record[key], depth + 1);
    if (nested) return nested;
  }

  // 兼容后端自定义的单一包装字段，例如 { dept_data: [...] }。
  const arrayValue = Object.values(record).find(
    (item) => Array.isArray(item) && item.every((node) => readRecord(node)),
  );
  if (Array.isArray(arrayValue)) return arrayValue as SysDeptTreeNode[];
  return null;
}

export function getDepartmentFilterPrefix(
  cityPrefix: string,
  county: string,
  dept: string,
  center: string,
): string | undefined {
  const selectedLevels = [county, dept, center].filter(Boolean);
  if (selectedLevels.length === 0) return undefined;
  return [cityPrefix, ...selectedLevels].filter(Boolean).join(" / ");
}

export function buildDepartmentHierarchyFromUsers(users: User[]): DepartmentNode[] {
  const root: DepartmentNode[] = [];

  for (const user of users) {
    const levels = splitDepartmentPath(user.department);
    if (levels.length === 0) continue;
    let current = root;
    for (const level of levels) {
      let node = current.find((item) => item.name === level);
      if (!node) {
        // 用户路径构建的层级没有部门 id，用 0 占位（此处仅用于展示，不用于新增父级）
        node = { name: level, deptId: 0, userCount: 0, children: [] };
        current.push(node);
      }
      node.userCount += 1;
      current = node.children;
    }
  }

  return root;
}

function readUserRows(json: SysUserListResponse): SysUserRecord[] {
  if (Array.isArray(json.rows)) return json.rows;
  if (Array.isArray(json.data)) return json.data;
  if (json.data && typeof json.data === "object") {
    return json.data.rows ??
      json.data.items ??
      json.data.list ??
      json.data.records ??
      [];
  }
  return [];
}

function readUserTotal(json: SysUserListResponse, fallback: number): number {
  if (typeof json.total === "number") return json.total;
  if (json.data && !Array.isArray(json.data) && typeof json.data.total === "number") {
    return json.data.total;
  }
  return fallback;
}

// WHY: 统一走 encryptedFetch，确保所有 GET 请求响应也能自动解密
async function fetchJson<T>(path: string, options?: ManagedUserFetchOptions): Promise<T> {
  return fetchJsonResponse<T>(path, options);
}

function assertSuccess(response: { code?: number; msg?: string; message?: string }, fallbackMessage: string): void {
  if (!isSuccess(response)) {
    throw new Error(response.msg || response.message || fallbackMessage);
  }
}

// WHY: Ruoyi 框架用 code=0 表示成功，部分接口用 code=200，部分不返回 code
function isSuccess(response: { code?: number }): boolean {
  return response.code === undefined || response.code === 0 || response.code === 200;
}

function readString(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value.map(readString).filter(Boolean).join(",");
  return String(value);
}

function readNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function readNullableNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function splitDepartmentPath(department: string | null | undefined): string[] {
  if (!department) return [];
  return department.split("/").map((part) => part.trim()).filter(Boolean);
}

function toManagedUserRequest(payload: ManagedUserPayload): Record<string, unknown> {
  return {
    dept_id: payload.deptId,
    user_name: payload.account.trim(),
    nick_name: payload.nickname.trim(),
    real_name: payload.realName.trim(),
    phonenumber: payload.phone.trim() || null,
    email: payload.email.trim() || null,
    sex: normalizeGenderValue(payload.gender),
    post_type: payload.postType.trim() || null,
    status: payload.status,
    work_type: payload.workType,
    work_order_no: payload.workOrderNo.trim() || null,
    ...(payload.roleIds && payload.roleIds.length > 0 ? { role_ids: payload.roleIds } : {}),
  };
}

function normalizeGenderValue(value: string): string {
  if (value === "男" || value === "0") return "0";
  if (value === "女" || value === "1") return "1";
  return "2";
}

function readRoleNames(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        const record = readRecord(item);
        return record
          ? readString(record.role_name ?? record.roleName ?? record.name ?? record.label)
          : readString(item);
      })
      .filter(Boolean)
      .join("、");
  }
  return readString(value) ?? "";
}

function readNumberList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const record = readRecord(item);
      return readNullableNumber(record?.role_id ?? record?.roleId ?? record?.id ?? item);
    })
    .filter((item): item is number => item !== null);
}

function collectMarketDepartments(
  nodes: Record<string, unknown>[],
  parentPath: string[],
  result: MarketDepartment[],
  inMarketDept = false,
): void {
  for (const node of nodes) {
    const rawName = readString(
      node.label ?? node.deptName ?? node.dept_name ?? node.name ?? node.title,
    ) ?? "";
    const explicitPath = rawName
      .split("/")
      .map((item) => item.trim())
      .filter(Boolean);
    const name = explicitPath[explicitPath.length - 1] ?? "";
    const currentPath = explicitPath.length > 1
      ? explicitPath
      : name
        ? [...parentPath, name]
        : parentPath;
    const id = readNullableNumber(node.id ?? node.deptId ?? node.dept_id ?? node.value);
    const isMarketDept = name === "市场部";
    // 收集市场部节点及其所有子节点（服务中心等）
    if (id !== null && (isMarketDept || inMarketDept)) {
      result.push({ id, name, path: currentPath.join(" / ") });
    }
    const children = node.children ?? node.childList ?? node.deptList ?? node.nodes;
    if (Array.isArray(children)) {
      collectMarketDepartments(
        children as Record<string, unknown>[],
        currentPath,
        result,
        inMarketDept || isMarketDept,
      );
    }
  }
}

async function readMutationResponse(
  response: Response,
  fallback: string,
): Promise<{ code?: number; msg?: string; message?: string }> {
  const json = await readApiJsonResponse<{
    code?: number;
    msg?: string;
    message?: string;
  }>(response);
  if (!response.ok || !isSuccess(json)) {
    throw new Error(json.msg || json.message || fallback);
  }
  return json;
}
