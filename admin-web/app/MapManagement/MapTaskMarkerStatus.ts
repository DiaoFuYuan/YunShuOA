import type { DrawingTask } from "./dispatch/TaskSelection";
import type { WifiMarkerRow } from "./wifi/WifiMarkers";

export function applyTaskMarkerStatus(
  task: DrawingTask,
  status: string,
  rowGroups: WifiMarkerRow[][],
): number {
  const pointIdSet = new Set(task.pointIds);
  const updatedIds = new Set<number>();

  for (const rows of rowGroups) {
    for (const row of rows) {
      if (row.id === undefined || !pointIdSet.has(row.id)) continue;
      row.task_status = status;
      updatedIds.add(row.id);
    }
  }

  return updatedIds.size;
}

export function applyLatestWifiRowsToMarkerGroups(
  latestRows: WifiMarkerRow[],
  rowGroups: WifiMarkerRow[][],
): number {
  const latestById = new Map<number, WifiMarkerRow>();
  const latestByCoord = new Map<string, WifiMarkerRow>();

  for (const row of latestRows) {
    if (row.id !== undefined) latestById.set(row.id, row);
    latestByCoord.set(getMarkerCoordKey(row), row);
  }

  let updated = 0;
  for (const rows of rowGroups) {
    for (const row of rows) {
      const latest = row.id === undefined
        ? latestByCoord.get(getMarkerCoordKey(row))
        : latestById.get(row.id) ?? latestByCoord.get(getMarkerCoordKey(row));
      if (!latest) continue;
      Object.assign(row, latest);
      updated++;
    }
  }

  return updated;
}

function getMarkerCoordKey(row: Pick<WifiMarkerRow, "latitude" | "longitude">): string {
  return `${row.latitude.toFixed(7)}:${row.longitude.toFixed(7)}`;
}
