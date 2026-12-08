import type { MapInitialLoadStatus } from "../core/MapLoadStatus";

export type WorkbenchLoadingState = {
  visible: boolean;
  isError: boolean;
  progress: number;
  title: string;
  detail: string;
};

type WorkbenchLoadingOverlayProps = {
  state: WorkbenchLoadingState;
  onRetry?: () => void;
};

export function WorkbenchLoadingOverlay({ state, onRetry }: WorkbenchLoadingOverlayProps) {
  return (
    <div className={`map-workbench__loading${state.isError ? " map-workbench__loading--error" : ""}`}>
      {state.isError ? (
        <>
          <strong>{state.title}</strong>
          <p>{state.detail}</p>
          <button type="button" onClick={onRetry ?? (() => window.location.reload())}>
            {onRetry ? "重新加载地图" : "刷新重试"}
          </button>
        </>
      ) : (
        <>
          <span className="map-workbench__spinner" />
          <strong>{state.title}</strong>
          <p>{state.detail}</p>
          <div className="map-workbench__progress" aria-label="地图加载进度">
            <span style={{ width: `${Math.max(0, Math.min(100, state.progress))}%` }} />
          </div>
          <em>{Math.round(state.progress)}%</em>
        </>
      )}
    </div>
  );
}

export function getWorkbenchLoadingState(
  mapReady: boolean,
  mapLoadError: string | null,
  initialLoadStatus: MapInitialLoadStatus,
): WorkbenchLoadingState {
  const hasDataLoadError = initialLoadStatus.error === true;
  return {
    visible:
      mapLoadError !== null ||
      hasDataLoadError ||
      !mapReady ||
      (!initialLoadStatus.ready && !initialLoadStatus.preview),
    isError: mapLoadError !== null || hasDataLoadError,
    progress: mapLoadError || hasDataLoadError
      ? 100
      : mapReady
        ? initialLoadStatus.progress
        : Math.min(initialLoadStatus.progress, 16),
    title: mapLoadError
      ? "地图加载失败"
      : hasDataLoadError
        ? initialLoadStatus.title
      : mapReady
        ? initialLoadStatus.title
        : "地图加载中",
    detail: mapLoadError
      ? mapLoadError
      : hasDataLoadError
        ? initialLoadStatus.detail
      : mapReady
        ? initialLoadStatus.detail
        : "正在初始化地图组件",
  };
}
