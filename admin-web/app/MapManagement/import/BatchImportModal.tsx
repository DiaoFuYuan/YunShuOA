import { useEffect, useState, useRef } from "react";
import { Modal } from "../../../common/Modal";
import { Icon } from "../../../common/Icon";
import { bd09ToGcj02 } from "./CoordConvert";
import { parseImportFileData, type ImportRow } from "./ImportParser";
import { buildImportBatches, isValidImportRow, parseNumber } from "./ImportPayload";
import { downloadWifiImportTemplate } from "./ImportTemplate";
import { bulkImportWifiData } from "../../Api/Api";

/* ---------- 类型定义 ---------- */

type CoordSystem = "gcj02" | "bd09";

type ImportResult = {
  total: number;
  success: number;
  failed: number;
  errors: Array<{ row_index: number; message: string }>;
} | null;

type BatchImportModalProps = {
  open: boolean;
  onClose: () => void;
  /** 导入完成后回调，传递解析后的行数据（含转换后的坐标） */
  onImportComplete?: (rows: ImportRow[]) => void | Promise<void>;
};

/* ---------- 工具函数 ---------- */

/** 判断文件类型 */
function getFileType(filename: string): "csv" | "excel" | "unknown" {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "csv") return "csv";
  if (ext === "xlsx" || ext === "xls") return "excel";
  return "unknown";
}

/* ---------- 组件 ---------- */

export function BatchImportModal({ open, onClose, onImportComplete }: BatchImportModalProps) {
  const [coordSystem, setCoordSystem] = useState<CoordSystem>("gcj02");
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [convertedCount, setConvertedCount] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState("");
  const [importBatchProgress, setImportBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [result, setResult] = useState<ImportResult>(null);
  const [stage, setStage] = useState<"select" | "parsing" | "preview" | "done">("select");

  const fileInputRef = useRef<HTMLInputElement>(null);

  /** 重置所有状态 */
  function reset() {
    setFile(null);
    setRows([]);
    setConvertedCount(0);
    setImporting(false);
    setImportProgress("");
    setImportBatchProgress(null);
    setMinimized(false);
    setResult(null);
    setStage("select");
  }

  /** 关闭弹窗 */
  function handleClose() {
    if (importing) {
      setMinimized(true);
      return;
    }
    reset();
    onClose();
  }

  /** 导入中阻止误刷新或关闭浏览器标签页。 */
  useEffect(() => {
    if (!importing) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [importing]);

  /** Esc 与遮罩/关闭按钮行为一致：导入中最小化，其他阶段正常关闭。 */
  useEffect(() => {
    if (!open || minimized) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (importing) {
        setMinimized(true);
        return;
      }
      reset();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [importing, minimized, onClose, open]);

  /** 选择文件 → 自动解析 */
  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;

    const fileType = getFileType(f.name);
    if (fileType === "unknown") {
      alert("仅支持 .csv、.xlsx、.xls 格式的文件");
      return;
    }

    setFile(f);
    setResult(null);
    setStage("parsing");

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = ev.target!.result as ArrayBuffer;
        const parsed = parseImportFileData(data, fileType);

        if (parsed.length === 0) {
          alert("文件中没有有效数据行");
          setFile(null);
          setStage("select");
          return;
        }

        // 坐标转换
        let converted = 0;
        if (coordSystem === "bd09") {
          for (const row of parsed) {
            const lat = parseNumber(row["latitude"] ?? null);
            const lng = parseNumber(row["longitude"] ?? null);
            if (lat !== null && lng !== null) {
              const gcj = bd09ToGcj02(lat, lng);
              row["latitude"] = gcj.lat;
              row["longitude"] = gcj.lng;
              converted++;
            }
          }
        }

        setRows(parsed);
        setConvertedCount(converted);
        setStage("preview");
      } catch (err) {
        alert(`文件解析失败: ${err instanceof Error ? err.message : "未知错误"}`);
        setFile(null);
        setStage("select");
      }
    };
    reader.onerror = () => {
      alert("文件读取失败，请重试");
      setFile(null);
      setStage("select");
    };
    reader.readAsArrayBuffer(f);

    // 重置 input 值，允许重复选同一个文件
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  /** 坐标系切换时重新转换 */
  function handleCoordChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const newSystem = e.target.value as CoordSystem;
    setCoordSystem(newSystem);

    // 如果已有解析数据，重新转换
    if (rows.length > 0) {
      const updated = rows.map((row) => ({ ...row }));
      let converted = 0;

      if (newSystem === "bd09") {
        for (const row of updated) {
          const lat = parseNumber(row["latitude"] ?? null);
          const lng = parseNumber(row["longitude"] ?? null);
          if (lat !== null && lng !== null) {
            const gcj = bd09ToGcj02(lat, lng);
            row["latitude"] = gcj.lat;
            row["longitude"] = gcj.lng;
            converted++;
          }
        }
      }
      // 注意: 从 BD09 切回 GCJ-02 时无法还原（转换是单向的），需重新选文件

      setRows(updated);
      setConvertedCount(converted);
    }
  }

  /** 提交导入 */
  async function handleImport() {
    if (rows.length === 0) return;

    setImporting(true);
    setImportProgress("");
    setImportBatchProgress(null);
    setResult(null);

    try {
      // 前端预校验：过滤缺少必填字段的行
      const validRows = rows.filter(isValidImportRow);
      const skipped = rows.length - validRows.length;
      if (validRows.length === 0) {
        setResult({
          total: rows.length,
          success: 0,
          failed: rows.length,
          errors: [{ row_index: 0, message: "所有行都缺少必填字段（日期、城市、区县、WiFi Mac），请检查文件表头是否正确" }],
        });
        setStage("done");
        setImporting(false);
        return;
      }

      const batches = buildImportBatches(validRows);
      const importedRows: ImportRow[] = [];
      const aggregate = {
        total: rows.length,
        success: 0,
        failed: skipped,
        errors: [] as Array<{ row_index: number; message: string }>,
      };

      for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
        const batch = batches[batchIndex];
        setImportBatchProgress({ current: batchIndex + 1, total: batches.length });
        setImportProgress(`正在导入第 ${batchIndex + 1}/${batches.length} 批`);

        const result = await bulkImportWifiData(batch.rows);

        if (result.ok) {
          aggregate.success += result.success;
          aggregate.failed += result.failed;
          aggregate.errors.push(
            ...result.errors.map((error) => ({
              row_index: batch.offset + error.row_index,
              message: error.message,
            }))
          );
          if (result.success > 0) {
            const failedRowIndexes = new Set(
              result.errors.map((error) => error.row_index)
            );
            const successfulRows = validRows
              .slice(batch.offset, batch.offset + batch.rows.length)
              .filter((_, rowIndex) => !failedRowIndexes.has(rowIndex));

            // 后端应为每条失败记录返回 0 基 row_index。数量不一致时不把
            // 无法确认的 Excel 临时行写入本地缓存，后续数据库刷新仍会读取真实数据。
            if (successfulRows.length === result.success) {
              importedRows.push(...successfulRows);
            }
          }
          continue;
        }

        aggregate.failed += batch.rows.length;
        aggregate.errors.push({
          row_index: batch.offset,
          message: `第 ${batchIndex + 1} 批导入失败: ${result.errors[0]?.message ?? "未知错误"}`,
        });
      }

      setResult(aggregate);
      if (aggregate.success > 0) {
        setImportProgress("正在刷新点位信息…");
        await onImportComplete?.(importedRows);
      }
      setStage("done");
    } catch (err) {
      setResult({
        total: rows.length,
        success: 0,
        failed: rows.length,
        errors: [{ row_index: 0, message: `导入失败: ${err instanceof Error ? err.message : "未知错误"}` }],
      });
      setStage("done");
    } finally {
      setImporting(false);
      setImportProgress("");
    }
  }

  /* ---------- 渲染 ---------- */

  const minimizedProgress = importBatchProgress
    ? Math.min(100, Math.round((importBatchProgress.current / importBatchProgress.total) * 100))
    : importing
      ? 8
      : 100;
  const minimizedSummary = importing
    ? importProgress || "正在准备批量导入…"
    : result
      ? `成功 ${result.success} 条${result.failed > 0 ? `，失败 ${result.failed} 条` : ""}`
      : "导入任务已结束";

  return (
    <>
      <Modal
        open={open && !minimized}
        title="批量导入数据"
        subtitle="选择坐标来源，上传表格文件，并在预览校验后批量写入地图数据"
        onClose={handleClose}
        className="batch-import-modal"
        titleIcon={
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        }
      >
        <div className="batch-import">

        {/* ======== 坐标系选择 ======== */}
        <div className="batch-import__row">
          <span className="batch-import__label">选择数据来源:</span>
          <select
            className="batch-import__select"
            value={coordSystem}
            onChange={handleCoordChange}
          >
            <option value="gcj02">高德地图(GCJ-02)</option>
            <option value="bd09">百度地图(BD09)</option>
          </select>
          {stage !== "done" && (
            <button
              className="batch-import__template-btn"
              type="button"
              onClick={downloadWifiImportTemplate}
            >
              <Icon name="template" size={15} />
              下载模板
            </button>
          )}
          {coordSystem === "bd09" && (
            <span className="batch-import__hint">
              百度坐标(BD09)将自动转换为高德地图坐标系(GCJ-02)
            </span>
          )}
          </div>

        {/* ======== 文件上传 ======== */}
        {stage !== "done" && (
          <div
            className={`batch-import__upload ${file ? "has-file" : ""}`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) {
                const dt = new DataTransfer();
                dt.items.add(f);
                if (fileInputRef.current) {
                  fileInputRef.current.files = dt.files;
                  handleFileChange({ target: { files: dt.files } } as any);
                }
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              style={{ display: "none" }}
              onChange={handleFileChange}
            />
            <div className="batch-import__upload-inner">
              {stage === "parsing" ? (
                <>
                  <span className="batch-import__spinner" />
                  <span className="batch-import__upload-text">正在解析文件…</span>
                  <span className="batch-import__upload-sub">{file?.name}</span>
                </>
              ) : file ? (
                <>
                  <Icon name="upload" className="batch-import__upload-icon batch-import__upload-icon--file" size={44} />
                  <span className="batch-import__upload-text">
                    <strong>{file.name}</strong>
                  </span>
                  <span className="batch-import__upload-sub">
                    已解析 {rows.length} 行
                    {convertedCount > 0 && `，坐标转换 ${convertedCount} 行`}
                  </span>
                  <span className="batch-import__upload-retry">点击重新选择文件</span>
                </>
              ) : (
                <>
                  <Icon name="upload" className="batch-import__upload-icon batch-import__upload-icon--empty" size={44} />
                  <span className="batch-import__upload-text">点击或拖拽到此处上传数据</span>
                  <span className="batch-import__upload-sub">支持 .csv、.xlsx、.xls 格式</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* ======== 导入结果 ======== */}
        {stage === "done" && result && (
          <div className="batch-import__result">
            <div className={`batch-import__result-icon ${result.failed === 0 ? "is-success" : "is-warn"}`}>
              {result.failed === 0 ? "✓" : "!"}
            </div>
            <div className="batch-import__result-stats">
              <span>总计 <strong>{result.total}</strong> 条</span>
              <span className="is-success">成功 <strong>{result.success}</strong> 条</span>
              {result.failed > 0 && (
                <span className="is-error">失败 <strong>{result.failed}</strong> 条</span>
              )}
            </div>
            {result.errors.length > 0 && (
              <details className="batch-import__result-errors">
                <summary>查看 {result.errors.length} 条错误详情</summary>
                <ul>
                  {result.errors.slice(0, 20).map((err, i) => (
                    <li key={i}>
                      <span className="batch-import__err-row">第 {err.row_index + 1} 行</span>
                      <span className="batch-import__err-msg">{err.message}</span>
                    </li>
                  ))}
                  {result.errors.length > 20 && (
                    <li>… 还有 {result.errors.length - 20} 条错误</li>
                  )}
                </ul>
              </details>
            )}
          </div>
        )}

        {/* ======== 说明信息 ======== */}
        {stage !== "done" && (
          <div className="batch-import__notes">
            <p><strong>坐标转换：</strong>选择「百度地图(BD09)」后，经纬度将自动转换为高德地图使用的 GCJ-02 坐标系。</p>
            <p><strong>数据更新：</strong>如需更新数据，请先导出当前地图数据，在导出的 Excel 中修改后重新导入。</p>
            <p><strong>支持格式：</strong>支持 .csv、.xlsx、.xls 格式，大文件会按每批 10000 行自动提交。</p>
            <p><strong>表头要求：</strong>文件第一行必须是模板中的英文字段名，或中文表头（如：日期、城市、WiFi Mac 等）。</p>
          </div>
        )}

        {/* ======== 操作按钮 ======== */}
        <div className="batch-import__actions">
          {stage === "preview" && (
            <>
              <button className="batch-import__btn batch-import__btn--cancel" type="button" onClick={handleClose}>
                {importing ? "最小化" : "取消"}
              </button>
              <button
                className="batch-import__btn batch-import__btn--confirm"
                type="button"
                disabled={rows.length === 0 || importing}
                onClick={handleImport}
              >
                {importing ? (importProgress || "导入中…") : `确认导入 (${rows.length} 条)`}
              </button>
            </>
          )}
          {stage === "done" && (
            <>
              <button className="batch-import__btn batch-import__btn--cancel" type="button" onClick={handleClose}>
                关闭
              </button>
              <button className="batch-import__btn batch-import__btn--confirm" type="button" onClick={reset}>
                继续导入
              </button>
            </>
          )}
        </div>
        </div>
      </Modal>

      {open && minimized && (
        <aside
          className={`batch-import-mini ${importing ? "is-running" : result?.failed ? "is-warning" : "is-success"}`}
          aria-live="polite"
          aria-label="批量导入任务状态"
        >
          {!importing && (
            <button
              className="batch-import-mini__close"
              type="button"
              aria-label="关闭导入提示"
              onClick={handleClose}
            >
              ×
            </button>
          )}
          <span className="batch-import-mini__status" aria-hidden="true">
            {importing ? <span className="batch-import-mini__spinner" /> : result?.failed ? "!" : "✓"}
          </span>
          <div className="batch-import-mini__content">
            <strong>{importing ? "批量导入进行中" : "批量导入已完成"}</strong>
            <span className="batch-import-mini__file" title={file?.name}>{file?.name || "地图数据"}</span>
            <span className="batch-import-mini__summary">{minimizedSummary}</span>
            {importing && (
              <span className="batch-import-mini__progress" aria-hidden="true">
                <span style={{ width: `${minimizedProgress}%` }} />
              </span>
            )}
          </div>
          <button
            className="batch-import-mini__restore"
            type="button"
            onClick={() => setMinimized(false)}
          >
            {importing ? "展开查看" : "查看结果"}
          </button>
        </aside>
      )}
    </>
  );
}
