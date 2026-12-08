import type { GuideFix } from './MobileMapGuideGeometry';
import type { RouteCoordinate } from './MobileMapRoute';

export function latestKnownPosition(primary: GuideFix | null, backup: GuideFix | null): RouteCoordinate | null {
  // 静止不等于失效；跨来源选择最后成功的坐标，同时间优先高德。
  if (!primary) return backup?.position ?? null;
  if (!backup) return primary.position;
  return backup.updatedAt > primary.updatedAt ? backup.position : primary.position;
}

/** One budget across both sources. Cancelling this request does not stop background updates. */
export function requestPlanningPosition(
  primary: { getFix(): GuideFix | null; getDiagnostic?(): string; getPosition(signal: AbortSignal): Promise<RouteCoordinate> },
  backup: { getFix(): GuideFix | null; getDiagnostic?(): string; activate(): void },
  signal: AbortSignal,
  onProgress: (message: string) => void = () => {},
): Promise<RouteCoordinate> {
  if (signal.aborted) return Promise.reject(new DOMException('已取消定位', 'AbortError'));
  const cached = latestKnownPosition(primary.getFix(), backup.getFix());
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    let done = false;
    let backupActive = false;
    const finish = (position?: RouteCoordinate, error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(priority); clearTimeout(deadline); clearInterval(poll);
      signal.removeEventListener('abort', abort); controller.abort();
      if (position) resolve(position); else reject(error);
    };
    const abort = () => finish(undefined, new DOMException('已取消定位', 'AbortError'));
    const check = () => {
      const position = latestKnownPosition(primary.getFix(), backup.getFix());
      if (position) finish(position);
    };
    const activate = () => {
      if (done || backupActive) return;
      backupActive = true; onProgress('正在尝试备用定位…');
      backup.activate(); check();
    };
    const priority = setTimeout(activate, 5000);
    const deadline = setTimeout(() => {
      const details = [primary.getDiagnostic?.(), backup.getDiagnostic?.()].filter(Boolean).join('；');
      finish(undefined, new Error(`15 秒内未取得当前位置，请点击“重新定位”。${details || '定位服务尚未返回有效坐标，不一定是权限问题。'}`));
    }, 15000);
    const poll = setInterval(check, 200);
    signal.addEventListener('abort', abort, { once: true });
    onProgress('正在定位…');
    Promise.resolve().then(() => primary.getPosition(controller.signal)).then(position => {
      if (!done) finish(position);
    }, () => { if (!done) activate(); });
  });
}
