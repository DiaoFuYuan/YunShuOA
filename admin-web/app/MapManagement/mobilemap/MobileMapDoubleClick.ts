type ZoomStatusMap = { setStatus(status: { doubleClickZoom: boolean }): void };

/** 在高德处理鼠标/触屏手势之前，按本次触点决定是否允许双击缩放。 */
export function attachMobileMapDoubleClickGuard(container: HTMLElement, map: ZoomStatusMap): () => void {
  let enabled = true;
  const isMarker = (event: Event) => {
    const target = event.target as Element | null;
    const marker = target?.closest?.(".amap-marker, .amap-marker-label");
    return Boolean(marker && container.contains(marker));
  };
  const setEnabled = (next: boolean) => {
    if (enabled === next) return;
    enabled = next;
    map.setStatus({ doubleClickZoom: next });
  };
  const onStart = (event: Event) => setEnabled(!isMarker(event));
  const onDoubleClick = (event: Event) => {
    if (!isMarker(event)) return;
    setEnabled(false);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // touchstart 覆盖小程序 WebView 的双击手势；不阻止单击、拖动或双指缩放。
  const starts = ["pointerdown", "mousedown", "touchstart"];
  starts.forEach(type => container.addEventListener(type, onStart, { capture: true, passive: true }));
  container.addEventListener("dblclick", onDoubleClick, true);
  return () => {
    starts.forEach(type => container.removeEventListener(type, onStart, true));
    container.removeEventListener("dblclick", onDoubleClick, true);
    setEnabled(true);
  };
}
