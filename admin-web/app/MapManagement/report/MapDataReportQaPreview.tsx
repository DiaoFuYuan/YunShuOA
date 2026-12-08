import React from "react";
import ReactDOM from "react-dom/client";
import "../../styles.css";
import { MapDataReport } from "./MapDataReport";
import type { TaskProgressDetail } from "../../Api/TaskListApi";
import type { DrawingTask } from "../dispatch/TaskSelection";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";

const wifiRows: WifiMarkerRow[] = Array.from({ length: 32035 }, (_, index) => {
  const id = index + 1;
  return {
    id,
    city: "遂宁市",
    district: "船山区",
    latitude: 30.5 + id / 10000000,
    longitude: 105.5 + id / 10000000,
    wifi_mac: `QA:${id}`,
    wifi_operator: "中国电信",
    service_center: id <= 7 ? "大榆乡镇服务中心" : "嘉禾服务中心",
    village_id: `SC_SN_ZRC_${String(2300 + id).padStart(6, "0")}`,
    grid_id: id <= 6803 ? "C端差" : "",
    micro_grid_id: id >= 6115 && id <= 9237 ? "WIFI覆盖差" : "WIFI覆盖良",
    concentration_period: ["0~8点", "8~12点", "12~18点", "18~24点"][id % 4],
    task_status: "待处理",
  };
});

const taskSpecs = [
  ["任务区01", "刁元子", "13800000000", "遂宁分公司 / 船山分公司 / 集客部", 54],
  ["任务区02", "刁元子", "13800000000", "遂宁分公司 / 船山分公司 / 集客部", 3],
  ["任务区03", "漆凤兰", "13800000000", "嘉禾服务中心", 16],
  ["任务区04", "王希", "13800000000", "遂宁分公司 / 船山分公司 / 市场部 / 龙凤服务中心", 5],
  ["任务区05", "蒋鹏程", "13800000000", "遂宁分公司 / 船山分公司 / 市场部 / 新桥服务中心", 3],
  ["任务区06", "陈俊任", "13800000000", "遂宁分公司 / 市公司 / 市场部", 2],
  ["任务区07", "冯璇菡", "13800000000", "遂宁分公司 / 船山分公司 / 市场部 / 高质量服务中心", 1],
] as const;

let nextPointId = 1;
const tasks: DrawingTask[] = taskSpecs.map(([name, assignee, phone, center, count], index) => {
  const pointIds = Array.from({ length: count }, () => nextPointId++);
  const taskProgressDetail: TaskProgressDetail = {};
  for (const [pointIndex, pointId] of pointIds.entries()) {
    taskProgressDetail[String(pointId)] = pointIndex === 0
      ? {
          第一次: { visit_status: "不在家（客户长期出差）", visit_time: "2026-09-01T10:12:30+08:00" },
          第二次: { visit_status: "不在家（客户临时外出）", visit_time: "2026-09-02T14:30:00+08:00" },
          第三次: { visit_status: "已完成", visit_time: "2026-09-03T09:05:07+08:00" },
        }
      : pointIndex === 1
        ? { 第一次: "不在家", 第二次: "已完成" }
        : pointIndex === 2
          ? { 第一次: { visit_status: "不在家（荒废）", visit_time: null } }
          : {};
  }
  return {
    id: `qa-${index + 1}`,
    dbId: null,
    name,
    polygon: [],
    pointCount: count,
    pointIds,
    pointCoords: pointIds.map((id) => ({ id, lat: 30.5, lng: 105.5 })),
    createdAt: "2026-08-24 09:00:00",
    finishedAt: null,
    status: "任务进行中",
    dispatchedTo: assignee,
    dispatchedPhone: phone,
    dispatchedServiceCenter: center,
    createdByName: "船山区管理员",
    colorIndex: index,
    taskProgressDetail,
  };
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MapDataReport
      mapCard={{
        id: "map-chuanshan",
        title: "船山区地图",
        parentTitle: "四川省遂宁市",
        province: "四川省",
        city: "遂宁市",
        districtId: "510903",
        scope: "district",
        searchRegion: "船山区",
        cardImage: "",
        markers: 32035,
        members: 6,
        createdAt: "2026/08/24 09:00",
      }}
      onRefresh={async () => undefined}
      refreshVersion={0}
      tasks={tasks}
      wifiRows={wifiRows}
    />
  </React.StrictMode>,
);

const previewParams = new URLSearchParams(window.location.search);
if (previewParams.has("expandPoint") || previewParams.has("expandTask")) {
  window.setTimeout(() => {
    const detailTriggers = document.querySelectorAll<HTMLButtonElement>(".map-data-report__detail-trigger");
    detailTriggers[previewParams.has("expandPoint") ? 1 : 0]?.click();
  }, 120);
}
