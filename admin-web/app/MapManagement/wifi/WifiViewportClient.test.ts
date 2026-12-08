import { afterEach, expect, it, vi } from "vitest";
import { WifiViewportClient } from "./WifiViewportClient";
import type { WifiMarkerRow } from "./WifiMarkers";
const rows: WifiMarkerRow[] = Array.from({ length: 12 }, (_, id) => ({ id, wifi_mac: String(id), longitude: 105.4, latitude: 30.8, city: "遂宁", wifi_operator: "中国电信" }));
afterEach(() => vi.unstubAllGlobals());

it("keeps all records when Worker construction is unavailable", async () => {
  vi.stubGlobal("Worker", class { constructor() { throw Error("not supported"); } });
  const client = new WifiViewportClient();
  const first = await client.query(rows, null, 13, null);
  const second = await client.query(rows, null, 13, null);
  expect(first.groups.flatMap(group => group.indices)).toHaveLength(12);
  expect(second.groups).toEqual(first.groups);
  expect(String(first.groups[0].revision)).toMatch(/^fallback:/);
  client.dispose();
});

it("recovers a crashed worker without losing the pending viewport", async () => {
  vi.stubGlobal("Worker", class {
    onerror?: () => void;
    postMessage() { queueMicrotask(() => this.onerror?.()); }
    terminate() {}
  });
  const client = new WifiViewportClient();
  expect((await client.query(rows, null, 13, 13)).groups.flatMap(group => group.indices)).toHaveLength(12);
  client.dispose();
});

it("rejects pending work when the map session closes", async () => {
  vi.stubGlobal("Worker", class { postMessage() {} terminate() {} });
  const client = new WifiViewportClient();
  const pending = expect(client.query(rows, null, 13, null)).rejects.toThrow("session closed");
  client.dispose();
  await pending;
});

it("invalidates in-place task status updates even when array identity is unchanged", async () => {
  vi.stubGlobal("Worker", undefined);
  const client = new WifiViewportClient();
  const data = rows.map(row => ({ ...row }));
  const before = await client.query(data, null, 13, null);
  data[0].task_status = "任务进行中";
  client.invalidate();
  const after = await client.query(data, null, 13, null);
  expect(after.groups[0].revision).not.toBe(before.groups[0].revision);
  client.dispose();
});
