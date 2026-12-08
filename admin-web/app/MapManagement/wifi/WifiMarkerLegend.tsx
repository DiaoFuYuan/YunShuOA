import { useEffect, useRef, useState } from "react";
import { Droplets, X } from "lucide-react";
import "./WifiMarkerLegend.css";

export const WIFI_MARKER_LEGEND_ITEMS = [
  {
    label: "正常",
    color: "#10C81D",
  },
  {
    label: "单差",
    color: "#F59E0B",
  },
  {
    label: "双差",
    color: "#EF4444",
  },
  {
    label: "已蓄水",
    color: "#3B82F6",
  },
] as const;

function LegendMarkerDrop({ color }: { color: string }) {
  return (
    <svg
      className="wifi-marker-legend__icon"
      viewBox="0 0 1024 1024"
      aria-hidden="true"
    >
      <path
        fill={color}
        fillRule="evenodd"
        d="M512 64c-182.3 0-330.1 147.8-330.1 330.1S512 960 512 960s330.1-383.6 330.1-565.9S694.3 64 512 64z M762 398a250 250 0 1 0-500 0 250 250 0 1 0 500 0z"
      />
    </svg>
  );
}

export function WifiMarkerLegend() {
  const [open, setOpen] = useState(false);
  const legendRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const closeWhenClickingOutside = (event: MouseEvent) => {
      if (!legendRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", closeWhenClickingOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeWhenClickingOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="wifi-marker-legend" ref={legendRef}>
      <button
        type="button"
        className="wifi-marker-legend__button"
        aria-label="水滴颜色图例"
        aria-expanded={open}
        aria-controls="wifi-marker-legend-panel"
        onClick={() => setOpen((current) => !current)}
      >
        <Droplets size={18} aria-hidden="true" />
      </button>

      {open && (
        <aside
          id="wifi-marker-legend-panel"
          className="wifi-marker-legend__panel"
          aria-label="水滴颜色说明"
        >
          <span className="wifi-marker-legend__arrow" aria-hidden="true" />
          <div className="wifi-marker-legend__title">
            <strong>水滴颜色说明</strong>
            <button
              type="button"
              className="wifi-marker-legend__close"
              aria-label="关闭水滴颜色图例"
              onClick={() => setOpen(false)}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          <div className="wifi-marker-legend__list">
            {WIFI_MARKER_LEGEND_ITEMS.map((item) => (
              <div className="wifi-marker-legend__item" key={item.label}>
                <LegendMarkerDrop color={item.color} />
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}
