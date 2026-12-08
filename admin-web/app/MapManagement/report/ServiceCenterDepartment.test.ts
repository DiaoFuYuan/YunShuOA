import { describe, expect, it } from "vitest";
import type { DepartmentNode, User } from "../../Api/UserApi";
import type { DrawingTask } from "../dispatch/TaskSelection";
import { buildDepartmentPaths, resolveTaskDepartmentPath } from "./ServiceCenterDepartment";

const hierarchy: DepartmentNode[] = [{
  name: "遂宁分公司",
  deptId: 1,
  userCount: 0,
  children: [{
    name: "射洪分公司",
    deptId: 2,
    userCount: 0,
    children: [{
      name: "市场部",
      deptId: 3,
      userCount: 0,
      children: [{ name: "沱牌服务中心", deptId: 4, userCount: 1, children: [] }],
    }],
  }],
}];

function task(serviceCenter: string, phone = "13800000001"): DrawingTask {
  return {
    id: "1",
    dbId: 1,
    name: "任务区1",
    polygon: [],
    pointCount: 1,
    pointIds: [1],
    pointCoords: [{ id: 1, lat: 30, lng: 105 }],
    createdAt: "2026-09-05",
    finishedAt: null,
    status: "任务进行中",
    dispatchedTo: "张三",
    dispatchedPhone: phone,
    dispatchedServiceCenter: serviceCenter,
    colorIndex: 0,
  };
}

function user(department: string): User {
  return {
    id: 1,
    account: "13800000001",
    nickname: null,
    realName: "张三",
    gender: null,
    role: "",
    department,
    position: null,
    phone: "13800000001",
    email: null,
    status: "0",
    lastLogin: null,
    createdAt: "",
    updatedAt: "",
    workOrderNo: null,
  };
}

describe("service center department path", () => {
  it("优先按被派人手机号使用当前四级部门全路径", () => {
    expect(resolveTaskDepartmentPath(
      task("沱牌服务中心"),
      { paths: [], users: [user("遂宁分公司/射洪分公司/市场部/沱牌服务中心")] },
      "射洪市",
    )).toBe("遂宁分公司 / 射洪分公司 / 市场部 / 沱牌服务中心");
  });

  it("历史短名称可由当前区县四级部门树补全", () => {
    const paths = buildDepartmentPaths(hierarchy);
    expect(resolveTaskDepartmentPath(
      task("沱牌服务中心", ""),
      { paths, users: [] },
      "射洪市",
    )).toBe("遂宁分公司 / 射洪分公司 / 市场部 / 沱牌服务中心");
  });

  it("同名服务中心只匹配当前地图所属区县", () => {
    expect(resolveTaskDepartmentPath(
      task("沱牌服务中心", ""),
      {
        paths: [
          "遂宁分公司 / 船山分公司 / 市场部 / 沱牌服务中心",
          "遂宁分公司 / 射洪分公司 / 市场部 / 沱牌服务中心",
        ],
        users: [],
      },
      "射洪市",
    )).toBe("遂宁分公司 / 射洪分公司 / 市场部 / 沱牌服务中心");
  });

  it("已经完整的路径只统一分隔符格式", () => {
    expect(resolveTaskDepartmentPath(
      task("遂宁分公司/射洪分公司/市场部/仁和服务中心", ""),
      { paths: [], users: [] },
      "射洪市",
    )).toBe("遂宁分公司 / 射洪分公司 / 市场部 / 仁和服务中心");
  });
});
