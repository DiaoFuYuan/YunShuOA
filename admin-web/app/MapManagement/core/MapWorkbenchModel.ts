import type { IconName } from "../../../common/Icon";

export type HomeWorkbenchTool = {
  label: string;
  icon: IconName;
  isNew?: boolean;
};

export type HomeWorkbenchModel = {
  mapTitle: string;
  leftPanel: {
    title: string;
    emptyTitle: string;
    emptyDescription: string;
  };
  topTabs: Array<{
    label: string;
    active: boolean;
  }>;
  filters: string[];
  tools: HomeWorkbenchTool[];
  sideControls: HomeWorkbenchTool[];
};

export function getHomeWorkbenchModel(): HomeWorkbenchModel {
  return {
    mapTitle: "通用地图",
    leftPanel: {
      title: "任务列表",
      emptyTitle: "暂无内容",
      emptyDescription: "地图内没有标记和文件夹"
    },
    topTabs: [
      { label: "地图工作台", active: true },
      { label: "数据报表", active: false }
    ],
    filters: ["文件夹", "颜色", "创建人", "更多"],
    tools: [
      { label: "批量导入", icon: "plus", isNew: true },
      { label: "批量导出", icon: "order" },
      { label: "标记位置", icon: "pin" },
      { label: "绘制线", icon: "route" },
      { label: "绘制区域", icon: "map" },
      { label: "绘制行政区", icon: "settings" },
      { label: "制作路线", icon: "route" },
      { label: "任务", icon: "check" },
      { label: "更多", icon: "more" }
    ],
    sideControls: [
      { label: "图层", icon: "map" },
      { label: "显示", icon: "chart" },
      { label: "全屏", icon: "plus" },
      { label: "圈选", icon: "settings" }
    ]
  };
}
