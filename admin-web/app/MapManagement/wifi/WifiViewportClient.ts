import { filterWifiDataset, WifiViewportIndex, type WifiControls, type WifiViewportBounds, type WifiViewportPlan } from "./WifiViewportIndex";
import type { WifiMarkerRow } from "./WifiMarkers";

export type WifiWorkerRequest = { id: number; rows?: WifiMarkerRow[] } & (
  { type: "filter"; controls: WifiControls } |
  { type: "view"; bounds: WifiViewportBounds | null; zoom: number; labelZoom: number | null }
);

/** Send complete records once per dataset change; camera moves send only bounds. */
export class WifiViewportClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private closed = false;
  private dataset: WifiMarkerRow[] | null = null;
  private viewRows: WifiMarkerRow[] | null = null;
  private fallback = new WifiViewportIndex();
  private fallbackRows: WifiMarkerRow[] | null = null;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  constructor() {
    try {
      if (typeof Worker !== "undefined") {
        this.worker = new Worker(new URL("./WifiViewportWorker.ts", import.meta.url), { type: "module" });
        this.worker.onmessage = event => {
          const pending = this.pending.get(event.data.id);
          this.pending.delete(event.data.id);
          if (event.data.error) pending?.reject(new Error(event.data.error));
          else pending?.resolve(event.data.result);
        };
        this.worker.onerror = () => this.stopWorker();
      }
    } catch { this.worker = null; }
  }
  private stopWorker() {
    this.worker?.terminate();
    this.worker = null;
    for (const item of this.pending.values()) item.reject(new Error("WiFi worker unavailable"));
    this.pending.clear();
  }
  /** Dispatch updates mutate existing row objects; reference equality is insufficient then. */
  invalidate() { this.dataset = null; this.viewRows = null; this.fallbackRows = null; }
  dispose() { this.closed = true; this.stopWorker(); this.dataset = null; this.viewRows = null; this.fallbackRows = null; this.fallback.setRows([]); }
  private send<T>(request: WifiWorkerRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stopWorker(), 30_000);
      this.pending.set(request.id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      try { this.worker!.postMessage(request); }
      catch (error) { clearTimeout(timer); this.pending.delete(request.id); reject(error); this.stopWorker(); }
    });
  }
  async filter(rows: WifiMarkerRow[], controls: WifiControls) {
    const previous = this.dataset;
    this.dataset = rows;
    if (this.worker) {
      try { return await this.send<ReturnType<typeof filterWifiDataset>>({ id: ++this.sequence, type: "filter", rows: previous === rows ? undefined : rows, controls }); }
      catch { if (this.closed) throw new Error("WiFi session closed"); }
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    return filterWifiDataset(rows, controls);
  }
  async query(rows: WifiMarkerRow[], bounds: WifiViewportBounds | null, zoom: number, labelZoom: number | null) {
    const previous = this.viewRows;
    this.viewRows = rows;
    if (this.worker) {
      try {
        const result = await this.send<WifiViewportPlan>({ id: ++this.sequence, type: "view", rows: previous === rows ? undefined : rows, bounds, zoom, labelZoom });
        return { ...result, groups: result.groups.map(group => ({ ...group, revision: `worker:${group.revision}` })) };
      }
      catch { if (this.closed) throw new Error("WiFi session closed"); }
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    if (this.fallbackRows !== rows) { this.fallback.setRows(rows); this.fallbackRows = rows; }
    const result = this.fallback.query(bounds, zoom, labelZoom);
    return { ...result, groups: result.groups.map(group => ({ ...group, revision: `fallback:${group.revision}` })) };
  }
}
