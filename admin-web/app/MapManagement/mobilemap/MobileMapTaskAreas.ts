import type { MobileMapPoint, MobileMapTask } from "./MobileMapApi";
import { isMobileMapTodoStatus } from "./MobileMapApi";

export function buildMobileMapTaskAreas(tasks: MobileMapTask[], points: MobileMapPoint[]) {
  const operations = new Map<string, Map<string, { key: string; title: string; operation: string; taskIds: number[]; points: MobileMapPoint[] }>>();
  for (const task of tasks) {
    const operation = task.operationTitle || task.taskName;
    const code = task.areaCode || String(task.id);
    let areas = operations.get(operation);
    if (!areas) { areas = new Map(); operations.set(operation, areas); }
    let area = areas.get(code);
    if (!area) {
      area = { key: JSON.stringify([operation, code]), title: `作战区${areas.size + 1}: ${code}`, operation, taskIds: [], points: [] };
      areas.set(code, area);
    }
    area.taskIds.push(task.id);
  }
  return [...operations.values()].flatMap(areas => [...areas.values()]).map(area => ({
    ...area,
    points: points.filter(point => (point.todoTaskIds ?? (isMobileMapTodoStatus(point.task_status) ? point.taskIds ?? [point.taskId] : [])).some(id => area.taskIds.includes(id)) &&
      Number.isFinite(point.longitude) && Number.isFinite(point.latitude) && Math.abs(point.longitude) <= 180 && Math.abs(point.latitude) <= 90),
  })).filter(area => area.points.length > 0);
}

export function locateTaskAreaPoint(map: { setZoomAndCenter: (zoom: number, center: number[], immediately: boolean) => void } | null, points: MobileMapPoint[], random = Math.random) {
  if (!map || !points.length) return false;
  const point = points[Math.floor(random() * points.length)];
  map.setZoomAndCenter(17, [point.longitude, point.latitude], false);
  return true;
}
