import type { XcbjRecord } from "../../Api/XcbjApi";
import { formatDateTime } from "../shared";
import { WifiDataHoverCard } from "../WifiDataHoverCard";

type OnsiteTableProps = {
  busyIds: Set<number>;
  pageNum: number;
  pageSize: number;
  records: XcbjRecord[];
  selectedIds: Set<number>;
  onDelete: (record: XcbjRecord) => void;
  onEdit: (record: XcbjRecord) => void;
  onSelectAll: (checked: boolean) => void;
  onSelectOne: (recordId: number, checked: boolean) => void;
};

export function OnsiteTable({
  busyIds,
  pageNum,
  pageSize,
  records,
  selectedIds,
  onDelete,
  onEdit,
  onSelectAll,
  onSelectOne,
}: OnsiteTableProps) {
  const allSelected = records.length > 0 && records.every((record) => selectedIds.has(record.id));

  return (
    <table className="data-admin-table onsite-admin-table">
      <thead>
        <tr>
          <th className="onsite-admin-table__check">
            <input
              aria-label="选择本页全部现场办结记录"
              checked={allSelected}
              onChange={(event) => onSelectAll(event.target.checked)}
              type="checkbox"
            />
          </th>
          <th>序号</th>
          <th>客户姓名</th>
          <th>电话号码</th>
          <th>点位地址</th>
          <th>关联 WiFi 数据 ID</th>
          <th>行政区</th>
          <th>服务中心</th>
          <th>WiFi 运营商</th>
          <th>自然村ID</th>
          <th>创建时间</th>
          <th>更新时间</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        {records.map((record, index) => (
          <tr key={record.id}>
            <td className="onsite-admin-table__check">
              <input
                aria-label={`选择客户 ${record.customerName}`}
                checked={selectedIds.has(record.id)}
                disabled={busyIds.has(record.id)}
                onChange={(event) => onSelectOne(record.id, event.target.checked)}
                type="checkbox"
              />
            </td>
            <td>{(pageNum - 1) * pageSize + index + 1}</td>
            <td>{record.customerName}</td>
            <td>{record.phoneNumber}</td>
            <td>{record.siteAddress}</td>
            <td className="data-admin-table__wifi-cell">
              <WifiDataHoverCard wifiDataId={record.wifiDataId} />
            </td>
            <td className="onsite-wifi-cell">{record.wifiDistrict}</td>
            <td className="onsite-wifi-cell">{record.wifiServiceCenter}</td>
            <td className="onsite-wifi-cell">{record.wifiOperator}</td>
            <td className="onsite-wifi-cell">{record.wifiVillageId}</td>
            <td>{formatDateTime(record.createTime)}</td>
            <td>{formatDateTime(record.updateTime)}</td>
            <td>
              <div className="onsite-admin-table__actions">
                <button
                  disabled={busyIds.has(record.id)}
                  onClick={() => onEdit(record)}
                  type="button"
                >
                  编辑
                </button>
                <button
                  className="is-danger"
                  disabled={busyIds.has(record.id)}
                  onClick={() => onDelete(record)}
                  type="button"
                >
                  删除
                </button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
