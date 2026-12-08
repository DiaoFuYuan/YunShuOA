import { describe, expect, it } from "vitest";
import { normalizeManagedSysUser, normalizeSysUser } from "./index";

/**
 * 用户信息加载时的「人员工号」字段（sys_user.work_order_no）
 *
 * 后端 /api/sys/system/user/list 的 rows 按 sys_user 全列返回，
 * 这里保证前端把它读进 User.workOrderNo，用户管理列表才能显示该列。
 */
describe("用户信息加载人员工号字段", () => {
  it("从后端列表行的 snake_case 读出 work_order_no", () => {
    const user = normalizeSysUser({
      user_id: 1,
      nick_name: "张三",
      work_order_no: "GD20260920001",
    });
    expect(user.workOrderNo).toBe("GD20260920001");
  });

  it("兼容驼峰命名的 workOrderNo", () => {
    const user = normalizeSysUser({ id: 2, workOrderNo: "GD20260920002" });
    expect(user.workOrderNo).toBe("GD20260920002");
  });

  it("后端未赋值时归一为 null，不影响其它字段", () => {
    const user = normalizeSysUser({ user_id: 3, nick_name: "李四", work_order_no: null });
    expect(user.workOrderNo).toBeNull();
    expect(user.nickname).toBe("李四");
  });

  it("字段缺失时也不抛错", () => {
    expect(normalizeSysUser({ user_id: 4 }).workOrderNo).toBeNull();
    expect(normalizeManagedSysUser({ user_id: 4 }).workOrderNo).toBeNull();
  });

  it("ManagedUser（用户管理页使用）继承该字段", () => {
    const managed = normalizeManagedSysUser({
      user_id: 5,
      work_order_no: "GD20260920005",
      work_type: "0",
    });
    expect(managed.workOrderNo).toBe("GD20260920005");
  });
});
