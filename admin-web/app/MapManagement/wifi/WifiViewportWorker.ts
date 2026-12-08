import { filterWifiDataset, WifiViewportIndex } from "./WifiViewportIndex";
import type { WifiWorkerRequest } from "./WifiViewportClient";
import type { WifiMarkerRow } from "./WifiMarkers";

const index = new WifiViewportIndex();
let dataset: WifiMarkerRow[] = [];
self.onmessage = (event: MessageEvent<WifiWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.type === "filter") {
      if (request.rows) dataset = request.rows;
      self.postMessage({ id: request.id, result: filterWifiDataset(dataset, request.controls) });
    } else {
      if (request.rows) index.setRows(request.rows);
      self.postMessage({ id: request.id, result: index.query(request.bounds, request.zoom, request.labelZoom) });
    }
  } catch (error) {
    self.postMessage({ id: request.id, error: String(error) });
  }
};
