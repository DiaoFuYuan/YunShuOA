import { useRef } from "react";
import type { CkxsRecord } from "../../Api/CkxsApi";
import {
  ActionMenu,
  EllipsisCell,
  FileButton,
  StatusTag,
  formatDateTime,
  hasFile,
  type FilePreview,
} from "../shared";
import { WifiDataHoverCard } from "../WifiDataHoverCard";
import { useStickyColumnOffsets } from "../useStickyColumns";
import type { WifiDataSummaryState } from "../wifiSummary";

/**
 * 冻结列区间：手机号 / 关键人姓名 / 地址 / 单元门牌号 / 号码归属。
 *
 * 列下标（0 开始）：0 选择、1 序号、2 工单号、3 手机号 … 7 号码归属。
 * WHY: 横向滚动时靠这几列确认「这一行是谁」，冻结后不会滚出视野。
 */
const STICKY_START = 3;
const STICKY_COUNT = 5;

type CkxsTableProps = {
  records: CkxsRecord[];
  pageNum: number;
  pageSize: number;
  openActionId: number | null;
  openApprovalId: number | null;
  mutatingId: number | null;
  onDelete: (record: CkxsRecord) => void;
  onEdit: (record: CkxsRecord) => void;
  onOpenFilePreview: (paths: string | string[], type: FilePreview["type"], title: string) => void;
  onApprove: (record: CkxsRecord, nextStatus: string) => void;
  /** 打开「历史驳回原因」时间线（蓄水暂无历史数据，按钮会置灰） */
  onShowRejectHistory: (record: CkxsRecord) => void;
  onToggleAction: (recordId: number) => void;
  onToggleApproval: (recordId: number) => void;
  selectedIds: Set<number>;
  onSelectAll: (checked: boolean) => void;
  onSelectOne: (recordId: number, checked: boolean) => void;
  onRequestWifiSummary: (wifiDataId: number) => void;
  wifiSummaryById: Record<number, WifiDataSummaryState>;
  showWifiColumns: boolean;
};

export function CkxsTable({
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
  wifiSummaryById,
  showWifiColumns,
}: CkxsTableProps) {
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
              aria-label="选择本页全部触客蓄水记录"
              checked={allSelected}
              onChange={(event) => onSelectAll(event.target.checked)}
              type="checkbox"
            />
          </th>
          <th>序号</th>
          <th>工单号</th>
          <th {...frozenProps(3)}>手机号</th>
          <th {...frozenProps(4)}>关键人姓名</th>
          <th {...frozenProps(5)}>地址</th>
          <th {...frozenProps(6)}>单元门牌号</th>
          <th {...frozenProps(7)}>号码归属</th>
          <th>套餐档次</th>
          <th>实际消费</th>
          <th>宽带成员数</th>
          <th>下次预约时间</th>
          <th>预约套餐备注</th>
          <th>现场照片</th>
          <th>问查算比单</th>
          <th>补充信息</th>
          <th>新增客户意向</th>
          <th>工单状态</th>
          <th>审核人员</th>
          <th>退回原因</th>
          <th>提交人</th>
          <th>提交人手机号</th>
          <th>所属部门</th>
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
                aria-label={`选择触客蓄水工单 ${record.workOrderNo}`}
                checked={selectedIds.has(record.id)}
                disabled={mutatingId === record.id}
                onChange={(event) => onSelectOne(record.id, event.target.checked)}
                type="checkbox"
              />
            </td>
            <td>{(pageNum - 1) * pageSize + index + 1}</td>
            <td>{record.workOrderNo}</td>
            <td {...frozenProps(3)}>{record.contactPhone}</td>
            <td {...frozenProps(4)}>{record.contactName}</td>
            <EllipsisCell {...frozenProps(5)} value={record.contactAddress} />
            <EllipsisCell {...frozenProps(6)} value={record.unitDoorNumber} />
            <td {...frozenProps(7)}>{record.numberAttribution}</td>
            <td>{record.packageTier}</td>
            <td>{record.actualConsumption}</td>
            <td>{record.broadbandMemberCount}</td>
            <td>{formatDateTime(record.nextAppointmentTime)}</td>
            <EllipsisCell value={record.appointmentPackageRemark} />
            <td>
              <FileButton
                disabled={!hasFile(record.appImgPath)}
                label="查看照片"
                onClick={() => onOpenFilePreview(record.appImgPath, "image", "查看现场照片")}
              />
            </td>
            <td>
              <FileButton
                disabled={!hasFile(record.inquiryComparisonPath)}
                label="查看文档"
                onClick={() => onOpenFilePreview(record.inquiryComparisonPath, "document", "查看问查算比单")}
              />
            </td>
            <EllipsisCell value={record.supplementaryInfo} />
            <EllipsisCell value={record.newCustomerIntent} />
            <td>
              <StatusTag status={record.workOrderStatus} />
            </td>
            <td>{record.reviewerName || "-"}</td>
            <EllipsisCell value={record.returnReason || "-"} />
            <td>{record.submitterName}</td>
            <td>{record.submitterPhone}</td>
            <td>{record.branchName}</td>
            {showWifiColumns && (
              <>
                <td>{record.villageId}</td>
                <CkxsWifiDataCell
                  onRequestSummary={onRequestWifiSummary}
                  wifiDataId={record.wifiDataId}
                  summary={record.wifiDataId === null ? undefined : wifiSummaryById[record.wifiDataId]}
                />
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
                approvedStatus="已蓄水"
                recordId={record.id}
                workOrderStatus={record.workOrderStatus}
                openActionId={openActionId}
                openApprovalId={openApprovalId}
                disabled={mutatingId === record.id}
                onApprove={(nextStatus) => onApprove(record, nextStatus)}
                onShowRejectHistory={() => onShowRejectHistory(record)}
                rejectHistoryCount={0}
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

function CkxsWifiDataCell({
  onRequestSummary,
  summary,
  wifiDataId,
}: {
  onRequestSummary: (wifiDataId: number) => void;
  summary?: WifiDataSummaryState;
  wifiDataId: number | null;
}) {
  return (
    <td className="data-admin-table__wifi-cell">
      <WifiDataHoverCard
        onRequestSummary={onRequestSummary}
        summary={summary}
        wifiDataId={wifiDataId}
      />
    </td>
  );
}
