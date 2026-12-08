import type { DepartmentNode, User } from "../../Api/UserApi";
import type { DrawingTask } from "../dispatch/TaskSelection";

export type DepartmentDirectory = {
  paths: string[];
  users: User[];
};

export function buildDepartmentPaths(hierarchy: DepartmentNode[]): string[] {
  const paths: string[] = [];

  function visit(nodes: DepartmentNode[], parentPath: string[]) {
    for (const node of nodes) {
      const explicitPath = splitDepartmentPath(node.name);
      const currentPath = explicitPath.length > 1
        ? explicitPath
        : [...parentPath, ...explicitPath];
      if (currentPath.length >= 4) paths.push(formatDepartmentPath(currentPath));
      visit(node.children, currentPath);
    }
  }

  visit(hierarchy, []);
  return Array.from(new Set(paths));
}

export function resolveTaskDepartmentPath(
  task: DrawingTask,
  directory: DepartmentDirectory,
  districtName: string,
): string {
  const rawPath = splitDepartmentPath(task.dispatchedServiceCenter);
  const matchingUserPaths = directory.users
    .filter((user) => matchesTaskAssignee(task, user))
    .map((user) => formatCompleteDepartmentPath(user.department))
    .filter((path): path is string => path !== null);
  const userPath = selectDistrictPath(matchingUserPaths, districtName);
  if (userPath) return userPath;

  if (rawPath.length >= 4) return formatDepartmentPath(rawPath);

  const leafName = rawPath[rawPath.length - 1];
  if (leafName) {
    const treePath = selectDistrictPath(
      directory.paths.filter((path) => {
        const parts = splitDepartmentPath(path);
        return parts[parts.length - 1] === leafName;
      }),
      districtName,
    );
    if (treePath) return treePath;
  }

  return rawPath.length > 0 ? formatDepartmentPath(rawPath) : "未填写服务中心";
}

function matchesTaskAssignee(task: DrawingTask, user: User): boolean {
  const taskPhone = normalizePhone(task.dispatchedPhone);
  const userPhone = normalizePhone(user.phone);
  if (taskPhone && userPhone) return taskPhone === userPhone;

  const taskName = task.dispatchedTo?.trim();
  if (!taskName) return false;
  return [user.realName, user.nickname, user.account]
    .some((value) => value?.trim() === taskName);
}

function selectDistrictPath(paths: string[], districtName: string): string | null {
  const uniquePaths = Array.from(new Set(paths));
  const districtKey = normalizeDistrictName(districtName);
  const districtPaths = districtKey
    ? uniquePaths.filter((path) => {
      const countyLevel = splitDepartmentPath(path)[1] ?? "";
      return normalizeDistrictName(countyLevel) === districtKey;
    })
    : uniquePaths;
  const candidates = districtPaths.length > 0 ? districtPaths : uniquePaths;
  return candidates.length === 1 ? candidates[0] : null;
}

function formatCompleteDepartmentPath(value: string | null | undefined): string | null {
  const parts = splitDepartmentPath(value);
  return parts.length >= 4 ? formatDepartmentPath(parts) : null;
}

function splitDepartmentPath(value: string | null | undefined): string[] {
  return (value ?? "").split("/").map((part) => part.trim()).filter(Boolean);
}

function formatDepartmentPath(parts: string[]): string {
  return parts.join(" / ");
}

function normalizePhone(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function normalizeDistrictName(value: string): string {
  return value.trim().replace(/(?:分公司|市公司|市|区|县)$/g, "");
}
