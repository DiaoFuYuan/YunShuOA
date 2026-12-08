import {
  fetchScDatasummaryYwPage,
  fetchScServiceDatasummaryYwPage,
  fetchScServiceVillageDatasummaryYwPage,
  type ScDatasummaryYwMetrics,
  type ScDatasummaryYwRow,
  type ScServiceDatasummaryYwRow,
  type ScServiceVillageDatasummaryYwRow,
} from "../Api/Api";

/**
 * 运营数据汇总「全量导出」
 *
 * 三个汇总表都是只读物化表，行数可控（区县 6 行 / 服务中心 84 行 /
 * 自然村约 7400 行），因此导出采用「前端翻页拉全量 + 浏览器生成 xlsx」：
 * - 复用现有 /list 接口与既有权限，无需新增后端导出接口或登记菜单权限。
 * - **导出始终为全表：不传 district/keyword 等筛选参数**，页面上的筛选只影响表格
 *   展示，不影响导出结果。因此导出时统一从第 1 页开始逐页拉取。
 * - 翻页必须**顺序**执行（不并发）：并发翻页会瞬时占用大量数据库连接，
 *   本项目曾因连接池耗尽出现 1040 报错。
 * - xlsx 库按需动态加载，避免给运营数据页的首屏体积额外增加约 425KB。
 */

/** 单次翻页条数：太小则请求次数多，太大则单个响应体过大。 */
const EXPORT_PAGE_SIZE = 500;
/** 兜底上限，防止接口 total 异常导致无限翻页（200 × 500 = 10 万行）。 */
const MAX_EXPORT_PAGES = 200;

type ExportValue = string | number | null | undefined;
type ExportRow = Record<string, ExportValue>;

/** 九项运营指标列（顺序即导出列顺序，与页面表头保持一致）。 */
const METRIC_COLUMNS: Array<{ header: string; key: keyof ScDatasummaryYwMetrics }> = [
  { header: "派单量", key: "dispatch_count" },
  { header: "A类派单", key: "dispatch_a_count" },
  { header: "其中A类质差", key: "dispatch_a_poor_count" },
  { header: "B类派单", key: "dispatch_b_count" },
  { header: "其中B类质差", key: "dispatch_b_poor_count" },
  { header: "已打卡量", key: "checkin_count" },
  { header: "蓄水量", key: "storage_count" },
  { header: "弃降量", key: "abandon_count" },
  { header: "现场办结量", key: "onsite_done_count" },
];

/** 顺序翻页拉取全量数据，失败即中断（由调用方提示错误）。 */
async function collectAllPages<TRow>(
  fetchPage: (pageNum: number, pageSize: number) => Promise<{ rows: TRow[]; total: number }>,
): Promise<TRow[]> {
  const rows: TRow[] = [];
  for (let pageNum = 1; pageNum <= MAX_EXPORT_PAGES; pageNum += 1) {
    const result = await fetchPage(pageNum, EXPORT_PAGE_SIZE);
    rows.push(...result.rows);
    // 返回空页或已取满总数即结束；total 异常变小时也能安全退出。
    if (result.rows.length === 0 || rows.length >= result.total) break;
  }
  return rows;
}

function metricValues(row: ScDatasummaryYwMetrics): ExportRow {
  const values: ExportRow = {};
  for (const column of METRIC_COLUMNS) {
    values[column.header] = row[column.key] as ExportValue;
  }
  return values;
}

/** 物化表重算时间：统一成 "YYYY-MM-DD HH:mm:ss"，无值导出空单元格。 */
function formatExportTime(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace("T", " ").slice(0, 19);
}

function buildDistrictRow(row: ScDatasummaryYwRow): ExportRow {
  return {
    区县: row.district,
    ...metricValues(row),
    数据更新时间: formatExportTime(row.updated_at),
  };
}

function buildServiceCenterRow(row: ScServiceDatasummaryYwRow): ExportRow {
  return {
    区县: row.district,
    服务中心: row.service_center,
    ...metricValues(row),
    数据更新时间: formatExportTime(row.updated_at),
  };
}

function buildVillageRow(row: ScServiceVillageDatasummaryYwRow): ExportRow {
  return {
    区县: row.district,
    服务中心: row.service_center,
    自然村ID: row.village_id,
    ...metricValues(row),
    数据更新时间: formatExportTime(row.updated_at),
  };
}

/** 防公式注入：以 = + - @ 开头的文本前置单引号，避免 Excel 执行。 */
function safeExportValue(value: ExportValue): string | number {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value;
  const text = String(value).replace(/\r?\n+/g, " ");
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

/** 按字符显示宽度估算列宽（中日韩全角按 2 计）。 */
function getTextWidth(value: ExportValue): number {
  return Array.from(String(value ?? "")).reduce(
    (width, character) => width + (/[^\x00-\xff]/.test(character) ? 2 : 1),
    0,
  );
}

function formatDateStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

type XlsxModule = typeof import("xlsx");

/** xlsx 是 CJS 依赖，Vite 预打包后可能只在 default 上暴露，这里兼容两种形态。 */
async function loadXlsx(): Promise<XlsxModule> {
  const module = (await import("xlsx")) as XlsxModule & { default?: XlsxModule };
  return typeof module.writeFile === "function" ? module : module.default ?? module;
}

async function downloadWorkbook(
  rows: ExportRow[],
  sheetName: string,
  filePrefix: string,
): Promise<void> {
  if (rows.length === 0) {
    throw new Error("暂无可导出的数据");
  }

  const XLSX = await loadXlsx();
  const safeRows = rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([header, value]) => [header, safeExportValue(value)]),
  ));

  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(safeRows);
  const headers = Object.keys(safeRows[0]);

  sheet["!cols"] = headers.map((header) => {
    const contentWidth = safeRows.reduce(
      (maximum, row) => Math.max(maximum, getTextWidth(row[header])),
      getTextWidth(header),
    );
    return { wch: Math.min(36, Math.max(12, contentWidth + 2)) };
  });
  sheet["!rows"] = [{ hpt: 24 }, ...safeRows.map(() => ({ hpt: 20 }))];
  if (sheet["!ref"]) {
    sheet["!autofilter"] = { ref: sheet["!ref"] };
  }

  XLSX.utils.book_append_sheet(workbook, sheet, sheetName.slice(0, 31));
  workbook.Props = {
    Title: sheetName,
    Subject: "运营数据汇总全量导出",
    Author: "云枢OA",
    CreatedDate: new Date(),
  };
  XLSX.writeFile(workbook, `${filePrefix}-${formatDateStamp(new Date())}.xlsx`, {
    compression: true,
  });
}

/** 导出区县运营数据汇总（全量 6 行，含“全市”汇总行）。 */
export async function exportDistrictSummaryFull(): Promise<number> {
  const rows = await collectAllPages((pageNum, pageSize) =>
    fetchScDatasummaryYwPage({ page_num: pageNum, page_size: pageSize }),
  );
  await downloadWorkbook(rows.map(buildDistrictRow), "区县运营数据汇总", "区县运营数据汇总");
  return rows.length;
}

/** 导出服务中心运营数据汇总（全表 84 行，不受页面筛选影响）。 */
export async function exportServiceCenterSummaryFull(): Promise<number> {
  const rows = await collectAllPages((pageNum, pageSize) =>
    fetchScServiceDatasummaryYwPage({ page_num: pageNum, page_size: pageSize }),
  );
  await downloadWorkbook(rows.map(buildServiceCenterRow), "服务中心运营数据汇总", "服务中心运营数据汇总");
  return rows.length;
}

/** 导出自然村运营数据汇总（全表约 7400 行，不受页面筛选影响）。 */
export async function exportVillageSummaryFull(): Promise<number> {
  const rows = await collectAllPages((pageNum, pageSize) =>
    fetchScServiceVillageDatasummaryYwPage({ page_num: pageNum, page_size: pageSize }),
  );
  await downloadWorkbook(rows.map(buildVillageRow), "自然村运营数据汇总", "自然村运营数据汇总");
  return rows.length;
}

/**
 * 通用 xlsx 导出：供看板等其它模块复用（对象键顺序即导出列顺序）。
 *
 * 复用同一套公式注入防护、列宽估算与文件名日期戳，只是不再限定数据来源。
 */
export async function exportRowsToXlsx(
  rows: Array<Record<string, ExportValue>>,
  sheetName: string,
  filePrefix: string,
): Promise<void> {
  await downloadWorkbook(rows, sheetName, filePrefix);
}
