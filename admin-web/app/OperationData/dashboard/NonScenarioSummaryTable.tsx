import { useMemo, useState } from "react";
import type { NonScenarioOrderType } from "../../Api/ScOperationStatsApi";
import type { NonScenarioAggregateRow, NonScenarioScope } from "./aggregate";
import { formatCount, formatRate } from "./parts";

type SortKey = "upload" | "success" | "fail" | "audit" | "successRate";

const PAGE_SIZE = 12;

const ORDER_TYPE_LABELS: Record<NonScenarioOrderType, string> = {
  ckxs: "触客蓄水",
  qjgl: "弃降管理",
};

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: "upload", label: "总上传量" },
  { key: "success", label: "成功量" },
  { key: "fail", label: "失败量" },
  { key: "audit", label: "待审批" },
  { key: "successRate", label: "成功率" },
];

/**
 * 非场景化明细表：区县 / 服务中心 × 上传与审核结果
 *
 * showOrderType=true 时额外显示「工单类型」列，便于区分蓄水与弃降。
 */
export function NonScenarioSummaryTable({
  rows,
  showOrderType = false,
}: {
  rows: NonScenarioAggregateRow[];
  showOrderType?: boolean;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("upload");
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState<NonScenarioScope>("all");

  const filtered = useMemo(
    () =>
      showOrderType && typeFilter !== "all"
        ? rows.filter((row) => row.orderType === typeFilter)
        : rows,
    [rows, showOrderType, typeFilter],
  );

  const sorted = useMemo(
    () => [...filtered].sort((left, right) => right[sortKey] - left[sortKey]),
    [filtered, sortKey],
  );

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = sorted.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  if (rows.length === 0) {
    return (
      <div className="operation-table-state">
        所选区间内还没有非场景化上传记录
      </div>
    );
  }

  const columnCount = showOrderType ? COLUMNS.length + 3 : COLUMNS.length + 2;

  return (
    <div className="operation-non-scenario-table-wrap">
      {showOrderType ? (
        <div className="operation-non-scenario-table-filter">
          <span>工单类型</span>
          <select
            onChange={(event) => {
              setTypeFilter(event.target.value as NonScenarioScope);
              setPage(1);
            }}
            value={typeFilter}
          >
            <option value="all">全部（蓄水 + 弃降）</option>
            <option value="ckxs">触客蓄水</option>
            <option value="qjgl">弃降管理</option>
          </select>
        </div>
      ) : null}
      <table className="operation-summary-table operation-non-scenario-table">
        <thead>
          <tr>
            <th>区县</th>
            {showOrderType ? <th className="operation-type-column">工单类型</th> : null}
            <th className="operation-dimension-column">服务中心</th>
            {COLUMNS.map((column) => (
              <th key={column.key}>
                <button
                  className={`operation-sort-button${sortKey === column.key ? " is-active" : ""}`}
                  onClick={() => {
                    setSortKey(column.key);
                    setPage(1);
                  }}
                  type="button"
                >
                  {column.label}
                  {sortKey === column.key ? " ↓" : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={`${row.orderType}-${row.branchName}`}>
              <th scope="row">{row.district}</th>
              {showOrderType ? (
                <td>
                  <span
                    className={`operation-type-tag is-${row.orderType}`}
                  >
                    {ORDER_TYPE_LABELS[row.orderType]}
                  </span>
                </td>
              ) : null}
              <td className="operation-dimension-cell" title={row.branchName}>
                {row.serviceCenter}
              </td>
              <td>{formatCount(row.upload)}</td>
              <td>{formatCount(row.success)}</td>
              <td>{formatCount(row.fail)}</td>
              <td>{formatCount(row.audit)}</td>
              <td>{formatRate(row.successRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {pageCount > 1 ? (
        <div className="operation-non-scenario-pager">
          <span>
            共 {sorted.length} 条，第 {currentPage} / {pageCount} 页
          </span>
          <div>
            <button
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              type="button"
            >
              上一页
            </button>
            <button
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
              type="button"
            >
              下一页
            </button>
          </div>
        </div>
      ) : null}
      <span hidden>{columnCount}</span>
    </div>
  );
}
