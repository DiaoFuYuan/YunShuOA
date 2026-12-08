import { describe, expect, it } from "vitest";
import {
  buildWifiMarkerCacheMetadata,
  isWifiMarkerCacheCurrent,
  type WifiMarkerCacheRecord,
} from "./WifiMarkerCache";

const cacheRecord: WifiMarkerCacheRecord = {
  id: "default",
  schemaVersion: 5,
  rows: [],
  count: 300000,
  savedAt: 1784377800000,
  databaseTotal: 300000,
  maxDatabaseId: 356821,
  maxUpdatedAt: "2026-07-18T20:30:00+08:00",
};

describe("WiFi marker cache metadata", () => {
  it("persists every field used by the next-entry cache validation", () => {
    expect(buildWifiMarkerCacheMetadata({
      total: 300000,
      maxId: 356821,
      maxUpdatedAt: "2026-07-18T20:30:00+08:00",
    }, 0)).toEqual({
      databaseTotal: 300000,
      maxDatabaseId: 356821,
      maxUpdatedAt: "2026-07-18T20:30:00+08:00",
    });
  });

  it("accepts a cache only when all three database fields match", () => {
    expect(isWifiMarkerCacheCurrent(cacheRecord, {
      total: 300000,
      maxId: 356821,
      maxUpdatedAt: "2026-07-18T20:30:00+08:00",
    })).toBe(true);
  });

  it.each([
    { total: 300001, maxId: 356821, maxUpdatedAt: "2026-07-18T20:30:00+08:00" },
    { total: 300000, maxId: 356822, maxUpdatedAt: "2026-07-18T20:30:00+08:00" },
    { total: 300000, maxId: 356821, maxUpdatedAt: "2026-07-18T20:31:00+08:00" },
  ])("rejects changed database metadata: $total/$maxId/$maxUpdatedAt", (metadata) => {
    expect(isWifiMarkerCacheCurrent(cacheRecord, metadata)).toBe(false);
  });
});
