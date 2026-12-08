import { svg } from "../../../utils/assetPath";

export type CustomMarkerField = {
  id: string;
  title: string;
  content: string;
};

export type CustomMarkerPoint = {
  id: string;
  latitude: number;
  longitude: number;
  name: string;
  address: string;
  color: string;
  iconUrl: string;
  folder: string;
  showPhotoOnMap: boolean;
  photoUrl: string;
  fields: CustomMarkerField[];
  markerSize: number;
};

export const DEFAULT_CUSTOM_MARKER_ICON = svg("map/custom/dw1.svg");
export const DEFAULT_CUSTOM_MARKER_COLOR = "#1a66ff";
export const DEFAULT_CUSTOM_MARKER_SIZE = 30;

export type CustomMarkerIconOption = {
  id: string;
  label: string;
  url: string;
  group: "base" | "industry";
};

export const CUSTOM_MARKER_ICON_OPTIONS: CustomMarkerIconOption[] = [
  { id: "dw1", label: "定位 1", url: svg("map/custom/dw1.svg"), group: "base" },
  { id: "dw2", label: "定位 2", url: svg("map/custom/dw2.svg"), group: "base" },
  { id: "dw3", label: "定位 3", url: svg("map/custom/dw3.svg"), group: "base" },
  { id: "rw", label: "任务", url: svg("map/custom/rw.svg"), group: "base" },
  { id: "dh", label: "电话", url: svg("map/custom/dh.svg"), group: "industry" },
  { id: "dl", label: "电力", url: svg("map/custom/dl.svg"), group: "industry" },
  { id: "gw", label: "商店", url: svg("map/custom/gw.svg"), group: "industry" },
  { id: "jz", label: "政企", url: svg("map/custom/jz.svg"), group: "industry" },
];

export const CUSTOM_MARKER_COLORS = [
  "#1a66ff",
  "#4a90e2",
  "#38a7e8",
  "#18c08f",
  "#f5a400",
  "#ff7a2f",
  "#e5634f",
  "#ff4d57",
];
