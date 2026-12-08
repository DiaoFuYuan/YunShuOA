import type { WifiMarkerRow } from "../wifi/WifiMarkers";

export const SERVICE_CENTER_BADGE_COLORS = [
  "rgba(255, 77, 77, 0.85)",
  "rgba(26, 102, 255, 0.85)",
  "rgba(32, 178, 107, 0.85)",
  "rgba(244, 122, 35, 0.85)",
  "rgba(153, 51, 255, 0.85)",
  "rgba(0, 180, 180, 0.85)",
  "rgba(220, 50, 140, 0.85)",
  "rgba(100, 140, 50, 0.85)",
] as const;

export type ServiceCenterOption = {
  name: string;
  markerCount: number;
  colorIndex: number;
};

export function buildServiceCenterOptions(
  rows: WifiMarkerRow[],
): ServiceCenterOption[] {
  const countByName = new Map<string, number>();
  for (const row of rows) {
    const name = (row.service_center ?? "").trim();
    if (!name || name === "-") continue;
    countByName.set(name, (countByName.get(name) ?? 0) + 1);
  }

  return [...countByName.entries()]
    .sort(([left], [right]) => left.localeCompare(right, "zh-CN"))
    .map(([name, markerCount], colorIndex) => ({
      name,
      markerCount,
      colorIndex,
    }));
}

export function filterServiceCenterOptions(
  options: ServiceCenterOption[],
  keyword: string,
): ServiceCenterOption[] {
  const normalizedKeyword = keyword.trim().toLocaleLowerCase();
  if (!normalizedKeyword) return options;
  return options.filter((option) => (
    option.name.toLocaleLowerCase().includes(normalizedKeyword)
  ));
}

export function openServiceCenterDraft(
  confirmed: ReadonlySet<string>,
): Set<string> {
  return new Set(confirmed);
}

export function toggleServiceCenterDraft(
  draft: ReadonlySet<string>,
  name: string,
): Set<string> {
  const next = new Set(draft);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  return next;
}

export function confirmServiceCenterDraft(
  draft: ReadonlySet<string>,
): Set<string> {
  return new Set(draft);
}
