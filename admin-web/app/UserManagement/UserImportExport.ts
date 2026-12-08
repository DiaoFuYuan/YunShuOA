import * as XLSX from "xlsx";
import type { ManagedUser, PersonnelType } from "../Api/UserApi";

export const USER_IMPORT_EXPORT_HEADERS = [
  "用户账号",
  "用户昵称",
  "真实姓名",
  "人员工号",
  "性别",
  "用户角色",
  "部门",
  "职位类型",
  "用工类型",
  "手机号码",
  "邮箱",
] as const;

/** 可留空的列：模板缺失时仍允许导入，兼容 2026-09-21 之前下载的旧模板。 */
const OPTIONAL_IMPORT_HEADERS = ["人员工号"] as const;

const REQUIRED_IMPORT_HEADERS = [
  "用户账号",
  "用户昵称",
  "真实姓名",
  "部门",
  "手机号码",
] as const;

const TEMPLATE_SAMPLE_ROW = [
  "13800000000",
  "张三",
  "张三",
  "GD20260920001",
  "男",
  "普通用户",
  "遂宁分公司 / 船山分公司 / 集客部 /xx服务中心/xx建维中心",
  "普通/主管/总监/三级经理",
  "自有人员/三方",
  "13800000000",
  "zhangsan@example.com",
] as const;

const MAX_IMPORT_FILE_SIZE = 20 * 1024 * 1024;
/** 与后端 `sys_user.work_order_no` 的 varchar(100) 对齐。 */
const MAX_WORK_ORDER_NO_LENGTH = 100;
const EXCEL_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** 使用已经加载完成的列表快照下载，不触发后端导出或用户数据刷新。 */
export function exportManagedUsers(users: readonly ManagedUser[], workType: PersonnelType): void {
  const rows = users.filter((user) => user.workType === workType);
  if (rows.length === 0) throw new Error("暂无可导出的用户数据");
  const sheet = XLSX.utils.aoa_to_sheet([
    [...USER_IMPORT_EXPORT_HEADERS],
    ...rows.map((user) => [
      user.account,
      user.nickname ?? "",
      user.realName ?? "",
      user.workOrderNo ?? "",
      user.gender === "0" || user.gender === "男" ? "男"
        : user.gender === "1" || user.gender === "女" ? "女" : "未知",
      user.role,
      user.department ?? "",
      user.postType ?? user.position ?? "",
      user.workType === "0" ? "自有人员" : "三方",
      user.phone ?? "",
      user.email ?? "",
    ]),
  ]);
  sheet["!cols"] = USER_IMPORT_EXPORT_HEADERS.map((header) => ({
    wch: header === "部门" ? 48 : 20,
  }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "用户数据");
  XLSX.writeFile(workbook, `市场部${workType === "0" ? "自有人员" : "三方人员"}.xlsx`, {
    bookType: "xlsx",
    compression: true,
  });
}

export type PreparedManagedUserImport = {
  file: File;
  rowCount: number;
};

type ImportDataRow = {
  cells: unknown[];
  excelRow: number;
};

export async function prepareManagedUserImportFile(file: File): Promise<PreparedManagedUserImport> {
  validateImportFile(file);
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  } catch {
    throw new Error("无法读取 Excel 文件，请使用下载的用户导入模板填写后重试");
  }

  const firstSheetName = workbook.SheetNames[0];
  const firstSheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined;
  if (!firstSheet) throw new Error("Excel 文件中没有可导入的工作表");

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
    header: 1,
    defval: "",
    blankrows: false,
    raw: false,
  });
  if (rawRows.length === 0) throw new Error("Excel 文件内容为空");

  const sourceHeaders = rawRows[0].map(normalizeCellText);
  const missingHeaders = USER_IMPORT_EXPORT_HEADERS.filter(
    (header) => !isOptionalImportHeader(header) && !sourceHeaders.includes(header),
  );
  if (missingHeaders.length > 0) {
    throw new Error(`导入文件缺少字段：${missingHeaders.join("、")}`);
  }

  const columnIndexes = USER_IMPORT_EXPORT_HEADERS.map((header) => sourceHeaders.indexOf(header));
  const orderedRows: ImportDataRow[] = rawRows
    .slice(1)
    .map((row, index) => ({
      cells: columnIndexes.map((columnIndex) => row[columnIndex] ?? ""),
      excelRow: index + 2,
    }))
    .filter(({ cells }) => cells.some((cell) => normalizeCellText(cell) !== ""));
  const dataRows = orderedRows.filter(({ cells }) => !isTemplateSampleRow(cells));
  if (dataRows.length === 0) {
    throw new Error(orderedRows.length > 0
      ? "模板中只有示例行，请填写真实用户数据后再导入"
      : "导入文件中没有用户数据");
  }

  validateImportRows(dataRows);

  const sanitizedWorkbook = XLSX.utils.book_new();
  const sanitizedSheet = XLSX.utils.aoa_to_sheet([
    [...USER_IMPORT_EXPORT_HEADERS],
    ...dataRows.map(({ cells }) => cells),
  ]);
  sanitizedSheet["!cols"] = USER_IMPORT_EXPORT_HEADERS.map((header) => ({
    wch: Math.max(header.length + 4, 14),
  }));
  XLSX.utils.book_append_sheet(sanitizedWorkbook, sanitizedSheet, "用户数据");
  const data = XLSX.write(sanitizedWorkbook, { type: "array", bookType: "xlsx" });
  const sanitizedName = file.name.replace(/\.(?:xlsx?|xls)$/i, "") || "用户导入数据";

  return {
    file: new File([data], `${sanitizedName}.xlsx`, { type: EXCEL_MIME }),
    rowCount: dataRows.length,
  };
}

function validateImportFile(file: File): void {
  if (!/\.xlsx?$/i.test(file.name)) {
    throw new Error("请选择 .xlsx 或 .xls 格式的 Excel 文件");
  }
  if (file.size <= 0) throw new Error("导入文件为空");
  if (file.size > MAX_IMPORT_FILE_SIZE) throw new Error("导入文件不能超过 20MB");
}

function validateImportRows(rows: ImportDataRow[]): void {
  const headerIndexes = Object.fromEntries(
    USER_IMPORT_EXPORT_HEADERS.map((header, index) => [header, index]),
  ) as Record<(typeof USER_IMPORT_EXPORT_HEADERS)[number], number>;
  const seenAccounts = new Set<string>();
  const seenPhones = new Set<string>();

  rows.forEach(({ cells, excelRow }) => {
    for (const header of REQUIRED_IMPORT_HEADERS) {
      if (!normalizeCellText(cells[headerIndexes[header]])) {
        throw new Error(`第 ${excelRow} 行“${header}”不能为空`);
      }
    }

    const account = normalizeCellText(cells[headerIndexes["用户账号"]]);
    const phone = normalizeCellText(cells[headerIndexes["手机号码"]]);
    const workType = normalizeCellText(cells[headerIndexes["用工类型"]]);
    const workOrderNo = normalizeCellText(cells[headerIndexes["人员工号"]]);
    if (workOrderNo.length > MAX_WORK_ORDER_NO_LENGTH) {
      throw new Error(`第 ${excelRow} 行“人员工号”不能超过 ${MAX_WORK_ORDER_NO_LENGTH} 个字符`);
    }
    if (seenAccounts.has(account)) throw new Error(`第 ${excelRow} 行用户账号“${account}”重复`);
    if (seenPhones.has(phone)) throw new Error(`第 ${excelRow} 行手机号码“${phone}”重复`);
    if (!/^[0-9]{11}$/.test(phone)) {
      throw new Error(`第 ${excelRow} 行“手机号码”必须为 11 位数字`);
    }
    if (workType && !["自有人员", "三方", "三方人员", "0", "1"].includes(workType)) {
      throw new Error(`第 ${excelRow} 行“用工类型”应填写“自有人员”或“三方”`);
    }
    seenAccounts.add(account);
    seenPhones.add(phone);
  });
}

function isTemplateSampleRow(row: unknown[]): boolean {
  return TEMPLATE_SAMPLE_ROW.every((value, index) => normalizeCellText(row[index]) === value);
}

function isOptionalImportHeader(header: string): boolean {
  return (OPTIONAL_IMPORT_HEADERS as readonly string[]).includes(header);
}

function normalizeCellText(value: unknown): string {
  return String(value ?? "").trim().replace(/^\uFEFF/, "");
}
