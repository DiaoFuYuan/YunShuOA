import { describe, expect, it } from "vitest";
import type { DrawingTask } from "../dispatch/TaskSelection";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";
import { buildMapDataReport } from "./MapDataReportModel";

function task({
  id,
  assignee,
  phone,
  serviceCenter,
  pointIds,
  status = "任务进行中",
}: {
  id: string;
  assignee: string;
  phone: string;
  serviceCenter?: string;
  pointIds: number[];
  status?: string;
}): DrawingTask {
  return {
    id,
    dbId: Number(id),
    name: `任务区${id}`,
    polygon: [],
    pointCount: pointIds.length,
    pointIds,
    pointCoords: pointIds.map((pointId) => ({ id: pointId, lat: 30 + pointId / 1000, lng: 105 })),
    createdAt: "2026-09-05 09:00:00",
    finishedAt: status === "已完结" ? "2026-09-05 12:00:00" : null,
    status,
    dispatchedTo: assignee,
    dispatchedPhone: phone,
    dispatchedServiceCenter: serviceCenter,
    colorIndex: 0,
  };
}

function wifi(id: number, taskStatus = "待处理"): WifiMarkerRow {
  return {
    id,
    city: "遂宁市",
    wifi_operator: "中国电信",
    wifi_mac: `AA:BB:${id}`,
    latitude: 30 + id / 1000,
    longitude: 105,
    task_status: taskStatus,
  };
}

describe("MapDataReport service center workload", () => {
  it("按服务中心汇总唯一被派人、任务区、点位及完结情况", () => {
    const report = buildMapDataReport(
      [wifi(1, "已完结"), wifi(2), wifi(3, "已完成"), wifi(4)],
      [
        task({ id: "1", assignee: "张三", phone: "13800000001", serviceCenter: "河东服务中心", pointIds: [1, 2] }),
        task({ id: "2", assignee: "张三", phone: "13800000001", serviceCenter: "河东服务中心", pointIds: [3], status: "已完结" }),
        task({ id: "3", assignee: "李四", phone: "13800000002", serviceCenter: "河东服务中心", pointIds: [4] }),
      ],
    );

    expect(report.serviceCenters).toEqual([{
      key: "河东服务中心",
      name: "河东服务中心",
      assigneeCount: 2,
      taskAreas: 3,
      completedTaskAreas: 1,
      dispatchedPoints: 4,
      completedPoints: 2,
      completionRate: 50,
    }]);
  });

  it("将缺少服务中心的派发任务归入明确的兜底分组", () => {
    const report = buildMapDataReport(
      [wifi(1)],
      [task({ id: "1", assignee: "张三", phone: "13800000001", pointIds: [1] })],
    );

    expect(report.serviceCenters[0]).toMatchObject({
      key: "未填写服务中心",
      assigneeCount: 1,
      taskAreas: 1,
      dispatchedPoints: 1,
    });
  });
});
