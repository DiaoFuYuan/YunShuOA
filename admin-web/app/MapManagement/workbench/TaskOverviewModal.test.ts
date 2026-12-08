import { describe, expect, it } from "vitest";
import type { DrawingTask } from "../dispatch/TaskSelection";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import { buildTaskOverviewPoints } from "./TaskOverviewModal";

function task(overrides: Partial<DrawingTask> = {}): DrawingTask {
  return {
    id: "task-1",
    dbId: 1,
    name: "RE001",
    polygon: [],
    pointCount: 2,
    pointIds: [1, 2],
    pointCoords: [
      { id: 1, lat: 30.1, lng: 105.1 },
      { id: 2, lat: 30.2, lng: 105.2 },
    ],
    createdAt: "2026-09-07T00:00:00Z",
    finishedAt: null,
    status: "任务进行中",
    colorIndex: 0,
    ...overrides,
  };
}

function wifi(id: number, latitude: number, longitude: number, mac: string): WifiMarkerRow {
  return {
    id,
    latitude,
    longitude,
    wifi_mac: mac,
    wifi_operator: "电信",
    city: "遂宁",
  };
}

describe("buildTaskOverviewPoints", () => {
  it("按任务点位顺序返回详情，并使用数据库字段补全展示", () => {
    const rows = [
      wifi(1, 30.1, 105.1, "AA:01"),
      wifi(2, 30.2, 105.2, "AA:02"),
    ];

    const points = buildTaskOverviewPoints(task(), rows);

    expect(points.map((point) => point.id)).toEqual([1, 2]);
    expect(points.map((point) => point.wifiRow?.wifi_mac)).toEqual(["AA:01", "AA:02"]);
  });

  it("同一数据库 ID 存在多条记录时优先匹配任务中的经纬度", () => {
    const rows = [
      wifi(1, 31.1, 106.1, "wrong-coordinate"),
      wifi(1, 30.1, 105.1, "exact-coordinate"),
    ];

    const [point] = buildTaskOverviewPoints(task({ pointCount: 1, pointIds: [1], pointCoords: [{ id: 1, lat: 30.1, lng: 105.1 }] }), rows);

    expect(point.wifiRow?.wifi_mac).toBe("exact-coordinate");
    expect(point.key).toContain("exact-coordinate");
  });

  it("WiFi 数据尚未同步时仍保留任务自带的点位 ID 和坐标", () => {
    const [point] = buildTaskOverviewPoints(task({ pointCount: 1, pointIds: [1], pointCoords: [{ id: 1, lat: 30.1, lng: 105.1 }] }), []);

    expect(point).toMatchObject({ id: 1, latitude: 30.1, longitude: 105.1, wifiRow: null });
  });
});
