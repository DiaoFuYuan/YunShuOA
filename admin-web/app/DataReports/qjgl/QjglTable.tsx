import { useRef } from "react";
import type { QjglRecord } from "../../Api/QjglApi";
import {
  ActionMenu,
  EllipsisCell,
  FileButton,
  StatusTag,
  formatDateTime,
  hasFile,
  type FilePreview,
  type FilePreviewDetail,
} from "../shared";
import { WifiDataHoverCard } from "../WifiDataHoverCard";
import { useStickyColumnOffsets } from "../useStickyColumns";
import type { WifiDataSummaryState } from "../wifiSummary";

/**
 * 冻结列区间：本网号码 / 异网号码 / 异网归属 / 办理主体 / 客户姓名 / 身份证号。
 *
 * 列下标（0 开始）：0 选择、1 序号、2 工单号、3 提交人姓名、4 提交人联系方式、
 * 5 所属部门、6 本网号码 … 11 身份证号。
 * WHY: 横向滚动时靠这几列确认「这一行是谁」，冻结后不会滚出视野。
 */
const STICKY_START = 6;
const STICKY_COUNT = 6;

type QjglTableProps = {
  records: QjglRecord[];
  pageNum: number;
  pageSize: number;
  openActionId: number | null;
  openApprovalId: number | null;
  mutatingId: number | null;
  onDelete: (record: QjglRecord) => void;
  onEdit: (record: QjglRecord) => void;
  onOpenFilePreview: (
    paths: string | string[],
    type: FilePreview["type"],
    title: string,
    details?: FilePreviewDetail[],
  ) => void;
  onApprove: (record: QjglRecord, nextStatus: string) => void;
  /** 打开「历史驳回原因」时间线 */
  onShowRejectHistory: (record: QjglRecord) => void;
  onToggleAction: (recordId: number) => void;
  onToggleApproval: (recordId: number) => void;
  selectedIds: Set<number>;
  onSelectAll: (checked: boolean) => void;
  onSelectOne: (recordId: number, checked: boolean) => void;
  onRequestWifiSummary: (wifiDataId: number) => void;
  showWifiColumns: boolean;
  wifiSummaryById: Record<number, WifiDataSummaryState>;
};

/**
 * 从弃降工单提取「客户信息」，用于预览弹窗右侧与现场视频逐项对照。
 *
 * WHY: 视频里能看到身份证、门牌、套餐页，审核时需要一边看视频一边核对工单
 * 填写是否一致。只挑现场视频里可能出现、且需要核对的字段，不把整行数据都塞进去。
 */
function buildQjglPreviewDetails(record: QjglRecord): FilePreviewDetail[] {
  return [
    { label: "工单号", value: record.workOrderNo },
    { label: "客户姓名", value: record.customerName },
    { label: "身份证号", value: record.idNumber },
    { label: "本网号码", value: record.localNumber },
    { label: "异网号码", value: record.remoteNumber },
    { label: "异网归属", value: record.remoteAttribution },
    { label: "办理主体", value: record.handlingEntity },
    { label: "住址", value: record.address, multiline: true },
    { label: "性别", value: record.gender },
    { label: "民族", value: record.ethnicity },
  ];
}

export function QjglTable({
  records,
  pageNum,
  pageSize,
  openActionId,
  openApprovalId,
  mutatingId,
  onDelete,
  onEdit,
  onOpenFilePreview,
  onApprove,
  onShowRejectHistory,
  onToggleAction,
  onToggleApproval,
  selectedIds,
  onSelectAll,
  onSelectOne,
  onRequestWifiSummary,
  showWifiColumns,
  wifiSummaryById,
}: QjglTableProps) {
  const allSelected = records.length > 0 && records.every((record) => selectedIds.has(record.id));

  const tableRef = useRef<HTMLTableElement | null>(null);
  const stickyOffsets = useStickyColumnOffsets(tableRef, STICKY_START, STICKY_COUNT);

  /** 冻结列的 className / left 偏移（未测量完成时不下发，避免首帧重叠） */
  function frozenProps(columnIndex: number) {
    if (stickyOffsets.length !== STICKY_COUNT) return {};
    const offset = stickyOffsets[columnIndex - STICKY_START];
    if (offset === undefined) return {};
    const isLast = columnIndex === STICKY_START + STICKY_COUNT - 1;
    return {
      className: isLast
        ? "data-admin-table__frozen data-admin-table__frozen-end"
        : "data-admin-table__frozen",
      style: { left: offset },
    };
  }

  return (
    <table className="data-admin-table" ref={tableRef}>
      <thead>
        <tr>
          <th className="data-admin-table__check">
            <input
              aria-label="选择本页全部弃降管理记录"
              checked={allSelected}
              onChange={(event) => onSelectAll(event.target.checked)}
              type="checkbox"
            />
          </th>
          <th>序号</th>
          <th>工单号</th>
          <th>提交人姓名</th>
          <th>提交人联系方式</th>
          <th>所属部门</th>
          <th {...frozenProps(6)}>本网号码</th>
          <th {...frozenProps(7)}>异网号码</th>
          <th {...frozenProps(8)}>异网归属</th>
          <th {...frozenProps(9)}>办理主体</th>
          <th {...frozenProps(10)}>客户姓名</th>
          <th {...frozenProps(11)}>身份证号</th>
          <th>住址</th>
          <th>性别</th>
          <th>民族</th>
          <th>工单状态</th>
          <th>审核人员</th>
          <th>退回原因</th>
          <th>参考文件</th>
          <th>补充信息</th>
          <th>新增客户意向</th>
          <th>一级科目</th>
          <th>二级科目</th>
          <th>目标库编号</th>
          {showWifiColumns && (
            <>
              <th>自然村ID</th>
              <th>关联WiFi数据ID</th>
              <th>WIFI运营商</th>
              <th>经度</th>
              <th>纬度</th>
              <th>所属自然村CH端质差分析</th>
              <th>WIFI设备覆盖分析</th>
            </>
          )}
          <th>创建时间</th>
          <th>更新时间</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        {records.map((record, index) => (
          <tr key={`${record.id}-${record.workOrderNo}`}>
            <td className="data-admin-table__check">
              <input
                aria-label={`选择弃降工单 ${record.workOrderNo}`}
                checked={selectedIds.has(record.id)}
                disabled={mutatingId === record.id}
                onChange={(event) => onSelectOne(record.id, event.target.checked)}
                type="checkbox"
              />
            </td>
            <td>{(pageNum - 1) * pageSize + index + 1}</td>
            <td>{record.workOrderNo}</td>
            <td>{record.submitterName}</td>
            <td>{record.submitterPhone}</td>
            <td>{record.branchName}</td>
            <td {...frozenProps(6)}>{record.localNumber}</td>
            <td {...frozenProps(7)}>{record.remoteNumber}</td>
            <td {...frozenProps(8)}>{record.remoteAttribution}</td>
            <td {...frozenProps(9)}>{record.handlingEntity}</td>
            <td {...frozenProps(10)}>{record.customerName}</td>
            <td {...frozenProps(11)}>{record.idNumber}</td>
            <EllipsisCell value={record.address} />
            <td>{record.gender}</td>
            <td>{record.ethnicity}</td>
            <td>
              <StatusTag status={record.workOrderStatus} />
            </td>
            <td>{record.reviewerName || "-"}</td>
            <EllipsisCell value={record.returnReason || "-"} />
            <td>
              {/* 参考文件：按实际存在的文件类型自动给入口——
                  有照片显示「查看照片(n)」，有视频显示「查看视频」，
                  两者都没有则显示 "-"，避免点进去空预览 */}
              {hasFile(record.videoPath) || record.imagePaths.length > 0 ? (
                <div className="data-admin-file-cell">
                  {record.imagePaths.length > 0 ? (
                    <FileButton
                      disabled={false}
                      label={`查看照片(${record.imagePaths.length})`}
                      onClick={() => onOpenFilePreview(
                        record.imagePaths,
                        "image",
                        "查看现场照片",
                        buildQjglPreviewDetails(record),
                      )}
                    />
                  ) : null}
                  {hasFile(record.videoPath) ? (
                    <FileButton
                      disabled={false}
                      label="查看视频"
                      onClick={() => onOpenFilePreview(
                        record.videoPath,
                        "video",
                        "查看现场视频",
                        buildQjglPreviewDetails(record),
                      )}
                    />
                  ) : null}
                </div>
              ) : (
                "-"
              )}
            </td>
            <EllipsisCell value={record.supplementaryInfo} />
            <EllipsisCell value={record.newCustomerIntent} />
            <td>{record.resourcePrimary}</td>
            <EllipsisCell value={record.resourceSecondary} />
            <td>{record.resourceTertiary}</td>
            {showWifiColumns && (
              <>
                <td>{record.villageId}</td>
                <td className="data-admin-table__wifi-cell">
                  <WifiDataHoverCard
                    onRequestSummary={onRequestWifiSummary}
                    summary={record.wifiDataId === null ? undefined : wifiSummaryById[record.wifiDataId]}
                    wifiDataId={record.wifiDataId}
                  />
                </td>
                <td>{record.wifiOperator}</td>
                <td>{record.longitude}</td>
                <td>{record.latitude}</td>
                <td>{record.gridId}</td>
                <td>{record.microGridId}</td>
              </>
            )}
            <td>{formatDateTime(record.createTime)}</td>
            <td>{formatDateTime(record.updateTime)}</td>
            <td className="data-admin-table__action-cell">
              <ActionMenu
                approvedStatus="已弃降"
                recordId={record.id}
                workOrderStatus={record.workOrderStatus}
                openActionId={openActionId}
                openApprovalId={openApprovalId}
                disabled={mutatingId === record.id}
                onApprove={(nextStatus) => onApprove(record, nextStatus)}
                onShowRejectHistory={() => onShowRejectHistory(record)}
                rejectHistoryCount={record.returnReasonHistory.length}
                onDelete={() => onDelete(record)}
                onEdit={() => onEdit(record)}
                onToggleAction={onToggleAction}
                onToggleApproval={onToggleApproval}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
