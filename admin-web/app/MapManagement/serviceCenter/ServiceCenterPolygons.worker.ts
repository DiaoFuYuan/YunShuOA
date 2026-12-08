/// <reference lib="webworker" />

import { groupByServiceCenter, type ServiceCenterGroup } from "./ServiceCenterPolygons";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";

type BuildRequest = {
  requestId: number;
  rows: WifiMarkerRow[];
};

type BuildResponse =
  | { requestId: number; groups: ServiceCenterGroup[] }
  | { requestId: number; error: string };

self.addEventListener("message", (event: MessageEvent<BuildRequest>) => {
  const { requestId, rows } = event.data;
  try {
    const response: BuildResponse = { requestId, groups: groupByServiceCenter(rows) };
    self.postMessage(response);
  } catch (error) {
    const response: BuildResponse = {
      requestId,
      error: error instanceof Error ? error.message : "服务中心区域计算失败",
    };
    self.postMessage(response);
  }
});
