import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  fetchWifiDataSummary,
  parseWifiDataId,
  type WifiDataSummaryState,
} from "./wifiSummary";

type WifiDataHoverCardProps = {
  wifiDataId: number | null;
  summary?: WifiDataSummaryState;
  onRequestSummary?: (wifiDataId: number) => void;
};

type WifiBubblePosition = {
  arrowTop: number;
  left: number;
  side: "left" | "right";
  top: number;
  width: number;
};

const summaryRequests = new Map<number, Promise<WifiDataSummaryState>>();

/** 表格中的点位 ID 悬浮详情：按需加载，并把气泡渲染到页面根节点以避免被表格裁切。 */
export function WifiDataHoverCard({ wifiDataId, summary, onRequestSummary }: WifiDataHoverCardProps) {
  const parsedId = parseWifiDataId(wifiDataId);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [bubblePosition, setBubblePosition] = useState<WifiBubblePosition | null>(null);
  const [localSummary, setLocalSummary] = useState<WifiDataSummaryState | undefined>();
  const activeSummary = onRequestSummary ? summary : localSummary;

  const updateBubblePosition = () => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;

    const gap = 9;
    const leftSpace = rect.left - gap - 12;
    const rightSpace = window.innerWidth - rect.right - gap - 12;
    const side = rightSpace >= leftSpace ? "right" : "left";
    const width = Math.min(304, Math.max(220, Math.max(leftSpace, rightSpace)));
    const maxHeight = activeSummary?.status === "ready" ? 320 : 52;
    const targetCenterY = rect.top + rect.height / 2;
    const top = Math.max(12, Math.min(targetCenterY - maxHeight / 2, window.innerHeight - maxHeight - 12));
    const arrowTop = Math.max(16, Math.min(targetCenterY - top, maxHeight - 16));

    setBubblePosition({
      arrowTop,
      left: side === "right" ? rect.right + gap : rect.left - gap,
      side,
      top,
      width,
    });
  };

  const requestLocalSummary = (id: number) => {
    if (localSummary?.status === "ready" || localSummary?.status === "loading") return;
    setLocalSummary({ status: "loading" });

    let request = summaryRequests.get(id);
    if (!request) {
      request = fetchWifiDataSummary(id)
        .then((data) => ({ status: "ready", data }) as WifiDataSummaryState)
        .catch((error) => ({
          status: "error",
          message: error instanceof Error ? error.message : "WiFi 数据加载失败",
        }) as WifiDataSummaryState);
      summaryRequests.set(id, request);
    }
    void request.then(setLocalSummary);
  };

  const showBubble = () => {
    if (parsedId === null) return;
    if (onRequestSummary) onRequestSummary(parsedId);
    else requestLocalSummary(parsedId);
    setIsOpen(true);
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateBubblePosition();
    window.addEventListener("resize", updateBubblePosition);
    return () => window.removeEventListener("resize", updateBubblePosition);
  }, [isOpen, activeSummary]);

  useEffect(() => {
    if (!isPinned) return;

    const dismissOnOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || bubbleRef.current?.contains(target)) return;
      setIsPinned(false);
      setIsOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsPinned(false);
      setIsOpen(false);
    };

    document.addEventListener("pointerdown", dismissOnOutsidePointerDown);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOnOutsidePointerDown);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [isPinned]);

  if (parsedId === null) return <>-</>;

  return (
    <>
      <span
        className="data-admin-wifi-id"
        onBlur={() => {
          if (!isPinned) setIsOpen(false);
        }}
        onClick={() => {
          showBubble();
          setIsPinned((current) => !current);
        }}
        onFocus={showBubble}
        onMouseEnter={showBubble}
        onMouseLeave={() => {
          if (!isPinned) setIsOpen(false);
        }}
        ref={anchorRef}
        tabIndex={0}
      >
        {parsedId}
      </span>
      {isOpen && bubblePosition && typeof document !== "undefined" && createPortal(
        <WifiDataBubble bubbleRef={bubbleRef} pinned={isPinned} position={bubblePosition} summary={activeSummary} />,
        document.body,
      )}
    </>
  );
}

function WifiDataBubble({
  bubbleRef,
  pinned,
  position,
  summary,
}: {
  bubbleRef: RefObject<HTMLDivElement>;
  pinned: boolean;
  position: WifiBubblePosition;
  summary?: WifiDataSummaryState;
}) {
  const className = `data-admin-wifi-bubble${position.side === "left" ? " is-left" : ""}${pinned ? " is-pinned" : ""}`;
  const style: CSSProperties & Record<"--wifi-bubble-arrow-top", string> = {
    "--wifi-bubble-arrow-top": `${position.arrowTop}px`,
    left: position.left,
    top: position.top,
    width: position.width,
  };

  if (!summary || summary.status === "loading") {
    return <div className={className} ref={bubbleRef} role={pinned ? "dialog" : "tooltip"} style={style}><span className="data-admin-wifi-bubble__loading">正在加载 WiFi 数据...</span></div>;
  }

  if (summary.status === "error") {
    return <div className={className} ref={bubbleRef} role={pinned ? "dialog" : "tooltip"} style={style}><span className="data-admin-wifi-bubble__error">{summary.message}</span></div>;
  }

  const { data } = summary;
  return (
    <div className={className} ref={bubbleRef} role={pinned ? "dialog" : "tooltip"} style={style}>
      <div className="data-admin-wifi-bubble__header">
        <span>WiFi 点位 #{data.id}</span>
        {data.taskStatus !== "-" && <strong>{data.taskStatus}</strong>}
      </div>
      <div className="data-admin-wifi-bubble__body">
        <WifiInfoRow label="日期" value={data.date} />
        <WifiInfoRow label="经纬度" value={formatCoordinate(data.longitude, data.latitude)} />
        <WifiInfoRow label="运营商" value={data.wifiOperator} />
        <WifiInfoRow label="服务中心" value={data.serviceCenter} />
        <WifiInfoRow label="WiFi Mac" value={data.wifiMac} />
        <WifiInfoRow label="归属楼宇ID" value={data.buildingId} />
        <WifiInfoRow label="归属物业点ID" value={data.propertyId} />
        <WifiInfoRow label="归属自然村ID" value={data.villageId} />
        <WifiInfoRow label="自然村CH端质差" value={data.gridId} />
        <WifiInfoRow label="WiFi覆盖分析" value={data.microGridId} />
        <WifiInfoRow label="连接手机数" value={data.connectedDevices} />
        <WifiInfoRow label="用户集中时段" value={data.concentrationPeriod} />
        <WifiInfoRow label="最强信号强度" value={data.strongestSignal} />
        <WifiInfoRow label="我宽异号数" value={data.myBroadbandOtherNumber} />
        <WifiInfoRow label="异宽我号数" value={data.otherBroadbandMyNumber} />
        <WifiInfoRow label="我宽我号数" value={data.myBroadbandMyNumber} />
        <WifiInfoRow label="异宽异号数" value={data.otherBroadbandOtherNumber} />
      </div>
    </div>
  );
}

function WifiInfoRow({ label, value }: { label: string; value: string }) {
  return <span className="data-admin-wifi-bubble__row"><em>{label}</em><strong>{value}</strong></span>;
}

function formatCoordinate(longitude: number | null, latitude: number | null): string {
  if (longitude === null || latitude === null) return "-";
  return `${longitude}, ${latitude}`;
}
