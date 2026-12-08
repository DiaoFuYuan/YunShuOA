/**
 * CurrentUser.ts — 当前登录用户
 *
 * 通过 /api/sys/system/user/profile 获取当前用户信息，
 * 从 dept 信息中提取所属区县，用于地图入口权限控制。
 */

import { fetchJsonData } from "../../Api/shared/ApiBaseClient";
import { extractDistrictFromDept } from "../core/DistrictMapConfig";

/** 当前 sc-center 派单系统的市级部门根路径。 */
export const DEFAULT_DISPATCH_CITY = "遂宁分公司";
/** 派单系统支持的区县分公司；人员和下级部门仍由后端按所选区县实时返回。 */
export const DEFAULT_DISPATCH_COUNTIES = [
  "船山分公司",
  "市公司",
  "蓬溪分公司",
  "大英分公司",
  "射洪分公司",
  "安居分公司",
] as const;

/**
 * 解析 department 字段为层级数组。
 */
export function parseDepartmentLevels(department: string | null | undefined): string[] {
  if (!department) return [];
  return department.split(/\s*\/\s*/).map((s) => s.trim()).filter(Boolean);
}

export function departmentPrefix(levels: string[], depth: number): string {
  return levels.slice(0, depth).join(" / ");
}

type DepartmentRoot = {
  name: string;
  userCount?: number;
  children?: DepartmentRoot[];
};

export function resolveCityPrefix(
  currentUserLevels: string[],
  hierarchy: DepartmentRoot[],
): string {
  const currentPrefix = currentUserLevels[0] || "";
  if (currentPrefix && hierarchy.some((node) => node.name === currentPrefix)) {
    return currentPrefix;
  }
  if (hierarchy.length === 1) return hierarchy[0].name;
  return currentPrefix || hierarchy[0]?.name || DEFAULT_DISPATCH_CITY;
}

/** 用户简要信息（从 profile 接口提取） */
export type CurrentUserProfile = {
  userId: number;
  userName: string;
  nickName: string;
  realName: string;
  phone: string;
  deptId: number | null;
  deptName: string;
  roles: string[];
  isAdmin: boolean;
};

/** 获取当前登录用户信息（从 /profile 接口） */
export async function fetchCurrentUserProfile(): Promise<CurrentUserProfile | null> {
  try {
    // WHY: fetchJsonData 自动处理 AES-256-GCM 解密 + 嵌套 data 解包
    const outer = await fetchJsonData<Record<string, unknown>>(
      "/api/sys/system/user/profile",
      "获取用户信息失败",
    );
    if (!outer) return null;
    // profile 接口返回 { data: UserInfoModel, post_group, role_group }
    // fetchJsonData 已解掉外层 data，这里 outer 就是 { data: {...}, post_group, role_group }
    const data = (outer.data ?? outer) as Record<string, unknown>;
    if (!data || typeof data !== "object") return null;

    const dept = (data.dept ?? {}) as Record<string, unknown>;
    const roleList: Array<Record<string, unknown>> = Array.isArray(data.role)
      ? data.role as Array<Record<string, unknown>>
      : [];
    const roles: string[] = roleList.map((r) => String(r.role_key ?? ""));

    return {
      userId: Number(data.userId ?? data.user_id ?? data.id ?? 0),
      userName: String(data.userName ?? data.user_name ?? ""),
      nickName: String(data.nickName ?? data.nick_name ?? ""),
      realName: String(data.realName ?? data.real_name ?? ""),
      phone: String(data.phone ?? data.phonenumber ?? ""),
      deptId: Number(data.deptId ?? data.dept_id ?? dept.dept_id ?? null) || null,
      deptName: String(
        dept.dept_full_name ??
        dept.dept_name ??
        dept.deptName ??
        data.dept_name ??
        data.department ??
        ""
      ),
      roles,
      isAdmin: roles.includes("admin") || roles.includes("super_admin") || roles.includes("system_admin"),
    };
  } catch {
    return null;
  }
}

/** 从用户信息中提取所属区县名称（如 "蓬溪"），管理员返回 null（不受限） */
export function getUserDistrict(profile: CurrentUserProfile | null): string | null {
  if (!profile) return null;
  if (profile.isAdmin) return null;
  return extractDistrictFromDept(profile.deptName);
}

/** 专业管理员角色 key：数据范围固定为用户所在第 4 级服务中心 */
export const MARKET_SPECIALTY_ADMIN_ROLE = "market_specialty_admin";

/** 判断用户是否为专业管理员（market_specialty_admin） */
export function isMarketSpecialtyAdmin(profile: CurrentUserProfile | null): boolean {
  return Boolean(profile?.roles.includes(MARKET_SPECIALTY_ADMIN_ROLE));
}

/**
 * 从部门全路径提取用户所在服务中心短名（最后一级部门，如 "新桥服务中心"）。
 * 与后端 specialty 中心名比对规则一致：去除全部空格；部门为空时返回 null。
 */
export function getUserServiceCenterName(profile: CurrentUserProfile | null): string | null {
  if (!profile) return null;
  const levels = parseDepartmentLevels(profile.deptName);
  const centerName = levels[levels.length - 1] ?? "";
  return centerName ? centerName.replace(/\s+/g, "") : null;
}

/**
 * 任务删除权限：超级管理员（admin）/系统管理员可删除全部任务，
 * 其余用户只能删除自己创建的任务（按创建人电话/姓名匹配）。
 */
export function canUserDeleteTask(
  profile: CurrentUserProfile | null,
  task: { createdByName?: string; createdByPhone?: string },
): boolean {
  if (!profile) return false;
  if (profile.roles.includes("admin") || profile.roles.includes("system_admin")) return true;
  const myName = profile.realName || profile.nickName || profile.userName;
  const myPhone = profile.phone;
  const taskName = task.createdByName ?? "";
  const taskPhone = task.createdByPhone ?? "";
  return (!!myPhone && taskPhone === myPhone) || (!!myName && taskName === myName);
}
