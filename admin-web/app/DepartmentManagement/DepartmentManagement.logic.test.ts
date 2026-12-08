import { describe, expect, it } from "vitest";
import {
  canDeleteDepartments,
  collectSubtreeDeptIds,
  findDeptNodeByPath,
  type FlatTreeNode,
} from "./DepartmentManagement.logic";

const departmentTree: FlatTreeNode[] = [{
  path: "遂宁分公司",
  name: "遂宁分公司",
  deptId: 1,
  children: [{
    path: "遂宁分公司/船山分公司",
    name: "船山分公司",
    deptId: 2,
    children: [{
      path: "遂宁分公司/船山分公司/杨渡服务中心",
      name: "杨渡服务中心",
      deptId: 3,
      children: [],
    }],
  }],
}];

describe("department hierarchy deletion helpers", () => {
  it("finds a root-level duplicate department by its own path", () => {
    const duplicateRoot: FlatTreeNode = {
      path: "船山分公司",
      name: "船山分公司",
      deptId: 20,
      children: [],
    };

    expect(findDeptNodeByPath([...departmentTree, duplicateRoot], "船山分公司")).toBe(duplicateRoot);
  });

  it("collects a department subtree from leaves to the selected parent", () => {
    const node = findDeptNodeByPath(departmentTree, "遂宁分公司/船山分公司");

    expect(node).not.toBeNull();
    expect(collectSubtreeDeptIds(node!)).toEqual([3, 2]);
  });

  it("allows department deletion only for the super administrator identity", () => {
    expect(canDeleteDepartments("super_admin")).toBe(true);
    expect(canDeleteDepartments("admin")).toBe(false);
    expect(canDeleteDepartments("system_admin")).toBe(false);
    expect(canDeleteDepartments("market_admin")).toBe(false);
  });
});
