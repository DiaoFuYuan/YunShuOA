import { MapFrameBudget } from "./MapFrameBudget";

type AmapRuntime = Record<string, any>;
type AmapEvent = Record<string, any>;

// 点位是地图操作的主要对象，必须高于任务圈选、服务区等业务覆盖物。
// 三种点位渲染模式共享这个值，避免缩放切换模式后又被圈层遮住。
const POINT_LAYER_Z_INDEX = 200;

function resolveMarkerImageUrl(src: string): string {
  if (/^(?:data:|blob:|https?:|\/\/)/i.test(src)) return src;

  const pageUrl = globalThis.location?.href;
  if (!pageUrl) return src;

  try {
    // Vite's public files live below BASE_URL in production. AMap's image
    // loader is also more reliable when it receives an absolute URL.
    if (src.startsWith("/svg/")) {
      const appBaseUrl = new URL(import.meta.env.BASE_URL || "/", pageUrl);
      return new URL(src.slice(1), appBaseUrl).href;
    }
    return new URL(src, pageUrl).href;
  } catch {
    return src;
  }
}

function toAmapPosition(point: { lat: number; lng: number }): [number, number] {
  return [point.lng, point.lat];
}

function readAmapLatLng(value: any): LatLng {
  const lng = typeof value?.getLng === "function" ? value.getLng() : value?.lng;
  const lat = typeof value?.getLat === "function" ? value.getLat() : value?.lat;
  return new LatLng(Number(lat), Number(lng));
}

function readAmapPixel(value: any): Point {
  const x = typeof value?.getX === "function" ? value.getX() : value?.x;
  const y = typeof value?.getY === "function" ? value.getY() : value?.y;
  return { x: Number(x), y: Number(y) };
}

class LatLng {
  constructor(public lat: number, public lng: number) {}
}

class LatLngBounds {
  private points: LatLng[] = [];

  extend(point: LatLng): void {
    this.points.push(point);
  }

  getCenter(): LatLng {
    const extents = this.getExtents();
    return new LatLng(
      (extents.minLat + extents.maxLat) / 2,
      (extents.minLng + extents.maxLng) / 2,
    );
  }

  getExtents() {
    if (this.points.length === 0) {
      return { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0 };
    }
    return this.points.reduce(
      (bounds, point) => ({
        minLat: Math.min(bounds.minLat, point.lat),
        maxLat: Math.max(bounds.maxLat, point.lat),
        minLng: Math.min(bounds.minLng, point.lng),
        maxLng: Math.max(bounds.maxLng, point.lng),
      }),
      {
        minLat: Number.POSITIVE_INFINITY,
        maxLat: Number.NEGATIVE_INFINITY,
        minLng: Number.POSITIVE_INFINITY,
        maxLng: Number.NEGATIVE_INFINITY,
      },
    );
  }
}

type Point = { x: number; y: number };

class MapAdapter {
  readonly rawMap: any;
  private listeners: Array<{ event: string; callback: (...args: any[]) => void }> = [];
  private destroyed = false;
  private lastZoom: number;
  private lastCenter: LatLng;
  private frameRequest: number | null = null;
  private reducedMotion = false;

  constructor(
    private readonly amap: AmapRuntime,
    private readonly container: HTMLElement,
    options: MapEngine.MapOptions,
  ) {
    this.lastZoom = options.zoom;
    this.lastCenter = new LatLng(options.center.lat, options.center.lng);
    this.rawMap = new amap.Map(container, {
      center: toAmapPosition(options.center),
      layers: [
        new amap.TileLayer.Satellite(),
        new amap.TileLayer.RoadNet(),
      ],
      zoom: options.zoom,
      viewMode: "2D",
      mapStyle: options.mapStyleId || undefined,
      dragEnable: options.draggable,
      scrollWheel: options.scrollwheel,
      animateEnable: true,
      resizeEnable: true,
    });
    const budget = new MapFrameBudget();
    const active = new Set<string>();
    let previousFrame = 0;
    const sample = (time: number) => {
      this.frameRequest = null;
      if (this.destroyed || active.size === 0 || this.reducedMotion) return;
      if (typeof document !== "undefined" && document.hidden) { previousFrame = 0; }
      else {
        if (previousFrame && budget.sample(time - previousFrame)) {
          this.reducedMotion = true;
          this.rawMap.setStatus({ animateEnable: false, jogEnable: false });
          return;
        }
        previousFrame = time;
      }
      this.frameRequest = requestAnimationFrame(sample);
    };
    for (const interaction of ["move", "zoom"] as const) {
      this.on(interaction === "move" ? "movestart" : "zoomstart", () => {
        active.add(interaction);
        if (this.frameRequest === null && !this.reducedMotion && typeof requestAnimationFrame !== "undefined") {
          previousFrame = 0;
          this.frameRequest = requestAnimationFrame(sample);
        }
      });
      this.on(interaction === "move" ? "moveend" : "zoomend", () => {
        active.delete(interaction);
        if (active.size === 0 && this.frameRequest !== null) {
          cancelAnimationFrame(this.frameRequest);
          this.frameRequest = null;
        }
      });
    }
  }

  /** 地图实例是否已销毁。销毁后的 AMap 原生实例调用任何方法都会抛错。 */
  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
    for (const listener of this.listeners) {
      this.rawMap.off(listener.event, listener.callback);
    }
    this.listeners = [];
    this.rawMap.destroy();
  }

  setCenter(center: LatLng): void {
    this.lastCenter = center;
    if (this.destroyed) return;
    this.rawMap.setCenter(toAmapPosition(center), this.reducedMotion);
  }

  setZoom(zoom: number): void {
    this.lastZoom = zoom;
    if (this.destroyed) return;
    this.rawMap.setZoom(zoom, this.reducedMotion);
  }

  getCenter(): LatLng {
    if (this.destroyed) return this.lastCenter;
    return readAmapLatLng(this.rawMap.getCenter());
  }

  getZoom(): number {
    // AMap 原生 getZoom 内部直接读 this._view.getOptions()，destroy 会删除
    // _view，继续调用将抛 "Cannot read properties of undefined (reading
    // 'getOptions')"。已销毁实例降级返回最后已知缩放级别。
    if (this.destroyed) return this.lastZoom;
    return Number(this.rawMap.getZoom());
  }

  getBounds() {
    if (this.destroyed) {
      const center = this.lastCenter;
      return {
        getSouthWest: () => center,
        getNorthEast: () => center,
      };
    }
    const bounds = this.rawMap.getBounds();
    return {
      getSouthWest: () => readAmapLatLng(bounds.getSouthWest()),
      getNorthEast: () => readAmapLatLng(bounds.getNorthEast()),
    };
  }

  fitBounds(bounds: LatLngBounds, options?: { padding?: number }): void {
    if (this.destroyed) return;
    const { minLat, maxLat, minLng, maxLng } = bounds.getExtents();
    const padding = options?.padding ?? 0;
    const amapBounds = new this.amap.Bounds([minLng, minLat], [maxLng, maxLat]);
    this.rawMap.setBounds(amapBounds, false, [padding, padding, padding, padding]);
  }

  projectToContainer(latLng: LatLng): Point {
    if (this.destroyed) return { x: 0, y: 0 };
    return readAmapPixel(this.rawMap.lngLatToContainer(toAmapPosition(latLng)));
  }

  unprojectFromContainer(point: Point): LatLng {
    if (this.destroyed) return this.lastCenter;
    return readAmapLatLng(this.rawMap.containerToLngLat(new this.amap.Pixel(point.x, point.y)));
  }

  panBy(x: number, y: number): void {
    if (this.destroyed) return;
    this.rawMap.panBy(x, y);
  }

  getContainer(): HTMLElement {
    return this.container;
  }

  on(
    event: "click" | "zoomstart" | "zoom" | "movestart" | "move" | "zoomend" | "moveend",
    callback: (...args: any[]) => void,
  ): void {
    if (this.destroyed) return;
    const amapEvent = event === "zoom"
      ? "zoomchange"
      : event === "move"
        ? "mapmove"
        : event;
    const wrapped = event === "click"
      ? (rawEvent: AmapEvent) => {
          const latLng = readAmapLatLng(rawEvent.lnglat);
          const point = rawEvent.pixel
            ? readAmapPixel(rawEvent.pixel)
            : this.projectToContainer(latLng);
          callback({
            latLng,
            point,
            originalEvent: rawEvent.originEvent ?? rawEvent.originalEvent,
          });
        }
      : callback;
    this.rawMap.on(amapEvent, wrapped);
    this.listeners.push({ event: amapEvent, callback: wrapped });
  }
}

class MarkerStyle {
  constructor(readonly options: MapEngine.MarkerStyleOptions) {}
}

class LabelStyle {
  constructor(readonly options: MapEngine.LabelStyleOptions) {}
}

class PolygonStyle {
  constructor(readonly options: MapEngine.PolygonStyleOptions) {}
}

class PolylineStyle {
  constructor(readonly options: MapEngine.PolylineStyleOptions) {}
}

type MarkerEventRegistration = {
  event: "click" | "hover" | "mousemove" | "mouseover" | "mouseout";
  callback: (event: MapEngine.MultiMarkerEvent) => void;
};

type SvgMarker = {
  raw: SVGGElement;
  geometry: MapEngine.MarkerGeometry;
  anchor: { x: number; y: number };
  amapPosition: any;
  lastX: number;
  lastY: number;
};

class MultiMarker {
  private layer: any;
  private svgRoot: SVGSVGElement;
  private markers: SvgMarker[] = [];
  private registrations: MarkerEventRegistration[] = [];
  private map: MapAdapter | null;
  private svgWidth = -1;
  private svgHeight = -1;

  constructor(
    private readonly amap: AmapRuntime,
    private readonly styles: Record<string, MarkerStyle>,
    options: MapEngine.MultiMarkerOptions,
  ) {
    this.map = options.map as unknown as MapAdapter;
    this.svgRoot = this.createSvgRoot();
    this.layer = this.createLayer();
    this.setGeometries(options.geometries);
    this.attachLayer();
  }

  destroy(): void {
    this.detachLayer();
    this.clearMarkers();
    this.registrations = [];
  }

  setMap(map: MapEngine.Map | null): void {
    this.detachLayer();
    this.map = map as unknown as MapAdapter | null;
    this.attachLayer();
  }

  setGeometries(geometries: MapEngine.MarkerGeometry[]): void {
    this.clearMarkers();
    this.markers = geometries.map((geometry) => ({
      ...this.createMarker(geometry),
      geometry,
      amapPosition: new this.amap.LngLat(geometry.position.lng, geometry.position.lat),
      lastX: Number.NaN,
      lastY: Number.NaN,
    }));
    this.svgRoot.replaceChildren(...this.markers.map((item) => item.raw));
    this.bindRegistrations();
    this.renderLayer();
  }

  on(event: MarkerEventRegistration["event"], callback: MarkerEventRegistration["callback"]): void {
    this.registrations.push({ event, callback });
    this.bindRegistration({ event, callback });
  }

  private createLayer(): any {
    const layer = new this.amap.CustomLayer(this.svgRoot, {
      zIndex: POINT_LAYER_Z_INDEX,
      alwaysRender: true,
    });
    layer.render = () => this.renderLayer();
    return layer;
  }

  private createSvgRoot(): SVGSVGElement {
    const root = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    root.style.pointerEvents = "none";
    root.style.overflow = "visible";
    return root;
  }

  private createMarker(
    geometry: MapEngine.MarkerGeometry,
  ): Pick<SvgMarker, "raw" | "anchor"> {
    const style = this.styles[geometry.styleId]?.options;
    const width = style?.width ?? 20;
    const height = style?.height ?? 20;
    const anchor = style?.anchor ?? { x: width / 2, y: height };
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.dataset.markerId = geometry.id;
    group.style.pointerEvents = "auto";
    group.style.cursor = "pointer";

    if (style?.src) {
      const imageUrl = resolveMarkerImageUrl(style.src);
      const image = document.createElementNS("http://www.w3.org/2000/svg", "image");
      image.setAttribute("href", imageUrl);
      image.setAttributeNS("http://www.w3.org/1999/xlink", "href", imageUrl);
      image.setAttribute("width", String(width));
      image.setAttribute("height", String(height));
      image.setAttribute("preserveAspectRatio", "xMidYMid meet");
      image.style.pointerEvents = "none";
      group.appendChild(image);
    } else {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", String(width / 2));
      circle.setAttribute("cy", String(height / 2));
      circle.setAttribute("r", String(Math.max(Math.min(width, height) / 2 - 2, 1)));
      circle.setAttribute("fill", style?.color ?? "#1a66ff");
      circle.setAttribute("stroke", "#ffffff");
      circle.setAttribute("stroke-width", "2");
      circle.style.pointerEvents = "none";
      group.appendChild(circle);
    }

    return { raw: group, anchor };
  }

  private bindRegistrations(): void {
    for (const registration of this.registrations) this.bindRegistration(registration);
  }

  private bindRegistration(registration: MarkerEventRegistration): void {
    const amapEvent = registration.event === "hover" ? "mousemove" : registration.event;
    for (const item of this.markers) {
      item.raw.addEventListener(amapEvent, (rawEvent: Event) => {
        const latLng = item.geometry.position;
        const point = this.map?.projectToContainer(latLng) ?? { x: 0, y: 0 };
        registration.callback({
          type: registration.event,
          latLng,
          point,
          geometry: item.geometry,
          originalEvent: rawEvent as MouseEvent,
        });
      });
    }
  }

  private renderLayer(): void {
    if (!this.map || this.map.isDestroyed()) return;
    const size = this.map.rawMap.getSize?.();
    const width = typeof size?.getWidth === "function" ? size.getWidth() : size?.width;
    const height = typeof size?.getHeight === "function" ? size.getHeight() : size?.height;
    if (Number.isFinite(width) && width !== this.svgWidth) {
      this.svgRoot.setAttribute("width", String(width));
      this.svgWidth = width;
    }
    if (Number.isFinite(height) && height !== this.svgHeight) {
      this.svgRoot.setAttribute("height", String(height));
      this.svgHeight = height;
    }

    for (const marker of this.markers) {
      const rawPoint = this.map.rawMap.lngLatToContainer(marker.amapPosition);
      const rawX = typeof rawPoint?.getX === "function" ? rawPoint.getX() : rawPoint?.x;
      const rawY = typeof rawPoint?.getY === "function" ? rawPoint.getY() : rawPoint?.y;
      const x = Math.round((Number(rawX) - marker.anchor.x) * 100) / 100;
      const y = Math.round((Number(rawY) - marker.anchor.y) * 100) / 100;
      if (x !== marker.lastX || y !== marker.lastY) {
        marker.raw.setAttribute("transform", `translate(${x} ${y})`);
        marker.lastX = x;
        marker.lastY = y;
      }
    }
  }

  private attachLayer(): void {
    if (this.map && !this.map.isDestroyed()) {
      this.map.rawMap.add(this.layer);
      this.renderLayer();
    }
  }

  private detachLayer(): void {
    if (this.map && !this.map.isDestroyed()) this.map.rawMap.remove(this.layer);
  }

  private clearMarkers(): void {
    this.svgRoot.replaceChildren();
    this.markers = [];
  }
}

type MassMarkerRegistration = {
  callback: (event: MapEngine.MultiMarkerEvent) => void;
  rawCallback: (event: AmapEvent) => void;
};

type AmapMassMarkerData = {
  lnglat: [number, number];
  name: string;
  style: number;
  geometry: MapEngine.MarkerGeometry;
};

/**
 * 高德 MassMarks 原生海量点图层。
 *
 * 与 LabelMarkerLayer 不同，这里只创建一个图层和一个图层级点击监听，
 * 不为每条 WiFi 数据实例化 LabelMarker，也不在缩放动画帧中逐点投影。
 */
class MassMarker {
  private readonly layer: any;
  private readonly styleIndexById = new Map<string, number>();
  private registrations: MassMarkerRegistration[] = [];
  private map: MapAdapter | null;

  constructor(
    private readonly amap: AmapRuntime,
    styles: Record<string, MarkerStyle>,
    options: MapEngine.MultiMarkerOptions,
  ) {
    this.map = options.map as unknown as MapAdapter;
    const rawStyles = Object.entries(styles).map(([styleId, style], index) => {
      this.styleIndexById.set(styleId, index);
      const width = style.options.width ?? 20;
      const height = style.options.height ?? 20;
      const anchor = style.options.anchor ?? { x: width / 2, y: height };
      return {
        url: resolveMarkerImageUrl(style.options.src ?? ""),
        size: new amap.Size(width, height),
        anchor: new amap.Pixel(anchor.x, anchor.y),
        zIndex: index + 1,
      };
    });
    this.layer = new amap.MassMarks([], {
      zooms: [3, 20],
      zIndex: POINT_LAYER_Z_INDEX,
      opacity: 1,
      cursor: "pointer",
      style: rawStyles,
    });
    this.setGeometries(options.geometries);
    this.attachLayer();
  }

  destroy(): void {
    for (const registration of this.registrations) {
      this.layer.off?.("click", registration.rawCallback);
    }
    this.registrations = [];
    this.layer.setData([]);
    this.setMap(null);
  }

  setMap(map: MapEngine.Map | null): void {
    this.map = map as unknown as MapAdapter | null;
    this.layer.setMap(this.map && !this.map.isDestroyed() ? this.map.rawMap : null);
  }

  setVisible(visible: boolean): void {
    if (visible) this.layer.show();
    else this.layer.hide();
  }

  setGeometries(geometries: MapEngine.MarkerGeometry[]): void {
    const data: AmapMassMarkerData[] = geometries.map((geometry) => ({
      lnglat: toAmapPosition(geometry.position),
      name: geometry.id,
      style: this.styleIndexById.get(geometry.styleId) ?? 0,
      geometry,
    }));
    this.layer.setData(data);
  }

  on(event: "click", callback: (event: MapEngine.MultiMarkerEvent) => void): void {
    if (event !== "click") return;
    const rawCallback = (rawEvent: AmapEvent) => {
      const geometry = rawEvent?.data?.geometry as MapEngine.MarkerGeometry | undefined;
      if (!geometry) return;
      const latLng = geometry.position;
      callback({
        type: "click",
        latLng,
        point: this.map?.projectToContainer(latLng) ?? { x: 0, y: 0 },
        geometry,
        originalEvent: rawEvent.originEvent ?? rawEvent.originalEvent ?? rawEvent,
      });
    };
    this.registrations.push({ callback, rawCallback });
    this.layer.on("click", rawCallback);
  }

  private attachLayer(): void {
    this.layer.setMap(this.map && !this.map.isDestroyed() ? this.map.rawMap : null);
  }
}

type LabelMarkerRegistration = {
  callback: (event: MapEngine.MultiMarkerEvent) => void;
};

// 高德 LabelsLayer + LabelMarker 批量矢量图层，承载海量 WiFi 点位。
class LabelMarkerLayer {
  private readonly layer: any;
  private markers: Array<{ raw: any; geometry: MapEngine.MarkerGeometry }> = [];
  private registrations: LabelMarkerRegistration[] = [];
  private map: MapAdapter | null;

  constructor(
    private readonly amap: AmapRuntime,
    private readonly styles: Record<string, MarkerStyle>,
    options: MapEngine.MultiMarkerOptions,
  ) {
    this.map = options.map as unknown as MapAdapter;
    this.layer = new amap.LabelsLayer({
      zooms: [3, 20],
      zIndex: POINT_LAYER_Z_INDEX,
      collision: false,
      allowCollision: true,
      animation: false,
      cursor: "pointer",
    });
    this.setGeometries(options.geometries);
    this.attachLayer();
  }

  destroy(): void {
    this.clearMarkers();
    this.registrations = [];
    this.setMap(null);
  }

  setMap(map: MapEngine.Map | null): void {
    this.detachLayer();
    this.map = map as unknown as MapAdapter | null;
    this.attachLayer();
  }

  setGeometries(geometries: MapEngine.MarkerGeometry[]): void {
    this.clearMarkers();
    this.addGeometries(geometries);
  }

  addGeometries(geometries: MapEngine.MarkerGeometry[]): void {
    if (this.map?.isDestroyed()) return;
    const addedMarkers = geometries.map((geometry) => {
      const style = this.styles[geometry.styleId]?.options;
      const width = style?.width ?? 20;
      const height = style?.height ?? 20;
      const raw = new this.amap.LabelMarker({
        name: geometry.id,
        position: toAmapPosition(geometry.position),
        rank: 1,
        zIndex: POINT_LAYER_Z_INDEX,
        icon: {
          type: "image",
          image: resolveMarkerImageUrl(style?.src ?? ""),
          size: [width, height],
          anchor: "bottom-center",
          retina: true,
        },
      });
      return { raw, geometry };
    });
    this.bindRegistrations(addedMarkers);
    this.markers.push(...addedMarkers);
    if (addedMarkers.length > 0) {
      this.layer.add(addedMarkers.map((item) => item.raw));
    }
  }

  on(event: "click", callback: (event: MapEngine.MultiMarkerEvent) => void): void {
    if (event !== "click") return;
    const registration = { callback };
    this.registrations.push(registration);
    this.bindRegistration(registration);
  }

  private attachLayer(): void {
    if (this.map && !this.map.isDestroyed()) this.map.rawMap.add(this.layer);
  }

  private detachLayer(): void {
    if (this.map && !this.map.isDestroyed()) this.map.rawMap.remove(this.layer);
  }

  private clearMarkers(): void {
    if (this.markers.length > 0) {
      this.layer.remove(this.markers.map((item) => item.raw));
    }
    this.markers = [];
  }

  private bindRegistrations(
    markers: Array<{ raw: any; geometry: MapEngine.MarkerGeometry }> = this.markers,
  ): void {
    for (const registration of this.registrations) {
      this.bindRegistration(registration, markers);
    }
  }

  private bindRegistration(
    registration: LabelMarkerRegistration,
    markers: Array<{ raw: any; geometry: MapEngine.MarkerGeometry }> = this.markers,
  ): void {
    for (const item of markers) {
      item.raw.on("click", (rawEvent: AmapEvent) => {
        const latLng = item.geometry.position;
        registration.callback({
          type: "click",
          latLng,
          point: this.map?.projectToContainer(latLng) ?? { x: 0, y: 0 },
          geometry: item.geometry,
          originalEvent: rawEvent.originEvent ?? rawEvent.originalEvent ?? rawEvent,
        });
      });
    }
  }
}

class MultiLabel {
  private layer: any;
  private markers: any[] = [];
  private map: MapAdapter | null;

  constructor(
    private readonly amap: AmapRuntime,
    private readonly styles: Record<string, LabelStyle>,
    options: MapEngine.MultiLabelOptions,
  ) {
    this.map = options.map as unknown as MapAdapter;
    this.layer = new amap.LabelsLayer({
      zooms: options.zooms ?? [3, 20],
      zIndex: 121,
      collision: options.collision ?? false,
      allowCollision: options.allowCollision ?? true,
    });
    this.setGeometries(options.geometries);
    this.attachLayer();
  }

  destroy(): void {
    this.detachLayer();
    this.clearMarkers();
  }

  setMap(map: MapEngine.Map | null): void {
    this.detachLayer();
    this.map = map as unknown as MapAdapter | null;
    this.attachLayer();
  }

  setGeometries(geometries: MapEngine.LabelGeometry[]): void {
    this.clearMarkers();
    this.markers = geometries.map((geometry) => {
      const style = this.styles[geometry.styleId]?.options ?? {};
      return new this.amap.LabelMarker({
        name: geometry.id,
        position: toAmapPosition(geometry.position),
        rank: 1,
        zIndex: 121,
        text: {
          content: geometry.content,
          direction: "bottom",
          offset: [style.offset?.x ?? 0, style.offset?.y ?? 0],
          style: {
            fontSize: style.size ?? 10,
            fillColor: style.color ?? "#102a43",
            strokeColor: "#ffffff",
            strokeWidth: 2,
          },
        },
      });
    });
    if (this.markers.length > 0) this.layer.add(this.markers);
  }

  private attachLayer(): void {
    if (this.map && !this.map.isDestroyed()) this.map.rawMap.add(this.layer);
  }

  private detachLayer(): void {
    if (this.map && !this.map.isDestroyed()) this.map.rawMap.remove(this.layer);
  }

  private clearMarkers(): void {
    if (this.markers.length > 0) this.layer.remove(this.markers);
    this.markers = [];
  }
}

type CssColor = { color: string; opacity: number };

function parseCssColor(value: string | undefined, fallback: string): CssColor {
  if (!value) return { color: fallback, opacity: 1 };
  const rgba = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!rgba) return { color: value, opacity: 1 };
  return {
    color: `rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})`,
    opacity: rgba[4] === undefined ? 1 : Number(rgba[4]),
  };
}

class MultiPolygon {
  private overlays: Array<{ raw: any; geometry: MapEngine.PolygonGeometry }> = [];
  private registrations: Array<(event: MapEngine.MultiPolygonEvent) => void> = [];
  private map: MapAdapter | null;

  constructor(
    private readonly amap: AmapRuntime,
    private readonly styles: Record<string, PolygonStyle>,
    options: MapEngine.MultiPolygonOptions,
  ) {
    this.map = options.map as unknown as MapAdapter;
    this.setGeometries(options.geometries ?? []);
  }

  destroy(): void {
    this.setMap(null);
    this.overlays = [];
    this.registrations = [];
  }

  setMap(map: MapEngine.Map | null): void {
    this.map = map as unknown as MapAdapter | null;
    const rawMap = this.map && !this.map.isDestroyed() ? this.map.rawMap : null;
    for (const overlay of this.overlays) {
      overlay.raw.setMap(rawMap);
    }
  }

  setGeometries(geometries: MapEngine.PolygonGeometry[]): void {
    for (const overlay of this.overlays) overlay.raw.setMap(null);
    this.overlays = geometries.map((geometry) => this.createOverlay(geometry));
    this.bindRegistrations();
  }

  add(geometries: MapEngine.PolygonGeometry | MapEngine.PolygonGeometry[]): void {
    const items = Array.isArray(geometries) ? geometries : [geometries];
    const created = items.map((geometry) => this.createOverlay(geometry));
    this.overlays.push(...created);
    this.bindRegistrations(created);
  }

  remove(ids: string | string[]): void {
    const targetIds = new Set(Array.isArray(ids) ? ids : [ids]);
    for (const overlay of this.overlays) {
      if (targetIds.has(overlay.geometry.id)) overlay.raw.setMap(null);
    }
    this.overlays = this.overlays.filter((overlay) => !targetIds.has(overlay.geometry.id));
  }

  on(event: "click", callback: (event: MapEngine.MultiPolygonEvent) => void): void {
    if (event !== "click") return;
    this.registrations.push(callback);
    this.bindRegistration(callback);
  }

  private createOverlay(geometry: MapEngine.PolygonGeometry) {
    const style = this.styles[geometry.styleId]?.options ?? {};
    const fill = parseCssColor(style.color, "#1a66ff");
    const stroke = parseCssColor(style.strokeColor, "#1a66ff");
    const paths = geometry.paths.map((path) => path.map(toAmapPosition));
    const raw = new this.amap.Polygon({
      path: paths.length === 1 ? paths[0] : paths,
      fillColor: fill.color,
      fillOpacity: fill.opacity,
      strokeColor: stroke.color,
      strokeOpacity: style.showBorder === false ? 0 : stroke.opacity,
      strokeWeight: style.showBorder === false ? 0 : style.strokeWidth ?? 1,
      strokeStyle: style.strokeDashArray?.length ? "dashed" : "solid",
      zIndex: style.zIndex ?? 50,
      bubble: true,
      map: this.map && !this.map.isDestroyed() ? this.map.rawMap : undefined,
    });
    return { raw, geometry };
  }

  private bindRegistrations(overlays = this.overlays): void {
    for (const callback of this.registrations) this.bindRegistration(callback, overlays);
  }

  private bindRegistration(
    callback: (event: MapEngine.MultiPolygonEvent) => void,
    overlays = this.overlays,
  ): void {
    for (const overlay of overlays) {
      overlay.raw.on("click", (rawEvent: AmapEvent) => {
        const latLng = readAmapLatLng(rawEvent.lnglat);
        callback({
          type: "click",
          latLng,
          point: rawEvent.pixel ? readAmapPixel(rawEvent.pixel) : this.map?.projectToContainer(latLng) ?? { x: 0, y: 0 },
          geometry: overlay.geometry,
          originalEvent: rawEvent.originEvent ?? rawEvent.originalEvent,
        });
      });
    }
  }
}

class MultiPolyline {
  private overlays: Array<{ raw: any; styleId: string }> = [];
  private map: MapAdapter | null;

  constructor(
    private readonly amap: AmapRuntime,
    private readonly styles: Record<string, PolylineStyle>,
    options: MapEngine.MultiPolylineOptions,
  ) {
    this.map = options.map as unknown as MapAdapter;
    this.setGeometries(options.geometries ?? []);
  }

  destroy(): void {
    this.setMap(null);
    this.overlays = [];
  }

  setMap(map: MapEngine.Map | null): void {
    this.map = map as unknown as MapAdapter | null;
    const rawMap = this.map && !this.map.isDestroyed() ? this.map.rawMap : null;
    for (const overlay of this.overlays) overlay.raw.setMap(rawMap);
  }

  setGeometries(geometries: MapEngine.PolylineGeometry[]): void {
    const paths = geometries.flatMap((geometry) => (
      geometry.paths.map((path) => ({
        styleId: geometry.styleId,
        path: path.map(toAmapPosition),
      }))
    ));

    const canReuseOverlays =
      paths.length === this.overlays.length &&
      paths.every((path, index) => this.overlays[index]?.styleId === path.styleId);
    if (canReuseOverlays) {
      for (let index = 0; index < paths.length; index++) {
        this.overlays[index].raw.setPath(paths[index].path);
      }
      return;
    }

    for (const overlay of this.overlays) overlay.raw.setMap(null);
    this.overlays = paths.map(({ styleId, path }) => {
      const style = this.styles[styleId]?.options ?? {};
      const stroke = parseCssColor(style.color, "#1a66ff");
      return {
        styleId,
        raw: new this.amap.Polyline({
          path,
          strokeColor: stroke.color,
          strokeOpacity: stroke.opacity,
          strokeWeight: style.width ?? 2,
          strokeStyle: style.dashArray?.length ? "dashed" : "solid",
          lineJoin: style.lineJoin ?? "round",
          lineCap: style.lineCap ?? "round",
          zIndex: style.zIndex ?? 50,
          map: this.map && !this.map.isDestroyed() ? this.map.rawMap : undefined,
        }),
      };
    });
  }
}

export function installAmapMapEngine(amap: AmapRuntime): void {
  const engine = {
    LatLng,
    LatLngBounds,
    Map: class extends MapAdapter {
      constructor(container: HTMLElement, options: MapEngine.MapOptions) {
        super(amap, container, options);
      }
    },
    MarkerStyle,
    MultiMarker: class extends MultiMarker {
      constructor(options: MapEngine.MultiMarkerOptions) {
        super(amap, options.styles as Record<string, MarkerStyle>, options);
      }
    },
    MassMarker: class extends MassMarker {
      constructor(options: MapEngine.MultiMarkerOptions) {
        super(amap, options.styles as Record<string, MarkerStyle>, options);
      }
    },
    LabelMarkerLayer: class extends LabelMarkerLayer {
      constructor(options: MapEngine.MultiMarkerOptions) {
        super(amap, options.styles as Record<string, MarkerStyle>, options);
      }
    },
    LabelStyle,
    MultiLabel: class extends MultiLabel {
      constructor(options: MapEngine.MultiLabelOptions) {
        super(amap, options.styles as Record<string, LabelStyle>, options);
      }
    },
    PolygonStyle,
    MultiPolygon: class extends MultiPolygon {
      constructor(options: MapEngine.MultiPolygonOptions) {
        super(amap, (options.styles ?? {}) as Record<string, PolygonStyle>, options);
      }
    },
    PolylineStyle,
    MultiPolyline: class extends MultiPolyline {
      constructor(options: MapEngine.MultiPolylineOptions) {
        super(amap, (options.styles ?? {}) as Record<string, PolylineStyle>, options);
      }
    },
  };

  (globalThis as typeof globalThis & { MapEngine?: typeof engine }).MapEngine = engine;
}
