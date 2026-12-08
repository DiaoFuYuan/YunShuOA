import { afterEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import type { ManagedUser } from "../Api/UserApi";
import { exportManagedUsers, USER_IMPORT_EXPORT_HEADERS } from "./UserImportExport";

vi.mock("xlsx", async (importOriginal) => ({
  ...await importOriginal<typeof import("xlsx")>(),
  writeFile: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function user(id: number, workType: "0" | "1" = "0", workOrderNo: string | null = null): ManagedUser {
  return {
    id, workType, account: "0013900000001", nickname: "昵称", realName: "测试用户",
    gender: "0", role: "普通用户", department: "遂宁分公司 / 市场部 / 服务中心",
    position: null, postType: "主管", phone: "13900000001", email: null,
    status: "0", lastLogin: null, createdAt: "", updatedAt: "", workOrderNo,
    avatar: null, deptId: 104, roleIds: [],
  };
}

describe("浏览器导出用户", () => {
  it("下载当前人员类型所有分页的数据，不请求导出或列表接口", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const rows = Array.from({ length: 45 }, (_, index) => user(index + 1));
    exportManagedUsers([...rows, user(46, "1")], "0");
    expect(fetch).not.toHaveBeenCalled();
    expect(XLSX.writeFile).toHaveBeenCalledTimes(1);
    const [book, filename] = vi.mocked(XLSX.writeFile).mock.calls[0];
    expect(filename).toBe("市场部自有人员.xlsx");
    const saved = XLSX.read(XLSX.write(book, { type: "array", bookType: "xlsx" }));
    const sheet = saved.Sheets[saved.SheetNames[0]];
    const data = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: "" });
    expect(data).toHaveLength(46);
    expect(data[0]).toEqual([...USER_IMPORT_EXPORT_HEADERS]);
    expect(data[1]).toEqual([
      "0013900000001", "昵称", "测试用户", "", "男", "普通用户",
      "遂宁分公司 / 市场部 / 服务中心", "主管", "自有人员", "13900000001", "",
    ]);
    expect(sheet.A2.t).toBe("s");
    expect(sheet.J2.t).toBe("s");
  });

  it("导出包含人员工号列", () => {
    exportManagedUsers([user(1, "0", "GD20260920001")], "0");
    const [book] = vi.mocked(XLSX.writeFile).mock.calls[0];
    const data = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
    expect(data[0][3]).toBe("人员工号");
    expect(data[1][3]).toBe("GD20260920001");
  });

  it("三方人员使用对应文件名和用工类型", () => {
    exportManagedUsers([user(1), { ...user(2, "1"), gender: "1" }], "1");
    const [book, filename] = vi.mocked(XLSX.writeFile).mock.calls[0];
    expect(filename).toBe("市场部三方人员.xlsx");
    const data = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
    expect(data).toHaveLength(2);
    expect(data[1][4]).toBe("女");
    expect(data[1][8]).toBe("三方");
  });

  it("没有对应人员时不生成空文件", () => {
    expect(() => exportManagedUsers([user(1, "1")], "0")).toThrow("暂无可导出的用户数据");
    expect(XLSX.writeFile).not.toHaveBeenCalled();
  });
});
