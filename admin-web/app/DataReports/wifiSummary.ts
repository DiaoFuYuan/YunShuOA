import { fetchScWifiDataDetail, type ScWifiData } from "../Api/ScWifiDataApi";

export type WifiDataSummary = {
  id: number;
  date: string;
  longitude: number | null;
  latitude: number | null;
  wifiOperator: string;
  wifiMac: string;
  taskStatus: string;
  district: string;
  serviceCenter: string;
  serviceArea: string;
  buildingId: string;
  propertyId: string;
  villageId: string;
  gridId: string;
  microGridId: string;
  connectedDevices: string;
  concentrationPeriod: string;
  strongestSignal: string;
  myBroadbandOtherNumber: string;
  otherBroadbandMyNumber: string;
  myBroadbandMyNumber: string;
  otherBroadbandOtherNumber: string;
};

export type WifiDataSummaryState =
  | { status: "loading" }
  | { status: "ready"; data: WifiDataSummary }
  | { status: "error"; message: string };

export async function fetchWifiDataSummary(id: number): Promise<WifiDataSummary> {
  const detail = await fetchScWifiDataDetail(id);
  return buildWifiDataSummary(detail);
}

export function buildWifiDataSummary(detail: ScWifiData): WifiDataSummary {
  return {
    id: detail.id,
    date: readDisplayText(detail.date),
    longitude: detail.longitude,
    latitude: detail.latitude,
    wifiOperator: readDisplayText(detail.wifi_operator),
    wifiMac: readDisplayText(detail.wifi_mac),
    taskStatus: readDisplayText(detail.task_status),
    district: readDisplayText(detail.district),
    serviceCenter: readDisplayText(detail.service_center),
    serviceArea: [detail.district, detail.service_center]
      .map(readDisplayText)
      .filter((value) => value !== "-")
      .join(" / ") || "-",
    buildingId: readDisplayText(detail.building_id),
    propertyId: readDisplayText(detail.property_id),
    villageId: readDisplayText(detail.village_id),
    gridId: readDisplayText(detail.grid_id),
    microGridId: readDisplayText(detail.micro_grid_id),
    connectedDevices: readDisplayText(detail.connected_devices),
    concentrationPeriod: readDisplayText(detail.concentration_period),
    strongestSignal: formatNumberWithUnit(detail.strongest_signal, " dBm"),
    myBroadbandOtherNumber: readDisplayText(detail.my_broadband_other_number),
    otherBroadbandMyNumber: readDisplayText(detail.other_broadband_my_number),
    myBroadbandMyNumber: readDisplayText(detail.my_broadband_my_number),
    otherBroadbandOtherNumber: readDisplayText(detail.other_broadband_other_number),
  };
}

export function parseWifiDataId(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function readDisplayText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  const normalized = String(value).trim();
  return normalized || "-";
}

function formatNumberWithUnit(value: number | null, unit: string): string {
  return value === null ? "-" : `${value}${unit}`;
}
