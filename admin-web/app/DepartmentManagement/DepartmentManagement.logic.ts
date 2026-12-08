import type { DepartmentNode, SysDept, User } from "../Api/UserApi";

// ---- 类型定义 ----

export type FlatTreeNode = {
  path: string;
  name: string;
  deptId: number;
  children: FlatTreeNode[];
};

export type MemberDisplay = {
  id: number;
  realName: string | null;
  gender: string;
  position: string;
  phone: string;
  email: string;
  status: string;
  department: string;
  createdAt: string;
};

// ---- 常量 ----

export const GENDER_LABELS: Record<string, string> = { "0": "男", "1": "女", "2": "未知" };
export const STATUS_LABELS: Record<string, string> = { "0": "正常", "1": "停用" };
const LEVEL_LABELS = ["市级", "区县", "部门", "服务中心"] as const;

// ---- 树构建（用于展示，来自 fetchDepartmentHierarchy） ----

function leafName(rawName: string): string {
  if (!rawName.includes(" / ")) return rawName;
  return rawName.split(" / ").pop()?.trim() ?? rawName;
}

export function buildFullDeptTree(nodes: DepartmentNode[], parentPath = ""): FlatTreeNode[] {
  return nodes
    .map((node) => {
      const rawName = node.name;
      const isFullPath = rawName.includes(" / ");
      const path = isFullPath
        ? rawName.split(" / ").join("/")
        : parentPath ? `${parentPath}/${rawName}` : rawName;
      const displayName = leafName(rawName);
      const children = node.children.length > 0 ? buildFullDeptTree(node.children, path) : [];
      // deptId 直接取 deptTree 节点自带的 id（normalizeSysDeptTree 已保留），
      // 不再依赖 buildPathToIdMap 的短名 path 匹配（对扁平列表会全部失配为 0）
      return { path, name: displayName, deptId: node.deptId, children };
    })
    .filter((node) => node.name);
}

// ---- 树构建（用于获取 dept_id，来自 fetchDeptList） ----

export function buildDeptTreeFromSysDept(nodes: SysDept[], parentPath = ""): FlatTreeNode[] {
  return nodes
    .sort((a, b) => (a.order_num ?? 0) - (b.order_num ?? 0))
    .map((node) => {
      const fullPath = parentPath ? `${parentPath}/${node.dept_name}` : node.dept_name;
      const children = node.children && node.children.length > 0
        ? buildDeptTreeFromSysDept(node.children, fullPath)
        : [];
      return { path: fullPath, name: node.dept_name, deptId: node.dept_id, children };
    })
    .filter((node) => node.name);
}

// ---- 辅助函数 ----

/** 从 SysDept[] 构建 path → dept_id 映射 */
export function buildPathToIdMap(depts: SysDept[], parentPath = ""): Map<string, number> {
  const map = new Map<string, number>();
  for (const dept of depts) {
    const fullPath = parentPath ? `${parentPath}/${dept.dept_name}` : dept.dept_name;
    map.set(fullPath, dept.dept_id);
    if (dept.children && dept.children.length > 0) {
      const childMap = buildPathToIdMap(dept.children, fullPath);
      for (const [k, v] of childMap) map.set(k, v);
    }
  }
  return map;
}

/** 给 FlatTreeNode 递归补充 dept_id */
export function assignDeptIds(nodes: FlatTreeNode[], idMap: Map<string, number>): void {
  for (const node of nodes) {
    const id = idMap.get(node.path);
    if (id) node.deptId = id;
    if (node.children.length > 0) assignDeptIds(node.children, idMap);
  }
}

// ---- 其他 ----

export function getLevelLabel(depth: number): string {
  return LEVEL_LABELS[depth] ?? `${depth + 1}级`;
}

export function toMemberDisplay(user: User): MemberDisplay {
  return {
    id: user.id, realName: user.realName, gender: user.gender ?? "2",
    position: user.position ?? "", phone: user.phone ?? "", email: user.email ?? "",
    status: user.status, department: user.department ?? "", createdAt: user.createdAt,
  };
}

export function filterMembersByStatus(members: MemberDisplay[], status: string): MemberDisplay[] {
  if (!status) return members;
  return members.filter((m) => m.status === status);
}

export function filterMembersByKeyword(members: MemberDisplay[], keyword: string): MemberDisplay[] {
  if (!keyword.trim()) return members;
  const kw = keyword.trim().toLowerCase();
  return members.filter((m) =>
    (m.realName ?? "").toLowerCase().includes(kw) || m.phone.includes(kw) || m.email.toLowerCase().includes(kw),
  );
}

export function filterTreeNode(node: FlatTreeNode, keyword: string): FlatTreeNode | null {
  const children = node.children.map((c) => filterTreeNode(c, keyword)).filter((c): c is FlatTreeNode => c !== null);
  const nameMatch = node.name.toLowerCase().includes(keyword);
  if (nameMatch || children.length > 0) return { ...node, children };
  return null;
}

export function collectMatchingAncestors(node: FlatTreeNode, keyword: string, ids: Set<string>): boolean {
  const childMatch = node.children.some((c) => collectMatchingAncestors(c, keyword, ids));
  const nameMatch = node.name.toLowerCase().includes(keyword);
  if (childMatch || nameMatch) { ids.add(node.path); return true; }
  return false;
}

export function findDeptIdByPath(roots: FlatTreeNode[], targetPath: string): number | null {
  for (const node of roots) {
    if (node.path === targetPath) return node.deptId;
    if (node.children.length > 0) {
      const found = findDeptIdByPath(node.children, targetPath);
      if (found !== null) return found;
    }
  }
  return null;
}

/** 按展示路径找到完整节点，供级联删除时收集全部下属部门。 */
export function findDeptNodeByPath(roots: FlatTreeNode[], targetPath: string): FlatTreeNode | null {
  for (const node of roots) {
    if (node.path === targetPath) return node;
    const found = findDeptNodeByPath(node.children, targetPath);
    if (found) return found;
  }
  return null;
}

/**
 * 返回“先叶子、后父级”的部门 ID 顺序。
 * 后端删除部门时通常不允许仍有下属部门的父级直接删除，因此必须从最深层开始。
 */
export function collectSubtreeDeptIds(node: FlatTreeNode): number[] {
  return [
    ...node.children.flatMap(collectSubtreeDeptIds),
    ...(node.deptId > 0 ? [node.deptId] : []),
  ];
}

/** 部门删除会影响整棵下属组织树，仅超级管理员可操作。 */
export function canDeleteDepartments(currentUserIdentity: string | null | undefined): boolean {
  return currentUserIdentity?.trim() === "super_admin";
}
