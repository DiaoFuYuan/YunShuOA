import { addWifiMassMarkers, clearWifiMassMarkerLayers } from "./WifiMarkerRenderer";
import type { WifiMarkerRow } from "./WifiMarkers";
import type { WifiViewportGroup } from "./WifiViewportIndex";

/** Reconcile buckets independently: unchanged buckets keep their native layers. */
export class WifiViewportLayers {
  private buckets = new Map<string, { revision: number | string; layers: MapEngine.MassMarker[] }>();
  async update(map: MapEngine.Map, rows: WifiMarkerRow[], groups: WifiViewportGroup[],
    onClick: (row: WifiMarkerRow, lat: number, lng: number) => void, current: () => boolean) {
    const replacements = new Map<string, { revision: number | string; layers: MapEngine.MassMarker[] }>();
    try {
      for (const group of groups) {
        if (!current()) return;
        if (this.buckets.get(group.key)?.revision === group.revision) continue;
        const layers: MapEngine.MassMarker[] = [];
        replacements.set(group.key, { revision: group.revision, layers });
        await addWifiMassMarkers(map, group.indices.map(index => rows[index]), layers, onClick, undefined, current, { showLabels: false });
        for (const layer of layers) layer.setVisible(false);
      }
      if (!current()) return;
      const wanted = new Set(groups.map(group => group.key));
      for (const [key, bucket] of this.buckets) {
        if (!wanted.has(key) || replacements.has(key)) {
          clearWifiMassMarkerLayers(bucket.layers);
          this.buckets.delete(key);
        }
      }
      for (const [key, bucket] of replacements) {
        for (const layer of bucket.layers) layer.setVisible(true);
        this.buckets.set(key, bucket);
      }
      replacements.clear();
    } finally {
      for (const bucket of replacements.values()) clearWifiMassMarkerLayers(bucket.layers);
    }
  }
  destroy() {
    for (const bucket of this.buckets.values()) clearWifiMassMarkerLayers(bucket.layers);
    this.buckets.clear();
  }
}
