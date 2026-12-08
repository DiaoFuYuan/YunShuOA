export type PaginationItem = number | "start-ellipsis" | "end-ellipsis";

export function buildPaginationItems(pageCount: number, currentPage: number): PaginationItem[] {
  const total = Math.max(1, Math.floor(pageCount));
  const current = Math.min(total, Math.max(1, Math.floor(currentPage)));

  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }

  if (current <= 4) {
    return [1, 2, 3, 4, 5, "end-ellipsis", total];
  }

  if (current >= total - 3) {
    return [1, "start-ellipsis", total - 4, total - 3, total - 2, total - 1, total];
  }

  return [1, "start-ellipsis", current - 1, current, current + 1, "end-ellipsis", total];
}

type DataAdminPaginationProps = {
  currentPage: number;
  disabled?: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageCount: number;
  pageSize: number;
  pageSizeOptions?: number[];
  total: number;
};

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 15, 20, 50];

export function DataAdminPagination({
  currentPage,
  disabled = false,
  onPageChange,
  onPageSizeChange,
  pageCount,
  pageSize,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  total,
}: DataAdminPaginationProps) {
  const safePageCount = Math.max(1, pageCount);
  const safeCurrentPage = Math.min(safePageCount, Math.max(1, currentPage));
  const pageItems = buildPaginationItems(safePageCount, safeCurrentPage);

  return (
    <div className="data-admin-pagination">
      <span>共 {total} 条</span>
      <button
        aria-label="上一页"
        className="form-data-button form-data-button--page"
        disabled={safeCurrentPage <= 1 || disabled}
        onClick={() => onPageChange(safeCurrentPage - 1)}
        type="button"
      >
        ‹
      </button>

      <div aria-label="分页页码" className="data-admin-pagination__pages">
        {pageItems.map((item) => typeof item === "number" ? (
          <button
            aria-current={item === safeCurrentPage ? "page" : undefined}
            aria-label={`第 ${item} 页`}
            className={`data-admin-pagination__page${item === safeCurrentPage ? " is-active" : ""}`}
            disabled={disabled}
            key={item}
            onClick={() => onPageChange(item)}
            type="button"
          >
            {item}
          </button>
        ) : (
          <span aria-hidden="true" className="data-admin-pagination__ellipsis" key={item}>…</span>
        ))}
      </div>

      <button
        aria-label="下一页"
        className="form-data-button form-data-button--page"
        disabled={safeCurrentPage >= safePageCount || disabled}
        onClick={() => onPageChange(safeCurrentPage + 1)}
        type="button"
      >
        ›
      </button>

      <select
        aria-label="每页条数"
        className="form-data-control form-data-control--compact"
        disabled={disabled}
        value={pageSize}
        onChange={(event) => onPageSizeChange(Number(event.target.value))}
      >
        {pageSizeOptions.map((size) => <option key={size} value={size}>{size}条/页</option>)}
      </select>
    </div>
  );
}
