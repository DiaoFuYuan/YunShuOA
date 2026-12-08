import {
  fetchJsonData,
  fetchPageRows,
  putJsonData,
} from "../shared/ApiBaseClient";
import {
  MARKET_COMPANY_FILTERS,
  matchesMarketCompanyDepartment,
  type MarketCompanyFilter,
} from "../shared/MarketCompanyFilter";
import { fetchMarketDepartments, isMarketDepartment } from "../UserApi";

const BASE_PATH = "/api/sys/system/auth-manage";
// 当前 auth-manage 接口在大页请求下会触发 500；沿用用户管理已验证稳定的分页规模。
const MARKET_BATCH_SIZE = 250;
let marketUsersCache: AppAuthorizationUser[] | null = null;
let marketUsersRequest: Promise<AppAuthorizationUser[]> | null = null;
let appsCache: AppAuthorizationApp[] | null = null;
let appsRequest: Promise<AppAuthorizationApp[]> | null = null;

export type AppAuthorizationStatus = "0" | "1";

export const APP_AUTHORIZATION_DEPARTMENTS = MARKET_COMPANY_FILTERS;

export type AppAuthorizationDepartment = MarketCompanyFilter;

export type AppAuthorizationApp = {
  app_id: string;
  app_name: string;
  category_id?: string | null;
  category_name?: string | null;
  icon?: string | null;
  tap_action?: string | null;
  sort?: number | null;
};

export type AppAuthorizationUser = {
  user_id: number;
  real_name?: string | null;
  phonenumber?: string | null;
  dept_full_name?: string | null;
  auths: Record<string, AppAuthorizationStatus>;
};

export type AppAuthorizationQuery = {
  pageNum: number;
  pageSize: number;
  realName?: string;
  phonenumber?: string;
  deptId?: number;
  department?: AppAuthorizationDepartment;
};

export type UpdateAppAuthorizationPayload = {
  phonenumber: string;
  app_id: string;
  status: AppAuthorizationStatus;
};

export type UpdateAppAuthorizationResult = UpdateAppAuthorizationPayload & {
  /** true 表示状态来自后端提交后回查结果；false 表示旧响应，需要额外校验。 */
  authoritative: boolean;
};

/** 统一后端可能返回的数字/字符串状态，0 启用、其他值停用。 */
export function normalizeAppAuthorizationUsers(
  rows: AppAuthorizationUser[] = [],
): AppAuthorizationUser[] {
  return rows.map((row) => ({
    ...row,
    auths: Object.fromEntries(
      Object.entries(row.auths ?? {}).map(([appId, status]) => [
        appId,
        String(status) === "0" ? "0" : "1",
      ]),
    ),
  }));
}

export function matchesAppAuthorizationDepartment(
  departmentPath: string | null | undefined,
  selectedDepartment: AppAuthorizationDepartment,
): boolean {
  return matchesMarketCompanyDepartment(departmentPath, selectedDepartment);
}

export async function fetchAppAuthorizationApps(): Promise<AppAuthorizationApp[]> {
  if (appsCache) return appsCache;
  if (!appsRequest) {
    appsRequest = fetchJsonData<AppAuthorizationApp[]>(
      `${BASE_PATH}/apps`,
      "获取应用列表失败",
    ).then((apps) => {
      appsCache = [...apps].sort((left, right) =>
        (left.sort ?? Number.MAX_SAFE_INTEGER) - (right.sort ?? Number.MAX_SAFE_INTEGER)
          || left.app_name.localeCompare(right.app_name, "zh-CN"),
      );
      return appsCache;
    });
  }
  try {
    return await appsRequest;
  } finally {
    appsRequest = null;
  }
}

export function fetchAppAuthorizationUsers(query: AppAuthorizationQuery) {
  return fetchPageRows<AppAuthorizationUser>(
    `${BASE_PATH}/list`,
    {
      page_num: query.pageNum,
      page_size: query.pageSize,
      real_name: query.realName,
      phonenumber: query.phonenumber,
      dept_id: query.deptId,
    },
    "获取用户应用授权失败",
  ).then((page) => ({
    ...page,
    rows: normalizeAppAuthorizationUsers(page.rows),
  }));
}

/**
 * 应用授权只管理“市场部”人员。完整读取当前数据权限内的用户后，
 * 按完整部门路径筛选并缓存，避免仅过滤当前页造成总数和分页错误。
 */
export async function fetchMarketAppAuthorizationUsers(query: AppAuthorizationQuery) {
  const allMarketRows = await loadMarketAppAuthorizationUsers();

  const realName = query.realName?.trim().toLowerCase() ?? "";
  const phonenumber = query.phonenumber?.trim() ?? "";
  const filteredRows = allMarketRows.filter((row) => {
    const matchesName = !realName || (row.real_name ?? "").toLowerCase().includes(realName);
    const matchesPhone = !phonenumber || (row.phonenumber ?? "").includes(phonenumber);
    const matchesDepartment = !query.department
      || matchesAppAuthorizationDepartment(row.dept_full_name, query.department);
    return matchesName && matchesPhone && matchesDepartment;
  });
  const start = (query.pageNum - 1) * query.pageSize;
  return {
    total: filteredRows.length,
    rows: filteredRows.slice(start, start + query.pageSize),
  };
}

export function clearMarketAppAuthorizationUsersCache(): void {
  marketUsersCache = null;
  marketUsersRequest = null;
  appsCache = null;
  appsRequest = null;
}

/** 授权成功后只修补对应用户，避免下一次进入页面重新下载全部市场人员。 */
export function patchMarketAppAuthorizationUsersCache(
  userId: number,
  appId: string,
  status: AppAuthorizationStatus,
): void {
  if (!marketUsersCache) return;
  marketUsersCache = marketUsersCache.map((row) => row.user_id === userId
    ? { ...row, auths: { ...row.auths, [appId]: status } }
    : row);
}

async function loadMarketAppAuthorizationUsers(): Promise<AppAuthorizationUser[]> {
  if (marketUsersCache) return marketUsersCache;
  if (marketUsersRequest) return marketUsersRequest;

  marketUsersRequest = (async () => {
    const marketDepartments = await fetchMarketDepartments();
    if (marketDepartments.length === 0) throw new Error("未找到市场部部门信息");
    const departmentRows = await Promise.all(marketDepartments.map(async (department) => {
      const firstPage = await fetchAppAuthorizationUsers({
        pageNum: 1,
        pageSize: MARKET_BATCH_SIZE,
        deptId: department.id,
      });
      const pageCount = Math.ceil(firstPage.total / MARKET_BATCH_SIZE);
      if (pageCount <= 1) return firstPage.rows;
      const remainingPages = await Promise.all(Array.from({ length: pageCount - 1 }, (_, index) =>
        fetchAppAuthorizationUsers({
          pageNum: index + 2,
          pageSize: MARKET_BATCH_SIZE,
          deptId: department.id,
        })));
      return [firstPage.rows, ...remainingPages.map((page) => page.rows)].flat();
    }));
    const uniqueRows = new Map<number, AppAuthorizationUser>();
    for (const row of departmentRows.flat()) {
      if (isMarketDepartment(row.dept_full_name)) uniqueRows.set(row.user_id, row);
    }
    marketUsersCache = [...uniqueRows.values()];
    return marketUsersCache;
  })();

  try {
    return await marketUsersRequest;
  } finally {
    marketUsersRequest = null;
  }
}

export async function updateAppAuthorization(
  payload: UpdateAppAuthorizationPayload,
): Promise<UpdateAppAuthorizationResult> {
  const persisted = await putJsonData<Partial<UpdateAppAuthorizationPayload>, UpdateAppAuthorizationPayload>(
    `${BASE_PATH}/toggle`,
    payload,
    "更新应用授权失败",
  );
  const hasAuthoritativeStatus = persisted?.status === "0" || persisted?.status === "1";
  return {
    phonenumber: persisted?.phonenumber?.trim() || payload.phonenumber,
    app_id: persisted?.app_id?.trim() || payload.app_id,
    status: hasAuthoritativeStatus ? persisted.status as AppAuthorizationStatus : payload.status,
    authoritative: hasAuthoritativeStatus,
  };
}
