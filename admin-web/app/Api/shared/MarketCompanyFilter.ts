export const MARKET_COMPANY_FILTERS = [
  "全部",
  "市公司",
  "蓬溪",
  "射洪",
  "安居",
  "船山",
  "大英",
] as const;

export type MarketCompanyFilter = typeof MARKET_COMPANY_FILTERS[number];

export type DataReportCompanyScope = {
  /** 区县市场管理员的数据范围必须固定为所属区县公司。 */
  isDistrictAdmin: boolean;
  company: Exclude<MarketCompanyFilter, "全部"> | null;
};

export function resolveMarketCompanyFromDepartment(
  departmentPath: string | null | undefined,
): Exclude<MarketCompanyFilter, "全部"> | null {
  if (!departmentPath) return null;

  const levels = departmentPath
    .split("/")
    .map((level) => level.trim())
    .filter(Boolean);
  const marketIndex = levels.findIndex((level) => level === "市场部");
  const branch = marketIndex > 0
    ? levels[marketIndex - 1]
    : levels[1] ?? levels[0] ?? "";
  const normalizedBranch = branch.replace(/(分公司|市|县|区)$/u, "").trim();

  if (branch === "市公司" || normalizedBranch === "遂宁") return "市公司";
  const districtCompanies = ["蓬溪", "射洪", "安居", "船山", "大英"] as const;
  const district = districtCompanies.find((company) => company === normalizedBranch);
  return district ?? null;
}

/**
 * 数据报表不能把区县市场管理员当成普通筛选用户：其所属公司就是固定的数据边界。
 * 部门信息不完整时保留 null，由调用处拒绝加载/导出，避免退回到“全部”。
 */
export function getDataReportCompanyScope(
  identity: string | null | undefined,
  departmentPath: string | null | undefined,
): DataReportCompanyScope {
  const isDistrictAdmin = identity?.trim().toLowerCase() === "market_admin";
  return {
    isDistrictAdmin,
    company: isDistrictAdmin ? resolveMarketCompanyFromDepartment(departmentPath) : null,
  };
}

export function matchesMarketCompanyDepartment(
  departmentPath: string | null | undefined,
  selectedCompany: MarketCompanyFilter,
): boolean {
  if (selectedCompany === "全部") return true;
  return resolveMarketCompanyFromDepartment(departmentPath) === selectedCompany;
}
