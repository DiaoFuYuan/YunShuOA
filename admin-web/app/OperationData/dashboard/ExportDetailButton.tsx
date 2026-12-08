import { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import type { NonScenarioOrderType } from "../../Api/ScOperationStatsApi";
import { exportNonScenarioRangeRows } from "./exportNonScenario";

type ExportState = { tone: "success" | "error"; text: string } | null;

/**
 * 明细卡片右上角的下载按钮 + 日期区间弹窗
 *
 * 点击后先选择要导出的日期区间（默认取看板当前筛选的区间），
 * 确认后按该区间重新请求聚合数据再导出，因此导出内容可以与看板展示的不同。
 */
export function ExportDetailButton({
  beginTime,
  endTime,
  district,
  orderType,
  unitLabel,
  label = "下载明细",
}: {
  /** 看板当前筛选的开始日期（YYYY-MM-DD），作为弹窗默认值 */
  beginTime?: string;
  /** 看板当前筛选的结束日期（YYYY-MM-DD），作为弹窗默认值 */
  endTime?: string;
  /** 看板当前筛选的区县短名（如「射洪」） */
  district?: string;
  /** 当前展示单元对应的工单类型：all=总体，ckxs=蓄水，qjgl=弃降 */
  orderType: NonScenarioOrderType | "all";
  /** 单元中文名（总体 / 蓄水 / 弃降），用于文件名与弹窗标题 */
  unitLabel: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState({ begin: beginTime ?? "", end: endTime ?? "" });
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ExportState>(null);
  const beginRef = useRef<HTMLInputElement>(null);

  // 结果提示 5 秒后自动消失
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 5000);
    return () => window.clearTimeout(timer);
  }, [result]);

  // 每次打开弹窗都用看板当前筛选重置默认区间
  const openDialog = () => {
    setRange({ begin: beginTime ?? "", end: endTime ?? "" });
    setError("");
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    beginRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const handleExport = async () => {
    if (exporting) return;
    if (range.begin && range.end && range.begin > range.end) {
      setError("开始日期不能晚于结束日期");
      return;
    }
    setExporting(true);
    setError("");
    setResult(null);
    try {
      const count = await exportNonScenarioRangeRows({
        beginTime: range.begin || undefined,
        endTime: range.end || undefined,
        district: district || undefined,
        orderType,
        unitLabel,
      });
      setOpen(false);
      setResult({ tone: "success", text: `已导出 ${count} 条` });
    } catch (exportError: unknown) {
      const message =
        exportError instanceof Error ? exportError.message : "导出失败";
      setError(message);
      setResult({ tone: "error", text: message });
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <span className="operation-export">
        <button
          className="operation-tool-button"
          onClick={openDialog}
          title="选择日期区间后下载上传明细"
          type="button"
        >
          <Download aria-hidden="true" size={15} />
          {label}
        </button>
        {result ? (
          <em className={`operation-export-result is-${result.tone}`} role="status">
            {result.text}
          </em>
        ) : null}
      </span>

      {open ? (
        <div
          className="operation-export-dialog-overlay"
          onClick={(event) => {
            if (event.target === event.currentTarget && !exporting) setOpen(false);
          }}
          role="presentation"
        >
          <section
            aria-labelledby="operation-export-dialog-title"
            aria-modal="true"
            className="operation-export-dialog"
            role="dialog"
          >
            <header className="operation-export-dialog__header">
              <h3 id="operation-export-dialog-title">下载{unitLabel}上传明细</h3>
              <button
                aria-label="关闭下载弹窗"
                className="operation-export-dialog__close"
                disabled={exporting}
                onClick={() => setOpen(false)}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </button>
            </header>

            <div className="operation-export-dialog__range">
              <input
                aria-label="开始日期"
                max={range.end || undefined}
                onChange={(event) => {
                  setRange((current) => ({ ...current, begin: event.target.value }));
                  setError("");
                }}
                ref={beginRef}
                type="date"
                value={range.begin}
              />
              <span aria-hidden="true" className="operation-filter-sep">~</span>
              <input
                aria-label="结束日期"
                min={range.begin || undefined}
                onChange={(event) => {
                  setRange((current) => ({ ...current, end: event.target.value }));
                  setError("");
                }}
                type="date"
                value={range.end}
              />
            </div>

            {error ? (
              <p className="operation-export-dialog__error" role="alert">
                {error}
              </p>
            ) : null}

            <footer className="operation-export-dialog__footer">
              <button
                className="operation-tool-button is-primary"
                disabled={exporting}
                onClick={() => void handleExport()}
                type="button"
              >
                {exporting ? "导出中…" : "确定"}
              </button>
            </footer>
          </section>
        </div>
      ) : null}
    </>
  );
}
