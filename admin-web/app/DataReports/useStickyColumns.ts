import { useEffect, useState, type RefObject } from "react";

/**
 * 计算表格「冻结列」的 left 偏移（配合 position: sticky 使用）。
 *
 * WHY (2026-12-02): 工单池列非常多，向右滚动后「这一行是谁」的信息消失，
 *   审核时容易看错单子。把身份列（手机号/客户姓名/身份证号等）冻结在左侧，
 *   需要按真实列宽逐列累加 left 偏移，否则内容长短变化时冻结列会互相错位。
 *
 * @param tableRef   表格元素引用
 * @param startIndex 冻结区间起始列下标（0 开始，含）
 * @param count      冻结列数量
 */
export function useStickyColumnOffsets(
  tableRef: RefObject<HTMLTableElement | null>,
  startIndex: number,
  count: number,
): number[] {
  const [offsets, setOffsets] = useState<number[]>([]);

  useEffect(() => {
    const table = tableRef.current;
    if (!table || count <= 0) {
      setOffsets([]);
      return;
    }

    let frame = 0;

    const measure = () => {
      const headRow = table.tHead?.rows[0];
      if (!headRow || headRow.cells.length <= startIndex) {
        return;
      }
      const next: number[] = [];
      let acc = 0;
      for (let index = startIndex; index < startIndex + count; index += 1) {
        const cell = headRow.cells[index];
        if (!cell) {
          break;
        }
        next.push(Math.round(acc * 100) / 100);
        acc += cell.getBoundingClientRect().width;
      }
      if (next.length !== count) {
        return;
      }
      // 数值几乎不变时保留原数组，避免 ResizeObserver 抖动导致无限重渲染
      setOffsets((prev) =>
        prev.length === next.length &&
        prev.every((value, index) => Math.abs(value - next[index]) < 0.5)
          ? prev
          : next,
      );
    };

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };

    schedule();

    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (observer) {
      observer.observe(table);
      const headRow = table.tHead?.rows[0];
      if (headRow) {
        // 列宽变化（内容变长、显示/隐藏列）时重新测量
        Array.from(headRow.cells).forEach((cell) => observer.observe(cell));
      }
    }
    window.addEventListener("resize", schedule);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [tableRef, startIndex, count]);

  return offsets;
}
