export type MapInitialLoadStatus = {
  ready: boolean;
  error?: boolean;
  preview?: boolean;
  warning?: boolean;
  progress: number;
  title: string;
  detail: string;
};

export const INITIAL_MAP_LOAD_STATUS: MapInitialLoadStatus = {
  ready: false,
  progress: 5,
  title: "地图加载中",
  detail: "正在初始化地图",
};
