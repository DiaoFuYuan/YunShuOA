import type { DistrictMapCard } from "../core/DistrictMapConfig";
import type { CEndpointQuality, ConnectedDeviceRange, EndpointQuality, OperatorKey } from "./OperatorFilter";
import { filterWifiByAnyPointCondition, filterWifiByMapCard, filterWifiByOperators, filterWifiByServiceCenters } from "./WifiMarkerFilters";
import { selectWifiMarkerLabelKeys } from "./WifiMarkerRenderer";
import type { WifiMarkerRow } from "./WifiMarkers";

export type WifiControls = {
  mapCard: DistrictMapCard | null;
  operators: Set<OperatorKey>;
  cQualities: Set<CEndpointQuality>;
  coverage: Set<EndpointQuality>;
  periods: Set<string>;
  devices: ConnectedDeviceRange;
  centers: Set<string>;
};
export function filterWifiDataset(rows: WifiMarkerRow[], controls: WifiControls) {
  const positions = new Map(rows.map((row, index) => [row, index]));
  const scoped = filterWifiByMapCard(rows, controls.mapCard);
  const centerScoped = filterWifiByServiceCenters(scoped, controls.centers);
  const operatorScoped = filterWifiByOperators(centerScoped, controls.operators);
  const filtered = filterWifiByAnyPointCondition(operatorScoped, controls);
  return { scoped: scoped.map(row => positions.get(row)!), filtered: filtered.map(row => positions.get(row)!) };
}

export type WifiViewportBounds = { west: number; east: number; south: number; north: number };
export type WifiViewportGroup = { key: string; revision: number | string; indices: number[] };
export type WifiViewportPlan = { groups: WifiViewportGroup[]; labelKeys: Set<string> };

/** Spatial buckets contain every record, including distinct devices at identical coordinates. */
export class WifiViewportIndex {
  private rows: WifiMarkerRow[] = [];
  private cellSize = 0;
  private revision = 0;
  private cells = new Map<string, WifiViewportGroup & { x: number; y: number; signature: string }>();
  private dirty = true;

  setRows(rows: WifiMarkerRow[]) { this.rows = rows; this.dirty = true; }

  query(bounds: WifiViewportBounds | null, zoom: number, labelZoom: number | null): WifiViewportPlan {
    // Roughly 1024 world pixels per bucket; bounds include an extra bucket for panning.
    const size = 360 / 2 ** Math.max(0, Math.floor(zoom) - 2);
    if (this.dirty || size !== this.cellSize) {
      const next = new Map<string, typeof this.cells extends Map<string, infer T> ? T : never>();
      this.rows.forEach((row, index) => {
        const x = Math.floor(row.longitude / size);
        const y = Math.floor(row.latitude / size);
        const key = `${size}:${x}:${y}`;
        let cell = next.get(key);
        if (!cell) { cell = { key, x, y, revision: 0, signature: "", indices: [] }; next.set(key, cell); }
        cell.indices.push(index);
      });
      for (const cell of next.values()) {
        cell.signature = JSON.stringify(cell.indices.map(index => this.rows[index]));
        const old = this.cells.get(cell.key);
        cell.revision = old?.signature === cell.signature ? old.revision : ++this.revision;
      }
      this.cells = next;
      this.cellSize = size;
      this.dirty = false;
    }
    const valid = bounds && Object.values(bounds).every(Number.isFinite) && bounds.north >= bounds.south;
    const groups: WifiViewportGroup[] = [];
    const labelRows: WifiMarkerRow[] = [];
    for (const cell of this.cells.values()) {
      const inLatitude = !valid || (cell.y >= Math.floor(bounds.south / size) - 1 && cell.y <= Math.floor(bounds.north / size) + 1);
      const inLongitude = !valid || (bounds.west <= bounds.east
        ? cell.x >= Math.floor(bounds.west / size) - 1 && cell.x <= Math.floor(bounds.east / size) + 1
        : cell.x >= Math.floor(bounds.west / size) - 1 || cell.x <= Math.floor(bounds.east / size) + 1);
      if (!inLatitude || !inLongitude) continue;
      groups.push({ key: cell.key, revision: cell.revision, indices: cell.indices });
      if (labelZoom !== null) {
        for (const index of cell.indices) {
          const row = this.rows[index];
          // Labels only need a small edge margin, not the full panning buffer.
          const margin = size / 8;
          if (!valid || (row.latitude >= bounds.south - margin && row.latitude <= bounds.north + margin &&
            (bounds.west <= bounds.east
              ? row.longitude >= bounds.west - margin && row.longitude <= bounds.east + margin
              : row.longitude >= bounds.west - margin || row.longitude <= bounds.east + margin))) labelRows.push(row);
        }
      }
    }
    return { groups, labelKeys: labelZoom === null ? new Set() : selectWifiMarkerLabelKeys(labelRows, labelZoom) };
  }
}
