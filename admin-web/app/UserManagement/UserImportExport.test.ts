import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { prepareManagedUserImportFile, USER_IMPORT_EXPORT_HEADERS } from "./UserImportExport";

const userRow = ["13900000001", "测试用户", "测试用户", "GD20260920002", "男", "普通用户", "市场部", "普通", "自有人员", "13900000001", ""];

/** 2026-09-21 之前下载的旧模板：没有“人员工号”列。 */
const LEGACY_HEADERS = USER_IMPORT_EXPORT_HEADERS.filter((header) => header !== "人员工号");
const legacyUserRow = ["13900000001", "测试用户", "测试用户", "男", "普通用户", "市场部", "普通", "自有人员", "13900000001", ""];

async function prepareRows(headers: string[], rows: unknown[][]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...rows]), "用户数据");
  const file = new File([XLSX.write(book, { type: "array", bookType: "xlsx" })], "users.xlsx");
  const prepared = await prepareManagedUserImportFile(file);
  const uploaded = XLSX.read(await prepared.file.arrayBuffer(), { type: "array" });
  return {
    rowCount: prepared.rowCount,
    rows: XLSX.utils.sheet_to_json<Record<string, string>>(uploaded.Sheets[uploaded.SheetNames[0]], { defval: "" }),
  };
}

describe("用户导入不携带密码", () => {
  it("上传文件不包含登录密码列", async () => {
    const result = await prepareRows([...USER_IMPORT_EXPORT_HEADERS], [userRow]);
    expect(result.rowCount).toBe(1);
    expect(result.rows[0]).not.toHaveProperty("登录密码");
    expect(result.rows[0]["用户账号"]).toBe(userRow[0]);
  });

  it("旧模板里多余的登录密码列会被丢弃（密码只由后端默认值决定）", async () => {
    const result = await prepareRows(
      [...USER_IMPORT_EXPORT_HEADERS, "登录密码"],
      [[...userRow, "MyPass!2026"]],
    );
    expect(result.rowCount).toBe(1);
    expect(result.rows[0]).not.toHaveProperty("登录密码");
  });

  it("空白行不会被当成用户", async () => {
    const result = await prepareRows([...USER_IMPORT_EXPORT_HEADERS], [userRow, []]);
    expect(result.rowCount).toBe(1);
  });
});

describe("用户导入人员工号", () => {
  it("新模板读取人员工号并原样上传", async () => {
    const result = await prepareRows([...USER_IMPORT_EXPORT_HEADERS], [userRow]);
    expect(result.rowCount).toBe(1);
    expect(result.rows[0]["人员工号"]).toBe("GD20260920002");
  });

  it("旧模板缺少人员工号列时仍可导入，该列补空", async () => {
    const result = await prepareRows([...LEGACY_HEADERS], [legacyUserRow]);
    expect(result.rowCount).toBe(1);
    expect(result.rows[0]["人员工号"]).toBe("");
    expect(result.rows[0]["用户账号"]).toBe(legacyUserRow[0]);
  });

  it("人员工号留空时上传空值，不报错", async () => {
    const blankRow = [...userRow];
    blankRow[3] = "";
    const result = await prepareRows([...USER_IMPORT_EXPORT_HEADERS], [blankRow]);
    expect(result.rows[0]["人员工号"]).toBe("");
  });

  it("人员工号超过 100 字符时报错", async () => {
    const longRow = [...userRow];
    longRow[3] = "X".repeat(101);
    await expect(prepareRows([...USER_IMPORT_EXPORT_HEADERS], [longRow]))
      .rejects.toThrow("人员工号");
  });

  it("模板示例行不会被误当成用户数据", async () => {
    const sampleRow = ["13800000000", "张三", "张三", "GD20260920001", "男", "普通用户",
      "遂宁分公司 / 船山分公司 / 集客部 /xx服务中心/xx建维中心",
      "普通/主管/总监/三级经理", "自有人员/三方", "13800000000", "zhangsan@example.com"];
    await expect(prepareRows([...USER_IMPORT_EXPORT_HEADERS], [sampleRow]))
      .rejects.toThrow("模板中只有示例行");
  });
});

describe("下载的用户导入模板", () => {
  const templateBytes = readFileSync(
    new URL("../../static/templates/user-import-template.xlsx", import.meta.url),
  );

  function templateFile() {
    return new File([templateBytes], "user-import-template.xlsx");
  }

  it("模板只有示例行时被识别并拒绝（证明示例行与表头都被正确识别）", async () => {
    // 若模板多出/缺少“人员工号”列，或示例行与 TEMPLATE_SAMPLE_ROW 不一致，
    // 这里会变成“导入文件中没有用户数据”或缺少字段，从而暴露脱节。
    await expect(prepareManagedUserImportFile(templateFile()))
      .rejects.toThrow("模板中只有示例行");
  });

  it("在模板示例行下方填写数据后，人员工号被保留", async () => {
    const book = XLSX.read(templateBytes, { type: "buffer" });
    const sheet = book.Sheets[book.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: false });
    const headers = rows[0].map(String);
    const dataRow = [...rows[1]];
    // 示例行里“用工类型/职位类型”是提示文案，需替换成合法值
    dataRow[0] = "13900000009";
    dataRow[3] = "GD20260920009";
    dataRow[headers.indexOf("手机号码")] = "13900000009";
    dataRow[headers.indexOf("用工类型")] = "自有人员";
    dataRow[headers.indexOf("职位类型")] = "客户经理";

    const filled = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(filled, XLSX.utils.aoa_to_sheet([headers, dataRow]), "用户数据");
    const file = new File(
      [XLSX.write(filled, { type: "array", bookType: "xlsx" })],
      "用户导入数据.xlsx",
    );

    const prepared = await prepareManagedUserImportFile(file);
    expect(prepared.rowCount).toBe(1);
    const uploaded = XLSX.read(await prepared.file.arrayBuffer(), { type: "array" });
    const parsed = XLSX.utils.sheet_to_json<Record<string, string>>(
      uploaded.Sheets[uploaded.SheetNames[0]], { defval: "" },
    );
    expect(parsed[0]["人员工号"]).toBe("GD20260920009");
  });
});
