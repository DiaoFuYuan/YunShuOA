/* Provider-neutral map types backed by AMap JS API 2.0 at runtime. */

declare namespace MapEngine {
  class LatLng {
    constructor(lat: number, lng: number);
    lat: number;
    lng: number;
  }

  class LatLngBounds {
    constructor();
    extend(point: LatLng): void;
    getCenter(): LatLng;
  }

  interface Point {
    x: number;
    y: number;
  }

  interface MapOptions {
    center: LatLng;
    zoom: number;
    mapStyleId?: string;
    draggable?: boolean;
    scrollwheel?: boolean;
    disableDefaultUI?: boolean;
  }

  class Map {
    constructor(container: HTMLElement, options: MapOptions);
    isDestroyed(): boolean;
    destroy(): void;
    setCenter(center: LatLng): void;
    setZoom(zoom: number): void;
    getCenter(): LatLng;
    getZoom(): number;
    getBounds(): {
      getSouthWest(): LatLng;
      getNorthEast(): LatLng;
    };
    fitBounds(bounds: LatLngBounds, options?: { padding?: number }): void;
    projectToContainer(latLng: LatLng): Point;
    unprojectFromContainer(point: Point): LatLng;
    panBy(x: number, y: number): void;
    getContainer(): HTMLElement;
    on(event: "click", callback: (e: { latLng: LatLng; point: Point; originalEvent: MouseEvent }) => void): void;
    on(event: "zoomstart" | "zoom" | "movestart" | "move" | "zoomend" | "moveend", callback: () => void): void;
  }

  interface MarkerStyleOptions {
    width: number;
    height: number;
    anchor: { x: number; y: number };
    src?: string;
    color?: string;
    size?: number;
    direction?: string;
    offset?: { x: number; y: number };
  }

  class MarkerStyle {
    constructor(options: MarkerStyleOptions);
  }

  interface MarkerGeometry {
    id: string;
    styleId: string;
    position: LatLng;
    properties?: Record<string, unknown>;
  }

  interface MultiMarkerOptions {
    map: Map;
    styles: Record<string, MarkerStyle>;
    geometries: MarkerGeometry[];
  }

  interface MultiMarkerEvent {
    type: string;
    latLng: LatLng;
    point: Point;
    geometry: MarkerGeometry | null;
    originalEvent: MouseEvent;
  }

  class MultiMarker {
    constructor(options: MultiMarkerOptions);
    destroy(): void;
    setMap(map: Map | null): void;
    setGeometries(geometries: MarkerGeometry[]): void;
    on(event: "click" | "hover" | "mousemove" | "mouseover" | "mouseout", callback: (e: MultiMarkerEvent) => void): void;
  }

  class MassMarker {
    constructor(options: MultiMarkerOptions);
    destroy(): void;
    setMap(map: Map | null): void;
    setVisible(visible: boolean): void;
    setGeometries(geometries: MarkerGeometry[]): void;
    on(event: "click", callback: (e: MultiMarkerEvent) => void): void;
  }

  class LabelMarkerLayer {
    constructor(options: MultiMarkerOptions);
    destroy(): void;
    setMap(map: Map | null): void;
    setGeometries(geometries: MarkerGeometry[]): void;
    addGeometries(geometries: MarkerGeometry[]): void;
    on(event: "click", callback: (e: MultiMarkerEvent) => void): void;
  }

  interface LabelStyleOptions {
    color?: string;
    size?: number;
    offset?: { x: number; y: number };
    angle?: number;
    alignment?: "left" | "center" | "right";
    verticalAlignment?: "top" | "middle" | "bottom";
  }

  class LabelStyle {
    constructor(options: LabelStyleOptions);
  }

  interface LabelGeometry {
    id: string;
    styleId: string;
    position: LatLng;
    content: string;
    properties?: Record<string, unknown>;
  }

  interface MultiLabelOptions {
    map: Map;
    styles: Record<string, LabelStyle>;
    geometries: LabelGeometry[];
    zooms?: [number, number];
    collision?: boolean;
    allowCollision?: boolean;
  }

  class MultiLabel {
    constructor(options: MultiLabelOptions);
    destroy(): void;
    setMap(map: Map | null): void;
    setGeometries(geometries: LabelGeometry[]): void;
  }

  interface PolygonStyleOptions {
    color?: string;
    strokeColor?: string;
    strokeWidth?: number;
    strokeDashArray?: number[];
    showBorder?: boolean;
    zIndex?: number;
  }

  class PolygonStyle {
    constructor(options: PolygonStyleOptions);
  }

  interface PolygonGeometry {
    id: string;
    styleId: string;
    paths: LatLng[][];
    properties?: Record<string, unknown>;
  }

  interface MultiPolygonOptions {
    map: Map;
    styles?: Record<string, PolygonStyle>;
    geometries?: PolygonGeometry[];
  }

  interface MultiPolygonEvent {
    type: string;
    latLng: LatLng;
    point: Point;
    geometry: PolygonGeometry | null;
    originalEvent: MouseEvent;
  }

  class MultiPolygon {
    constructor(options: MultiPolygonOptions);
    destroy(): void;
    setMap(map: Map | null): void;
    setGeometries(geometries: PolygonGeometry[]): void;
    add(geometries: PolygonGeometry | PolygonGeometry[]): void;
    remove(ids: string | string[]): void;
    on(event: "click", callback: (e: MultiPolygonEvent) => void): void;
  }

  interface PolylineStyleOptions {
    color?: string;
    width?: number;
    dashArray?: number[];
    lineCap?: string;
    lineJoin?: string;
    zIndex?: number;
  }

  class PolylineStyle {
    constructor(options: PolylineStyleOptions);
  }

  interface PolylineGeometry {
    id: string;
    styleId: string;
    paths: LatLng[][];
    properties?: Record<string, unknown>;
  }

  interface MultiPolylineOptions {
    map: Map;
    styles?: Record<string, PolylineStyle>;
    geometries?: PolylineGeometry[];
  }

  class MultiPolyline {
    constructor(options: MultiPolylineOptions);
    destroy(): void;
    setMap(map: Map | null): void;
    setGeometries(geometries: PolylineGeometry[]): void;
  }
}
