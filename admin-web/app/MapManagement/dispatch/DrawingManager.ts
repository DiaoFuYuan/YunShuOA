/**
 * DrawingManager.ts — 地图拖拽绘制多边形管理器
 *
 * 交互：
 * - 鼠标左键按住拖拽 → 自由画线，松开自动闭合
 * - 鼠标右键按住拖拽 → 平移地图（手动 pan）
 * - ESC 键 → 取消绘制
 *
 * 状态机: idle → drawing → confirming → idle
 */

import type { LatLngPoint } from "../core/MapTypes";
import type { OperatorKey } from "../wifi/OperatorFilter";
import type { WifiMarkerQuality } from "../wifi/WifiMarkers";
import type { DrawingTask } from "./TaskSelection";
import { pointInPolygon as isPointInPolygon } from "../core/MapGeometry";

/* ---------- 类型 ---------- */

export type DrawingState = "idle" | "drawing" | "confirming";

export type DrawingCallbacks = {
  onPolygonClosed: (polygon: LatLngPoint[]) => void;
  onCancel: () => void;
};

/* ---------- 常量 ---------- */

const LINE_COLOR = "rgba(26, 102, 255, 0.9)";
const LINE_WIDTH = 2;
const FILL_COLOR = "rgba(26, 102, 255, 0.15)";
const DASH_PATTERN: number[] = [8, 6];
const VERTEX_RADIUS = 4;
const VERTEX_COLOR = "#1a66ff";
// 任务圈层只用于说明派单范围；必须始终位于 WiFi 等点位图层之下。
const TASK_POLYGON_Z_INDEX = 60;
/** 采样间距（像素），两个采集点之间的最小距离 */
const SAMPLE_MIN_PX = 15;
/** 最少需要多少个顶点才能闭合 */
const MIN_VERTICES = 4;

const TASK_POLYGON_COLORS = [
  { fill: "rgba(26, 102, 255, 0.18)", stroke: "rgba(26, 102, 255, 0.6)" },
  { fill: "rgba(255, 77, 77, 0.18)", stroke: "rgba(255, 77, 77, 0.6)" },
  { fill: "rgba(32, 178, 107, 0.18)", stroke: "rgba(32, 178, 107, 0.6)" },
  { fill: "rgba(244, 122, 35, 0.18)", stroke: "rgba(244, 122, 35, 0.6)" },
  { fill: "rgba(153, 51, 255, 0.18)", stroke: "rgba(153, 51, 255, 0.6)" },
  { fill: "rgba(0, 180, 180, 0.18)", stroke: "rgba(0, 180, 180, 0.6)" },
];

// 运营商色系配置
const OPERATOR_COLOR_SCHEMES: Record<OperatorKey, { base: string; variations: string[] }> = {
  "电信": {
    base: "26, 102, 255",  // 蓝色系
    variations: ["rgba(26, 102, 255, {opacity})", "rgba(77, 143, 255, {opacity})", "rgba(128, 179, 255, {opacity})"],
  },
  "联通": {
    base: "255, 77, 77",   // 红色系
    variations: ["rgba(255, 77, 77, {opacity})", "rgba(255, 128, 128, {opacity})", "rgba(255, 179, 179, {opacity})"],
  },
};

// 质量等级透明度配置
const QUALITY_OPACITY_MAP: Record<WifiMarkerQuality, { fill: number; stroke: number }> = {
  "normal": { fill: 0.30, stroke: 0.60 },      // 正常：30% 透明度
  "single-poor": { fill: 0.20, stroke: 0.50 },  // 单差：20% 透明度
  "double-poor": { fill: 0.10, stroke: 0.40 },  // 双差：10% 透明度
};

type FilterConditions = {
  operators: OperatorKey[];
  qualities: WifiMarkerQuality[];
};

/* ==================================================================
 * DrawingManager
 * ================================================================== */

export class DrawingManager {
  private map: MapEngine.Map;
  private container: HTMLElement | null = null;
  private state: DrawingState = "idle";
  private callbacks: DrawingCallbacks;

  // 左键拖拽画线
  private isLeftDrawing = false;
  private vertices: MapEngine.LatLng[] = [];
  private vertexPixels: MapEngine.Point[] = [];
  private lastSamplePoint: MapEngine.Point | null = null;

  // 右键拖拽平移
  private isRightPanning = false;
  private panStartCenter: MapEngine.Point | null = null;   // 地图中心在容器中的像素
  private panStartMouse: MapEngine.Point | null = null;     // 鼠标起始像素

  // 图层
  private drawingSvg: SVGSVGElement | null = null;
  private drawingLine: SVGPolylineElement | null = null;
  private previewLine: SVGLineElement | null = null;
  private vertexGroup: SVGGElement | null = null;
  private polygon: MapEngine.MultiPolygon | null = null;

  // 事件清理
  private removeListeners: Array<() => void> = [];

  constructor(map: MapEngine.Map, callbacks: DrawingCallbacks) {
    this.map = map;
    this.callbacks = callbacks;
  }

  /* ================================================================
   * 公共 API
   * ================================================================ */

  startDrawing(): void {
    if (this.state !== "idle") return;
    this.state = "drawing";
    this.vertices = [];
    this.vertexPixels = [];
    this.isLeftDrawing = false;
    this.isRightPanning = false;
    this.setCursor("crosshair");
    this.bindEvents();
  }

  cancelDrawing(): void {
    this.isLeftDrawing = false;
    this.isRightPanning = false;
    this.cleanup();
    this.state = "idle";
    this.vertices = [];
    this.vertexPixels = [];
    this.lastSamplePoint = null;
    this.setCursor("");
    this.unbindEvents();
    this.callbacks.onCancel();
  }

  getState(): DrawingState {
    return this.state;
  }

  confirmPolygon(): LatLngPoint[] {
    const polygon = this.vertices.map((v) => ({ lat: v.lat, lng: v.lng }));
    this.cleanup();
    this.state = "idle";
    this.vertices = [];
    this.vertexPixels = [];
    this.lastSamplePoint = null;
    this.setCursor("");
    this.unbindEvents();
    return polygon;
  }

  clearConfirmPolygon(): void {
    if (this.polygon) {
      this.polygon.destroy();
      this.polygon = null;
    }
  }

  renderTaskPolygon(polygon: LatLngPoint[], colorIndex: number): MapEngine.MultiPolygon {
    return renderTaskPolygonOnMap(this.map, polygon, colorIndex);
  }

  destroy(): void {
    this.cleanup();
    this.unbindEvents();
    this.setCursor("");
  }

  /* ================================================================
   * 事件绑定
   * ================================================================ */

  private bindEvents(): void {
    this.container = this.map.getContainer();
    if (!this.container) return;

    const onMouseDown = this.handleMouseDown.bind(this);
    const onMouseMove = this.handleMouseMove.bind(this);
    const onMouseUp = this.handleMouseUp.bind(this);
    const onContextMenu = (e: Event) => e.preventDefault();
    const onKeyDown = this.handleKeyDown.bind(this);

    this.container.addEventListener("mousedown", onMouseDown);
    this.container.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    this.container.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onKeyDown);

    this.removeListeners = [
      () => this.container?.removeEventListener("mousedown", onMouseDown),
      () => this.container?.removeEventListener("mousemove", onMouseMove),
      () => window.removeEventListener("mouseup", onMouseUp),
      () => this.container?.removeEventListener("contextmenu", onContextMenu),
      () => document.removeEventListener("keydown", onKeyDown),
    ];
  }

  private unbindEvents(): void {
    for (const rm of this.removeListeners) rm();
    this.removeListeners = [];
  }

  /* ================================================================
   * 鼠标事件处理
   * ================================================================ */

  private handleMouseDown(e: MouseEvent): void {
    if (this.state !== "drawing") return;

    if (e.button === 0) {
      // 左键：开始画线
      e.preventDefault();
      e.stopPropagation();
      this.isLeftDrawing = true;
      this.vertices = [];
      this.vertexPixels = [];
      this.lastSamplePoint = null;
      this.clearDrawingElements();

      // 采集起点
      const pt = this.mouseToPoint(e);
      if (pt) {
        const latLng = this.map.unprojectFromContainer(pt);
        console.log(
          `[Drawing] 起点 容器像素(${pt.x.toFixed(0)}, ${pt.y.toFixed(0)}) → GCJ-02(${latLng.lat.toFixed(6)}, ${latLng.lng.toFixed(6)})`
        );
        this.vertices.push(latLng);
        this.vertexPixels.push(pt);
        this.lastSamplePoint = pt;
        this.renderDrawing();
      }
    } else if (e.button === 2) {
      // 右键：开始平移
      e.preventDefault();
      e.stopPropagation();
      this.isRightPanning = true;

      // 记录当前地图中心的像素坐标
      const center = this.map.getCenter();
      this.panStartCenter = this.map.projectToContainer(center);
      this.panStartMouse = this.mouseToPoint(e);
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.state !== "drawing") return;

    if (this.isLeftDrawing) {
      // 左键拖拽画线
      e.preventDefault();
      e.stopPropagation();

      const pt = this.mouseToPoint(e);
      if (!pt) return;

      // 采样间距控制
      if (this.lastSamplePoint) {
        const dx = pt.x - this.lastSamplePoint.x;
        const dy = pt.y - this.lastSamplePoint.y;
        if (Math.sqrt(dx * dx + dy * dy) < SAMPLE_MIN_PX) return;
      }

      const latLng = this.map.unprojectFromContainer(pt);
      this.vertices.push(latLng);
      this.vertexPixels.push(pt);
      this.lastSamplePoint = pt;
      this.renderDrawing();
    } else if (this.isRightPanning) {
      // 右键拖拽平移
      e.preventDefault();
      e.stopPropagation();

      if (!this.panStartCenter || !this.panStartMouse) return;
      const pt = this.mouseToPoint(e);
      if (!pt) return;

      const dx = this.panStartMouse.x - pt.x;
      const dy = this.panStartMouse.y - pt.y;

      const targetX = this.panStartCenter.x + dx;
      const targetY = this.panStartCenter.y + dy;

      const newCenter = this.map.unprojectFromContainer({ x: targetX, y: targetY });
      this.map.setCenter(newCenter);
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (this.state !== "drawing") return;

    if (e.button === 0 && this.isLeftDrawing) {
      // 左键松开：闭合多边形
      e.preventDefault();
      e.stopPropagation();
      this.isLeftDrawing = false;

      if (this.vertices.length >= MIN_VERTICES) {
        this.closePolygon();
      } else {
        // 点数不足，清除
        this.clearDrawingElements();
        this.vertices = [];
        this.vertexPixels = [];
        this.lastSamplePoint = null;
      }
    } else if (e.button === 2 && this.isRightPanning) {
      // 右键松开：停止平移
      e.preventDefault();
      e.stopPropagation();
      this.isRightPanning = false;
      this.panStartCenter = null;
      this.panStartMouse = null;
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.state !== "drawing") return;

    if (e.key === "Escape") {
      this.cancelDrawing();
      return;
    }

    // 方向键平移地图（绘制模式下鼠标被占用来画线，用键盘移动地图）
    const ARROW_STEP_PX = 60;
    const center = this.map.getCenter();
    const centerPt = this.map.projectToContainer(center);
    if (!centerPt) return;

    let dx = 0;
    let dy = 0;
    switch (e.key) {
      case "ArrowLeft":  dx = -ARROW_STEP_PX; break;
      case "ArrowRight": dx =  ARROW_STEP_PX; break;
      case "ArrowUp":    dy = -ARROW_STEP_PX; break;
      case "ArrowDown":  dy =  ARROW_STEP_PX; break;
      default: return; // 不是方向键，不拦截
    }

    e.preventDefault();
    e.stopPropagation();

    const newCenter = this.map.unprojectFromContainer({
      x: centerPt.x + dx,
      y: centerPt.y + dy,
    });
    this.map.setCenter(newCenter);
  }

  /* ================================================================
   * 渲染
   * ================================================================ */

  private renderDrawing(): void {
    if (this.vertexPixels.length === 0) {
      this.clearDrawingElements();
      return;
    }
    this.ensureDrawingOverlay();

    this.drawingLine?.setAttribute(
      "points",
      this.vertexPixels.map((point) => `${point.x},${point.y}`).join(" "),
    );

    if (this.previewLine) {
      const first = this.vertexPixels[0];
      const last = this.vertexPixels[this.vertexPixels.length - 1];
      this.previewLine.setAttribute("x1", String(last.x));
      this.previewLine.setAttribute("y1", String(last.y));
      this.previewLine.setAttribute("x2", String(first.x));
      this.previewLine.setAttribute("y2", String(first.y));
      this.previewLine.style.display = this.vertexPixels.length >= 3 ? "" : "none";
    }

    if (this.vertexGroup) {
      const step = Math.max(1, Math.floor(this.vertexPixels.length / 30));
      const indices = new Set<number>([0, this.vertexPixels.length - 1]);
      for (let index = step; index < this.vertexPixels.length - 1; index += step) indices.add(index);
      const circles = [...indices].map((index) => {
        const point = this.vertexPixels[index];
        const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        circle.setAttribute("cx", String(point.x));
        circle.setAttribute("cy", String(point.y));
        circle.setAttribute("r", String(VERTEX_RADIUS));
        circle.setAttribute("fill", VERTEX_COLOR);
        return circle;
      });
      this.vertexGroup.replaceChildren(...circles);
    }
  }

  private ensureDrawingOverlay(): void {
    if (this.drawingSvg || !this.container) return;
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.style.position = "absolute";
    svg.style.inset = "0";
    svg.style.width = "100%";
    svg.style.height = "100%";
    svg.style.overflow = "visible";
    svg.style.pointerEvents = "none";
    svg.style.zIndex = "999";

    const line = document.createElementNS(namespace, "polyline");
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", LINE_COLOR);
    line.setAttribute("stroke-width", String(LINE_WIDTH));
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("stroke-linejoin", "round");

    const preview = document.createElementNS(namespace, "line");
    preview.setAttribute("stroke", LINE_COLOR);
    preview.setAttribute("stroke-width", String(LINE_WIDTH));
    preview.setAttribute("stroke-linecap", "round");
    preview.setAttribute("stroke-dasharray", DASH_PATTERN.join(" "));
    preview.style.display = "none";

    const vertices = document.createElementNS(namespace, "g");
    svg.append(line, preview, vertices);
    this.container.appendChild(svg);
    this.drawingSvg = svg;
    this.drawingLine = line;
    this.previewLine = preview;
    this.vertexGroup = vertices;
  }

  private closePolygon(): void {
    if (this.vertices.length < MIN_VERTICES) return;

    this.clearDrawingElements();

    const path = this.vertices.map((v) => new MapEngine.LatLng(v.lat, v.lng));
    path.push(new MapEngine.LatLng(path[0].lat, path[0].lng));

    const polygon = this.vertices.map((v) => ({ lat: v.lat, lng: v.lng }));
    console.log(
      `[Drawing] 闭合多边形 顶点数=${polygon.length}`,
      `\n  首点: (${polygon[0].lat.toFixed(6)}, ${polygon[0].lng.toFixed(6)})`,
      `\n  尾点: (${polygon[polygon.length-1].lat.toFixed(6)}, ${polygon[polygon.length-1].lng.toFixed(6)})`,
      `\n  所有顶点:`, polygon.map(p => `(${p.lat.toFixed(6)},${p.lng.toFixed(6)})`).join(' → ')
    );

    this.polygon = new MapEngine.MultiPolygon({
      map: this.map,
      styles: {
        confirm: new MapEngine.PolygonStyle({
          color: FILL_COLOR,
          strokeColor: LINE_COLOR,
          strokeWidth: LINE_WIDTH,
          showBorder: true,
          zIndex: 55,
        }),
      },
      geometries: [{ id: "confirm-polygon", styleId: "confirm", paths: [path] }],
    });

    this.state = "confirming";
    this.callbacks.onPolygonClosed(polygon);
  }

  /* ================================================================
   * 清理
   * ================================================================ */

  private clearDrawingElements(): void {
    this.drawingSvg?.remove();
    this.drawingSvg = null;
    this.drawingLine = null;
    this.previewLine = null;
    this.vertexGroup = null;
  }

  private cleanup(): void {
    this.clearDrawingElements();
    if (this.polygon) { this.polygon.destroy(); this.polygon = null; }
  }

  /* ================================================================
   * 工具
   * ================================================================ */

  private setCursor(cursor: string): void {
    if (!this.container) this.container = this.map.getContainer();
    if (this.container) this.container.style.cursor = cursor;
  }

  /** 将 MouseEvent 转为容器内像素坐标 */
  private mouseToPoint(e: MouseEvent): MapEngine.Point | null {
    if (!this.container) return null;
    const rect = this.container.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }
}

/* ==================================================================
 * 独立渲染函数
 * ================================================================== */

/**
 * 根据筛选条件获取任务区多边形颜色
 * @param filterConditions 筛选条件
 * @param colorIndex 颜色索引（用于无筛选条件时的备用颜色）
 * @returns 包含填充和描边颜色的对象
 */
export function getTaskPolygonColor(
  filterConditions?: FilterConditions,
  colorIndex: number = 0,
): { fill: string; stroke: string } {
  // 如果没有筛选条件，使用默认的6色循环
  if (!filterConditions || filterConditions.operators.length === 0) {
    const fallback = TASK_POLYGON_COLORS[colorIndex % TASK_POLYGON_COLORS.length];
    return fallback;
  }

  // 根据运营商选择色系
  const operator = filterConditions.operators[0]; // 取第一个运营商
  const colorScheme = OPERATOR_COLOR_SCHEMES[operator];
  if (!colorScheme) {
    const fallback = TASK_POLYGON_COLORS[colorIndex % TASK_POLYGON_COLORS.length];
    return fallback;
  }

  // 根据质量等级选择透明度
  const quality = filterConditions.qualities[0] || "normal";
  const opacity = QUALITY_OPACITY_MAP[quality];

  // 选择色系中的变体（根据 colorIndex 循环）
  const variationIndex = colorIndex % colorScheme.variations.length;
  const fillTemplate = colorScheme.variations[variationIndex];

  // 替换透明度占位符
  const fill = fillTemplate.replace("{opacity}", opacity.fill.toString());
  const stroke = fillTemplate.replace("{opacity}", opacity.stroke.toString());

  return { fill, stroke };
}

/**
 * 计算多边形中心点
 */
function getPolygonCenter(polygon: LatLngPoint[]): LatLngPoint {
  if (polygon.length === 0) return { lat: 0, lng: 0 };

  let sumLat = 0;
  let sumLng = 0;
  for (const point of polygon) {
    sumLat += point.lat;
    sumLng += point.lng;
  }

  return {
    lat: sumLat / polygon.length,
    lng: sumLng / polygon.length,
  };
}

/**
 * 计算多边形最宽方向的角度（度）
 * 算法：遍历所有顶点对，找到距离最远的两个点，计算其角度
 * 高德地图的 angle 属性：文字旋转角度，单位度，顺时针方向，0度为水平
 */
function getPolygonWidestAngle(polygon: LatLngPoint[]): number {
  if (polygon.length < 2) return 0;

  let maxDistance = 0;
  let bestAngle = 0;

  // 遍历所有顶点对，找到距离最远的两个点
  for (let i = 0; i < polygon.length; i++) {
    for (let j = i + 1; j < polygon.length; j++) {
      const p1 = polygon[i];
      const p2 = polygon[j];
      // 使用屏幕坐标系：x = lng（水平），y = lat（垂直）
      // 注意：lat 增大表示向北（向上），但屏幕坐标 y 增大表示向下
      const dx = p2.lng - p1.lng;
      const dy = p1.lat - p2.lat; // 翻转 y 轴，因为屏幕坐标 y 向下
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > maxDistance) {
        maxDistance = distance;
        // 计算从水平方向顺时针旋转的角度
        // atan2(dy, dx) 返回的是从 x 轴正方向逆时针旋转的角度（弧度）
        // 高德地图的 angle 是顺时针方向，所以取负值
        const angleRad = Math.atan2(dy, dx);
        bestAngle = -(angleRad * 180) / Math.PI;
        console.log(`[getPolygonWidestAngle] p1: (${p1.lat}, ${p1.lng}), p2: (${p2.lat}, ${p2.lng})`);
        console.log(`[getPolygonWidestAngle] dx: ${dx}, dy: ${dy}, distance: ${distance}, angleRad: ${angleRad}, bestAngle: ${bestAngle}`);
      }
    }
  }

  console.log(`[getPolygonWidestAngle] final bestAngle: ${bestAngle}`);

  return bestAngle;
}

/**
 * 判断任务状态：如果所有点位都完成了蓄水、弃降或现场办结，则显示"已完成"
 */
function getTaskDisplayStatus(task: DrawingTask): string {
  // 如果任务状态已经是"已完结"或"已完成"，直接返回
  if (["已完结", "已完成", "完结", "完成"].includes(task.status)) {
    return "已完成";
  }

  // 如果没有点位信息，默认显示"进行中"
  if (!task.pointCoords || task.pointCoords.length === 0) {
    return "进行中";
  }

  // TODO: 这里需要根据实际的点位状态判断
  // 目前简化处理：如果任务状态是"任务进行中"，则显示"进行中"
  // 实际应该检查所有点位的 task_status 字段
  if (task.status === "任务进行中") {
    return "进行中";
  }

  return "进行中";
}

// 任务区状态颜色配置
const TASK_STATUS_COLORS = {
  "进行中": {
    fill: "rgba(255, 255, 0, 0.3)",    // 淡黄色填充
    stroke: "rgba(255, 200, 0, 0.7)",   // 黄色边框
  },
  "已完成": {
    fill: "rgba(0, 255, 0, 0.3)",       // 淡绿色填充
    stroke: "rgba(0, 200, 0, 0.7)",     // 绿色边框
  },
};

export function renderTaskPolygonOnMap(
  map: MapEngine.Map,
  polygon: LatLngPoint[],
  colorIndex: number,
  filterConditions?: FilterConditions,
  task?: DrawingTask,
): MapEngine.MultiPolygon {
  // 根据任务状态选择颜色
  let color;
  if (task) {
    const status = getTaskDisplayStatus(task);
    color = TASK_STATUS_COLORS[status as keyof typeof TASK_STATUS_COLORS] || TASK_STATUS_COLORS["进行中"];
  } else {
    color = getTaskPolygonColor(filterConditions, colorIndex);
  }

  if (!polygon || polygon.length === 0) {
    console.warn("[renderTaskPolygonOnMap] 跳过多边形渲染：polygon 为空");
    return new MapEngine.MultiPolygon({
      map,
      styles: {},
      geometries: [],
    });
  }

  const path = polygon.map((p) => new MapEngine.LatLng(p.lat, p.lng));
  path.push(new MapEngine.LatLng(path[0].lat, path[0].lng));

  return new MapEngine.MultiPolygon({
    map,
    styles: {
      task: new MapEngine.PolygonStyle({
        color: color.fill,
        strokeColor: color.stroke,
        strokeWidth: 2,
        showBorder: true,
        zIndex: TASK_POLYGON_Z_INDEX,
      }),
    },
    geometries: [{ id: `task-poly-${colorIndex}-${Date.now()}`, styleId: "task", paths: [path] }],
  });
}

/**
 * 渲染任务区文字标签
 * 文字大小随地图缩放变化，使用 offset 避免覆盖图标
 */
export function renderTaskLabelOnMap(
  map: MapEngine.Map,
  polygon: LatLngPoint[],
  task: DrawingTask,
  zoomLevel: number = 15,
): MapEngine.MultiLabel | null {
  if (polygon.length < 3) return null;

  const center = getPolygonCenter(polygon);
  const angle = getPolygonWidestAngle(polygon);
  const statusText = getTaskDisplayStatus(task);

  console.log(`[renderTaskLabelOnMap] task: ${task.name}, angle: ${angle}, center: (${center.lat}, ${center.lng})`);

  // 字体颜色：黑灰色
  const textColor = "#333333";

  // 根据缩放级别计算字体大小
  // 缩放级别越大，字体越大；缩放级别越小，字体越小
  const baseSize = 10;
  const zoomFactor = Math.max(0.5, Math.min(2, (zoomLevel - 10) / 5));
  const fontSize = Math.round(baseSize * zoomFactor);

  // 只显示状态文字
  const labelContent = statusText;

  return new MapEngine.MultiLabel({
    map,
    styles: {
      taskLabel: new MapEngine.LabelStyle({
        color: textColor,
        size: fontSize,
        offset: { x: 0, y: 0 },
        angle: angle,
        alignment: "center",
        verticalAlignment: "middle",
      }),
    },
    geometries: [
      {
        id: `task-label-${task.id}`,
        styleId: "taskLabel",
        position: new MapEngine.LatLng(center.lat, center.lng),
        content: labelContent,
      },
    ],
    zooms: [10, 20], // 只在缩放级别 10-20 之间显示
    collision: true, // 启用碰撞检测，避免文字重叠
  });
}

/* ==================================================================
 * Ray-casting 点包含算法
 * ================================================================== */

export function pointInPolygon(point: LatLngPoint, polygon: LatLngPoint[]): boolean {
  return isPointInPolygon(point, polygon);
}

export function countPointsInPolygon(
  rows: { latitude: number; longitude: number }[],
  polygon: LatLngPoint[],
): number {
  if (polygon.length < 3 || rows.length === 0) return 0;
  let count = 0;
  for (const row of rows) {
    if (pointInPolygon({ lat: row.latitude, lng: row.longitude }, polygon)) count++;
  }
  return count;
}
