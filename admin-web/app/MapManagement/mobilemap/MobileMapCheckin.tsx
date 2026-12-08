import type { MobileMapPoint } from './MobileMapApi';
import { MobileMapApiError, mobileMapRequest } from './MobileMapTransport';
import { getWifiMarkerIdentityKey } from '../wifi/WifiMarkers';

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

// 与 wxapp/utils/visitHistoryTimes.js 保持一致：无时区服务端时间按本地解析。
function parseTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const parts = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  if (parts) {
    const [y, m, d, h, min, s] = parts.slice(1).map(part => Number(part || 0));
    const date = new Date(y, m - 1, d, h, min, s);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
      && date.getHours() === h && date.getMinutes() === min && date.getSeconds() === s ? date : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(text)) return null;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function latestCheckinTime(progress: unknown, pointId: string | number): number | null {
  const visits = record(progress) ? progress[String(pointId)] : null;
  if (!record(visits)) return null;
  let latest: number | null = null;
  for (const visit of Object.values(visits)) {
    if (!record(visit) || !String(visit.visit_status ?? visit.visitStatus ?? visit.status ?? '').trim().startsWith('不在家')) continue;
    const time = parseTime(visit.visit_time ?? visit.visitTime)?.getTime();
    if (time !== undefined && (latest === null || time > latest)) latest = time;
  }
  return latest;
}

export function formatCheckinTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export async function fetchLatestCheckin(point: MobileMapPoint, token: string, fetcher: typeof fetch = fetch) {
  if (point.id === undefined) throw new MobileMapApiError('点位缺少 ID，无法查询打卡记录');
  let latest: number | null = null;
  // 合并点位可能属于多个任务，按任务 + 点位查询，再比较全部有效打卡时间。
  for (const taskId of new Set(point.taskIds?.length ? point.taskIds : [point.taskId])) {
    const payload = await mobileMapRequest(`/sc_wifi_tasklist/${encodeURIComponent(taskId)}/progress?include_time=true`, token, fetcher);
    const progress = record(payload) && record(payload.data) ? payload.data : payload;
    if (!record(progress)) throw new MobileMapApiError('打卡记录响应格式异常');
    const time = latestCheckinTime(progress, point.id);
    if (time !== null && (latest === null || time > latest)) latest = time;
  }
  if (latest === null) return '';
  return formatCheckinTime(latest);
}

export function shouldShowCheckin(point: MobileMapPoint): boolean {
  const status = String(point.task_status ?? '').trim();
  if (/蓄水|弃降|现场办结|完成|完结/.test(status)) return false;
  // 数据集已按商机池和现场办结结果计算待办任务；显式为空表示该点位已经离开待办。
  if (Array.isArray(point.todoTaskIds) && point.todoTaskIds.length === 0) return false;
  return true;
}

/** 每个任务只请求一次进度，返回每个地图点位所有所属任务中的最新打卡时间。 */
export async function fetchLatestCheckinTimes(
  points: MobileMapPoint[],
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<Map<string, string>> {
  const pointsByTask = new Map<number, MobileMapPoint[]>();
  points.forEach(point => {
    if (!shouldShowCheckin(point)) return;
    const activeTaskIds = point.todoTaskIds?.length ? point.todoTaskIds : point.taskIds;
    const taskIds = new Set(activeTaskIds?.length ? activeTaskIds : [point.taskId]);
    taskIds.forEach(taskId => {
      if (!Number.isFinite(taskId)) return;
      pointsByTask.set(taskId, [...(pointsByTask.get(taskId) ?? []), point]);
    });
  });

  const latestByPointKey = new Map<string, number>();
  const taskEntries = Array.from(pointsByTask.entries());
  for (let offset = 0; offset < taskEntries.length; offset += 4) {
    await Promise.all(taskEntries.slice(offset, offset + 4).map(async ([taskId, taskPoints]) => {
      const payload = await mobileMapRequest(
        `/sc_wifi_tasklist/${encodeURIComponent(taskId)}/progress?include_time=true`,
        token,
        fetcher,
      );
      const progress = record(payload) && record(payload.data) ? payload.data : payload;
      if (!record(progress)) throw new MobileMapApiError('打卡记录响应格式异常');
      taskPoints.forEach(point => {
        if (point.id === undefined) return;
        const timestamp = latestCheckinTime(progress, point.id);
        if (timestamp === null) return;
        const pointKey = getWifiMarkerIdentityKey(point);
        const previous = latestByPointKey.get(pointKey);
        if (previous === undefined || timestamp > previous) latestByPointKey.set(pointKey, timestamp);
      });
    }));
  }
  return new Map(Array.from(latestByPointKey, ([pointKey, timestamp]) => [pointKey, formatCheckinTime(timestamp)]));
}
