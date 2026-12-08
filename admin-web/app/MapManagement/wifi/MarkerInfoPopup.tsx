import { useLayoutEffect, useRef, useState } from "react";
import type { WifiMarkerRow } from "./WifiMarkers";
import {
  toWifiMarkerDisplayValue,
  WIFI_MARKER_INFO_FIELDS,
} from "./WifiMarkerInfoFields";
import { normalizeDrawingTaskStatus } from "../dispatch/TaskStatus";

type MarkerInfoPopupProps = {
  row: WifiMarkerRow | null;
  loading: boolean;
  pixelX: number;
  pixelY: number;
  onClose: () => void;
};

const TRUNCATE_LEN = 14;

function isLong(val: string): boolean {
  return val.length > TRUNCATE_LEN;
}

function truncate(val: string): string {
  if (val.length <= TRUNCATE_LEN) return val;
  return val.slice(0, TRUNCATE_LEN) + "…";
}

function getStatusClass(taskStatus: string): string {
  const status = normalizeDrawingTaskStatus(taskStatus);
  if (status === "已完结") return "done";
  if (status === "已蓄水") return "reserved";
  if (status === "任务进行中") return "progress";
  if (status === "危险状态") return "danger";
  return "pending";
}

export function MarkerInfoPopup({ row, loading, pixelX, pixelY, onClose }: MarkerInfoPopupProps) {
  const [detailLabel, setDetailLabel] = useState<string | null>(null);
  const [detailValue, setDetailValue] = useState<string>("");
  const [placeBelow, setPlaceBelow] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // 如果弹窗顶部超出容器可视区域，则翻转到标记下方显示
    if (rect.top < 0) {
      setPlaceBelow(true);
    }
  }, [pixelX, pixelY, row, loading, detailLabel]);

  function handleFieldClick(label: string, raw: string | number | undefined) {
    const val = toWifiMarkerDisplayValue(raw);
    if (val === "—" || !isLong(val)) return;
    if (detailLabel === label) {
      setDetailLabel(null);
      return;
    }
    setDetailLabel(label);
    setDetailValue(val);
  }

  return (
    <div
      className={`marker-info-wrapper${placeBelow ? " is-below" : ""}`}
      style={{ left: pixelX, top: pixelY }}
      ref={wrapperRef}
    >
      <div className="marker-info-popup">
        <div className="marker-info-popup__header">
          <div className="marker-info-popup__header-left">
            <span className="marker-info-popup__title">
              {row ? `${row.wifi_operator || "WiFi"} 详情` : "点位详情"}
            </span>
            {row?.task_status && (
              <span className={`marker-info-popup__status marker-info-popup__status--${getStatusClass(row.task_status)}`}>
                {normalizeDrawingTaskStatus(row.task_status)}
              </span>
            )}
          </div>
          <button className="marker-info-popup__close" onClick={onClose} type="button" aria-label="关闭">
            ×
          </button>
        </div>

        {loading && (
          <div className="marker-info-popup__loading">加载中…</div>
        )}

        {!loading && row && (
          <table className="marker-info-popup__table">
            <tbody>
              {WIFI_MARKER_INFO_FIELDS.map((field) => {
                const raw = field.get(row);
                const val = toWifiMarkerDisplayValue(raw);
                const long = isLong(val);
                return (
                  <tr
                    key={field.label}
                    className={long ? "is-clickable" : ""}
                    onClick={() => handleFieldClick(field.label, raw)}
                  >
                    <td className="marker-info-popup__label">{field.label}</td>
                    <td className="marker-info-popup__value">
                      <span className="marker-info-popup__text">
                        {long ? truncate(val) : val}
                      </span>
                      {long && (
                        <span className="marker-info-popup__hint">
                          {detailLabel === field.label ? " ▲" : " ›"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {detailLabel && (
        <div className="marker-info-detail">
          <div className="marker-info-detail__header">
            <span className="marker-info-detail__title">{detailLabel}</span>
            <button
              className="marker-info-detail__close"
              onClick={() => setDetailLabel(null)}
              type="button"
            >
              ×
            </button>
          </div>
          <div className="marker-info-detail__body">{detailValue}</div>
        </div>
      )}
    </div>
  );
}
