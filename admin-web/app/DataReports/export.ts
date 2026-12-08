import * as XLSX from "xlsx";
import type { CkxsRecord } from "../Api/CkxsApi";
import type { QjglRecord } from "../Api/QjglApi";
import type { XcbjRecord } from "../Api/XcbjApi";
import { formatDateTime } from "./shared";

type ExportValue = string | number | null | undefined;

type TableExportOptions = {
  rowNumbers?: number[];
  showWifiColumns?: boolean;
};

const COLUMN_WIDTHS: Record<string, number> = {
  序号: 8,
  工单号: 22,
  手机号: 16,
  关键人姓名: 14,
  地址: 32,
  单元门牌号: 18,
  号码归属: 14,
  套餐档次: 14,
  实际消费: 12,
  宽带成员数: 14,
  下次预约时间: 20,
  预约套餐备注: 28,
  问查算比单: 32,
  补充信息: 28,
  新增客户意向: 24,
  工单状态: 14,
  审核人员: 14,
  提交人: 12,
  提交人姓名: 14,
  提交人手机号: 18,
  提交人联系方式: 18,
  所属部门: 22,
  本网号码: 16,
  异网号码: 16,
  异网归属: 14,
  办理主体: 16,
  客户姓名: 14,
  身份证号: 22,
  住址: 32,
  性别: 8,
  民族: 10,
  关联WiFi数据ID: 20,
  "关联 WiFi 数据 ID": 20,
  WIFI运营商: 16,
  "WiFi 运营商": 16,
  经度: 15,
  纬度: 15,
  所属自然村CH端质差分析: 26,
  WIFI设备覆盖分析: 22,
  电话号码: 16,
  点位地址: 32,
  行政区: 16,
  服务中心: 22,
  自然村ID: 20,
  创建时间: 20,
  更新时间: 20,
};

function safeExportValue(value: ExportValue): string | number {
  if (value === null || value === undefined) return "";
  const text = String(value).replace(/\r?\n+/g, " ");
  // Prevent spreadsheet formula injection when a field starts with a formula marker.
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function getTextWidth(value: ExportValue): number {
  return Array.from(String(value ?? "")).reduce(
    (width, character) => width + (/[^\x00-\xff]/.test(character) ? 2 : 1),
    0,
  );
}

function formatWorksheet(sheet: XLSX.WorkSheet, rows: Array<Record<string, ExportValue>>): void {
  if (rows.length === 0 || !sheet["!ref"]) return;
  const headers = Object.keys(rows[0]);

  sheet["!cols"] = headers.map((header) => {
    const contentWidth = rows.reduce(
      (maximum, row) => Math.max(maximum, getTextWidth(row[header])),
      getTextWidth(header),
    );
    return {
      wch: Math.min(36, Math.max(COLUMN_WIDTHS[header] ?? 12, contentWidth + 2)),
    };
  });
  sheet["!rows"] = [
    { hpt: 26 },
    ...rows.map(() => ({ hpt: 22 })),
  ];
  sheet["!autofilter"] = { ref: sheet["!ref"] };
  sheet["!margins"] = {
    left: 0.3,
    right: 0.3,
    top: 0.5,
    bottom: 0.5,
    header: 0.2,
    footer: 0.2,
  };
}

function downloadWorkbook(rows: Array<Record<string, ExportValue>>, sheetName: string, filePrefix: string): void {
  const workbook = XLSX.utils.book_new();
  const safeRows = rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, safeExportValue(value)]),
  ));
  const sheet = XLSX.utils.json_to_sheet(
    safeRows,
  );
  formatWorksheet(sheet, safeRows);
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName.slice(0, 31));
  workbook.Props = {
    Title: `${sheetName}数据报表`,
    Subject: `${sheetName}当前页面导出`,
    Author: "数据管理平台",
    CreatedDate: new Date(),
  };
  const date = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${filePrefix}-${date}.xlsx`, {
    cellStyles: true,
    compression: true,
  });
}

export function exportCkxsRecords(records: CkxsRecord[], options: TableExportOptions = {}): void {
  const { rowNumbers = [], showWifiColumns = true } = options;
  downloadWorkbook(
    records.map((record, index) => ({
      序号: rowNumbers[index] ?? index + 1,
      工单号: record.workOrderNo,
      手机号: record.contactPhone,
      关键人姓名: record.contactName,
      地址: record.contactAddress,
      单元门牌号: record.unitDoorNumber,
      号码归属: record.numberAttribution,
      套餐档次: record.packageTier,
      实际消费: record.actualConsumption,
      宽带成员数: record.broadbandMemberCount,
      下次预约时间: formatDateTime(record.nextAppointmentTime),
      预约套餐备注: record.appointmentPackageRemark,
      问查算比单: record.inquiryComparisonPath,
      补充信息: record.supplementaryInfo,
      新增客户意向: record.newCustomerIntent,
      工单状态: record.workOrderStatus,
      审核人员: record.reviewerName || "-",
      提交人: record.submitterName,
      提交人手机号: record.submitterPhone,
      所属部门: record.branchName,
      ...(showWifiColumns ? {
        自然村ID: record.villageId,
        关联WiFi数据ID: record.wifiDataId ?? "-",
        WIFI运营商: record.wifiOperator,
        经度: record.longitude,
        纬度: record.latitude,
        所属自然村CH端质差分析: record.gridId,
        WIFI设备覆盖分析: record.microGridId,
      } : {}),
      创建时间: formatDateTime(record.createTime),
      更新时间: formatDateTime(record.updateTime),
    })),
    "触客蓄水",
    "触客蓄水数据",
  );
}

export function exportQjglRecords(records: QjglRecord[], options: TableExportOptions = {}): void {
  const { rowNumbers = [], showWifiColumns = true } = options;
  downloadWorkbook(
    records.map((record, index) => ({
      序号: rowNumbers[index] ?? index + 1,
      工单号: record.workOrderNo,
      提交人姓名: record.submitterName,
      提交人联系方式: record.submitterPhone,
      所属部门: record.branchName,
      本网号码: record.localNumber,
      异网号码: record.remoteNumber,
      异网归属: record.remoteAttribution,
      办理主体: record.handlingEntity,
      客户姓名: record.customerName,
      身份证号: record.idNumber,
      住址: record.address,
      性别: record.gender,
      民族: record.ethnicity,
      工单状态: record.workOrderStatus,
      审核人员: record.reviewerName || "-",
      补充信息: record.supplementaryInfo,
      新增客户意向: record.newCustomerIntent,
      一级科目: record.resourcePrimary,
      二级科目: record.resourceSecondary,
      目标库编号: record.resourceTertiary,
      ...(showWifiColumns ? {
        自然村ID: record.villageId,
        关联WiFi数据ID: record.wifiDataId ?? "-",
        WIFI运营商: record.wifiOperator,
        经度: record.longitude,
        纬度: record.latitude,
        所属自然村CH端质差分析: record.gridId,
        WIFI设备覆盖分析: record.microGridId,
      } : {}),
      创建时间: formatDateTime(record.createTime),
      更新时间: formatDateTime(record.updateTime),
    })),
    "弃降管理",
    "弃降管理数据",
  );
}

export function exportXcbjRecords(records: XcbjRecord[], options: TableExportOptions = {}): void {
  const { rowNumbers = [] } = options;
  downloadWorkbook(
    records.map((record, index) => ({
      序号: rowNumbers[index] ?? index + 1,
      客户姓名: record.customerName,
      电话号码: record.phoneNumber,
      点位地址: record.siteAddress,
      "关联 WiFi 数据 ID": record.wifiDataId ?? "-",
      行政区: record.wifiDistrict,
      服务中心: record.wifiServiceCenter,
      "WiFi 运营商": record.wifiOperator,
      自然村ID: record.wifiVillageId,
      创建时间: formatDateTime(record.createTime),
      更新时间: formatDateTime(record.updateTime),
    })),
    "现场办结",
    "现场办结数据",
  );
}
