import { useRef, useState } from "react";
import type { MobileMapPoint } from "./MobileMapApi";
import { openPointInMiniProgram } from "./MobileMapWechat";
import { buildPointNavigationUrl } from "./MobileMapNavigation";
import { resolveWorkorderPlaceName } from "./MobileMapPointTitle";
import type { RouteMode } from "./MobileMapRoute";

export function MobileMapNavigationButton({ point, owner, mode }: { point: MobileMapPoint; owner: string; mode: RouteMode }) {
  const busy = useRef(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const available = Boolean(owner) && Number.isFinite(point.longitude) && Number.isFinite(point.latitude);
  const open = async () => {
    if (busy.current || !available) return;
    busy.current = true; setOpening(true); setError("");
    try {
      const placeName = await resolveWorkorderPlaceName(point, 5000);
      await openPointInMiniProgram(buildPointNavigationUrl(owner, { ...point, placeName: placeName || "目标位置" }, mode));
    }
    catch (error) { setError(error instanceof Error ? error.message : "无法打开地图导航，请重试"); }
    finally { busy.current = false; setOpening(false); }
  };
  return <footer className="mobile-task-map__checkin-footer">
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={opening || !available} onClick={() => void open()}>
      {opening ? "正在打开…" : "我要去这里"}
    </button>
  </footer>;
}
