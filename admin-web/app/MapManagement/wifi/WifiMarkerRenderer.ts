import {
  buildWifiMarkerLabel,
  buildWifiMarkerStatusLabel,
  chunkWifiMarkerRows,
  getWifiMarkerIcon,
  getWifiMarkerIdentityKey,
  WIFI_MARKER_FINISH_ICON,
  type WifiMarkerRow,
} from "./WifiMarkers";

export const WIFI_MARKER_SIZE = 32;
export const WIFI_FINISH_MARKER_WIDTH = 23;
export const WIFI_FINISH_MARKER_HEIGHT = 27;

// 默认区县缩放即显示标签；文字覆盖层与图标层共享坐标和水滴尖端锚点，
// 保证位置同步，同时允许地图交互期间单独暂停文字绘制。
export const WIFI_LABEL_MIN_ZOOM = 13;
export const WIFI_LABEL_DENSE_DATASET_MIN_ZOOM = 14;
export const WIFI_LABEL_OVERVIEW_MAX_ITEMS = 2000;
const WIFI_LABEL_MARKER_BUILD_CHUNK_SIZE = 5000;
const WIFI_MASS_MARKER_BUILD_CHUNK_SIZE = 2000;
const WIFI_LABEL_FONT_SIZE = 9;
const WIFI_LABEL_PIXEL_RATIO = 2;
const WIFI_LABEL_COLOR = "#E5E7EB";

const wifiIconDataUrlCache = new Map<string, Promise<string>>();
const wifiCompositeVisualCache = new Map<string, Promise<WifiCompositeMarkerVisual>>();

type WifiMarkerRendererOptions = {
  append?: boolean;
  showLabels?: boolean;
};

type WifiMassMarkerRendererOptions = {
  showLabels?: boolean;
  labelZoom?: number | null;
  onlyLabeled?: boolean;
  includeIcon?: boolean;
  labelKeys?: Set<string>;
};

type WifiCompositeMarkerVisual = {
  src: string;
  width: number;
  height: number;
  anchor: { x: number; y: number };
};

type WifiLabelCollisionBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

const WIFI_LABEL_COLLISION_CELL_SIZE = 96;
const WIFI_LABEL_COLLISION_MARGIN = 5;

export async function addWifiMarkers(
  map: MapEngine.Map,
  rows: WifiMarkerRow[],
  markerLayers: MapEngine.MultiMarker[],
  labelLayers: MapEngine.MultiLabel[],
  onMarkerClick?: (row: WifiMarkerRow, lat: number, lng: number) => void,
  onProgress?: (rendered: number, total: number) => void,
  shouldContinue?: () => boolean,
  options?: WifiMarkerRendererOptions,
) {
  if (rows.length === 0) {
    if (!options?.append) {
      clearWifiMarkerLayers(markerLayers);
      clearWifiLabelLayers(labelLayers);
    }
    onProgress?.(0, 0);
    return;
  }

  const chunks = chunkWifiMarkerRows(rows);
  const newLayers: MapEngine.MultiMarker[] = [];
  const newLabelLayers: MapEngine.MultiLabel[] = [];
  let renderedCount = 0;

  if (!options?.append) {
    clearWifiMarkerLayers(markerLayers);
    clearWifiLabelLayers(labelLayers);
  }

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    if (shouldContinue && !shouldContinue()) {
      removeCancelledLayers(markerLayers, newLayers, options?.append);
      removeCancelledLayers(labelLayers, newLabelLayers, options?.append);
      return;
    }

    const chunk = chunks[chunkIndex];
    const styles: Record<string, MapEngine.MarkerStyle> = {};
    const geometries: MapEngine.MarkerGeometry[] = [];
    const labelGeometries: MapEngine.LabelGeometry[] = [];

    for (let index = 0; index < chunk.length; index++) {
      const row = chunk[index];
      const iconUrl = getWifiMarkerIcon(row);
      const styleId = getOperatorStyleId(iconUrl);
      const { width, height } = getWifiMarkerDimensions(iconUrl);

      if (!styles[styleId]) {
        styles[styleId] = new MapEngine.MarkerStyle({
          width,
          height,
          anchor: { x: width / 2, y: height },
          src: iconUrl,
        });
      }

      geometries.push({
        id: `wifi-${chunkIndex}-${index}`,
        styleId,
        position: new MapEngine.LatLng(row.latitude, row.longitude),
        properties: { id: row.id, row },
      });

      const label = options?.showLabels === false ? "" : buildWifiMarkerLabel(row);
      if (label) {
        labelGeometries.push({
          id: `wifi-label-text-${chunkIndex}-${index}`,
          styleId: "wifi-label-text",
          position: new MapEngine.LatLng(row.latitude, row.longitude),
          content: label,
          properties: { id: row.id },
        });
      }

      const statusLabel = options?.showLabels === false ? "" : buildWifiMarkerStatusLabel(row);
      if (statusLabel) {
        labelGeometries.push({
          id: `wifi-label-status-${chunkIndex}-${index}`,
          styleId: "wifi-label-status",
          position: new MapEngine.LatLng(row.latitude, row.longitude),
          content: statusLabel,
          properties: { id: row.id },
        });
      }
    }

    const layer = new MapEngine.MultiMarker({ map, styles, geometries });
    if (onMarkerClick) bindMarkerClick(layer, onMarkerClick);
    const labelLayer = labelGeometries.length > 0
      ? new MapEngine.MultiLabel({
        map,
        styles: {
          "wifi-label-text": new MapEngine.LabelStyle({
            color: WIFI_LABEL_COLOR,
            size: 10,
            offset: { x: 0, y: 5 },
            angle: 0,
            alignment: "center",
            verticalAlignment: "top",
          }),
          "wifi-label-status": new MapEngine.LabelStyle({
            color: WIFI_LABEL_COLOR,
            size: 10,
            offset: { x: 0, y: 18 },
            angle: 0,
            alignment: "center",
            verticalAlignment: "top",
          }),
        },
        geometries: labelGeometries,
      })
      : null;

    newLayers.push(layer);
    markerLayers.push(layer);
    if (labelLayer) {
      newLabelLayers.push(labelLayer);
      labelLayers.push(labelLayer);
    }
    renderedCount += chunk.length;
    onProgress?.(renderedCount, rows.length);
    await yieldToBrowser();
  }
}

export async function addWifiLabelMarkers(
  map: MapEngine.Map,
  rows: WifiMarkerRow[],
  markerLayers: MapEngine.LabelMarkerLayer[],
  onMarkerClick?: (row: WifiMarkerRow, lat: number, lng: number) => void,
  onProgress?: (rendered: number, total: number) => void,
  shouldContinue?: () => boolean,
) {
  if (rows.length === 0) {
    clearWifiLabelMarkerLayers(markerLayers);
    onProgress?.(0, 0);
    return;
  }

  const styles: Record<string, MapEngine.MarkerStyle> = {};
  clearWifiLabelMarkerLayers(markerLayers);
  const layer = new MapEngine.LabelMarkerLayer({ map, styles, geometries: [] });
  if (onMarkerClick) bindMarkerClick(layer, onMarkerClick);
  markerLayers.push(layer);

  for (let offset = 0; offset < rows.length; offset += WIFI_LABEL_MARKER_BUILD_CHUNK_SIZE) {
    if (shouldContinue && !shouldContinue()) {
      layer.destroy();
      markerLayers.length = 0;
      return;
    }
    const chunkEnd = Math.min(offset + WIFI_LABEL_MARKER_BUILD_CHUNK_SIZE, rows.length);
    const geometries: MapEngine.MarkerGeometry[] = [];
    for (let index = offset; index < chunkEnd; index++) {
      const row = rows[index];
      const iconUrl = getWifiMarkerIcon(row);
      const styleId = `label-marker-${getOperatorStyleId(iconUrl)}`;
      if (!styles[styleId]) {
        const { width, height } = getWifiMarkerDimensions(iconUrl);
        styles[styleId] = new MapEngine.MarkerStyle({
          width,
          height,
          anchor: { x: width / 2, y: height },
          src: iconUrl,
        });
      }
      geometries.push({
        id: `wifi-label-marker-${index}`,
        styleId,
        position: new MapEngine.LatLng(row.latitude, row.longitude),
        properties: { id: row.id, row },
      });
    }
    layer.addGeometries(geometries);
    onProgress?.(chunkEnd, rows.length);
    await yieldToBrowser();
  }
}

export async function addWifiMassMarkers(
  map: MapEngine.Map,
  rows: WifiMarkerRow[],
  markerLayers: MapEngine.MassMarker[],
  onMarkerClick?: (row: WifiMarkerRow, lat: number, lng: number) => void,
  onProgress?: (rendered: number, total: number) => void,
  shouldContinue?: () => boolean,
  options?: WifiMassMarkerRendererOptions,
) {
  if (rows.length === 0) {
    clearWifiMassMarkerLayers(markerLayers);
    onProgress?.(0, 0);
    return;
  }

  const styles: Record<string, MapEngine.MarkerStyle> = {};
  const geometries: MapEngine.MarkerGeometry[] = [];
  const visibleLabelKeys = options?.labelKeys ?? (options?.showLabels
    ? selectWifiMarkerLabelKeys(rows, options.labelZoom ?? WIFI_LABEL_MIN_ZOOM)
    : new Set<string>());
  const renderedRows = options?.onlyLabeled
    ? rows.filter((row) => visibleLabelKeys.has(getWifiMarkerIdentityKey(row)))
    : rows;
  if (renderedRows.length === 0) {
    clearWifiMassMarkerLayers(markerLayers);
    return;
  }
  const styleIdByVisualKey = new Map<string, string>();
  const styleSpecs: Array<{
    iconUrl: string;
    label: string;
    statusLabel: string;
    styleId: string;
  }> = [];

  for (const row of renderedRows) {
    const iconUrl = getWifiMarkerIcon(row);
    const showRowLabel = visibleLabelKeys.has(getWifiMarkerIdentityKey(row));
    const label = showRowLabel ? buildWifiMarkerLabel(row) : "";
    const statusLabel = showRowLabel ? buildWifiMarkerStatusLabel(row) : "";
    const visualKey = `${iconUrl}\u0001${label}\u0001${statusLabel}\u0001${options?.includeIcon !== false}`;
    if (styleIdByVisualKey.has(visualKey)) continue;
    const styleId = `wifi-mass-style-${styleSpecs.length}`;
    styleIdByVisualKey.set(visualKey, styleId);
    styleSpecs.push({ iconUrl, label, statusLabel, styleId });
  }

  const resolvedStyles = await Promise.all(styleSpecs.map(async (spec) => ({
    ...spec,
    visual: await getWifiMassMarkerVisual(
      spec.iconUrl,
      spec.label,
      spec.statusLabel,
      options?.includeIcon !== false,
    ),
  })));
  if (shouldContinue && !shouldContinue()) return;
  for (const { styleId, visual } of resolvedStyles) {
    styles[styleId] = new MapEngine.MarkerStyle({
      width: visual.width,
      height: visual.height,
      anchor: visual.anchor,
      src: visual.src,
    });
  }

  // 先分帧准备轻量 geometry，旧图层继续显示，避免清空后出现整屏空白。
  for (let offset = 0; offset < renderedRows.length; offset += WIFI_MASS_MARKER_BUILD_CHUNK_SIZE) {
    if (shouldContinue && !shouldContinue()) return;
    const chunkEnd = Math.min(offset + WIFI_MASS_MARKER_BUILD_CHUNK_SIZE, renderedRows.length);
    for (let index = offset; index < chunkEnd; index++) {
      const row = renderedRows[index];
      const iconUrl = getWifiMarkerIcon(row);
      const showRowLabel = visibleLabelKeys.has(getWifiMarkerIdentityKey(row));
      const label = showRowLabel ? buildWifiMarkerLabel(row) : "";
      const statusLabel = showRowLabel ? buildWifiMarkerStatusLabel(row) : "";
      const visualKey = `${iconUrl}\u0001${label}\u0001${statusLabel}\u0001${options?.includeIcon !== false}`;
      const styleId = styleIdByVisualKey.get(visualKey)!;
      geometries.push({
        id: `wifi-mass-${getWifiMarkerIdentityKey(row)}`,
        styleId,
        position: new MapEngine.LatLng(row.latitude, row.longitude),
        properties: { id: row.id, row },
      });
    }
    onProgress?.(chunkEnd, renderedRows.length);
    await yieldToBrowser();
  }

  if (shouldContinue && !shouldContinue()) return;
  const layer = new MapEngine.MassMarker({ map, styles, geometries });
  if (onMarkerClick) bindMarkerClick(layer, onMarkerClick);
  clearWifiMassMarkerLayers(markerLayers);
  markerLayers.push(layer);
}

export function selectWifiMarkerLabelKeys(
  rows: WifiMarkerRow[],
  zoom: number,
): Set<string> {
  if (zoom < WIFI_LABEL_MIN_ZOOM || rows.length === 0) return new Set();

  const candidates = rows
    .map((row, index) => {
      const label = buildWifiMarkerLabel(row);
      const statusLabel = buildWifiMarkerStatusLabel(row);
      if (!label && !statusLabel) return null;
      const point = projectToWorldPixel(row.latitude, row.longitude, zoom);
      const width = Math.max(
        WIFI_MARKER_SIZE,
        measureMarkerTextWidth(label) + 8,
        measureMarkerTextWidth(statusLabel) + 8,
      );
      const height = (label ? 15 : 0) + (statusLabel ? 14 : 0);
      return {
        index,
        key: getWifiMarkerIdentityKey(row),
        priority: statusLabel ? 1 : 0,
        box: {
          left: point.x - width / 2,
          right: point.x + width / 2,
          top: point.y + 3,
          bottom: point.y + 3 + height,
        } satisfies WifiLabelCollisionBox,
      };
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
    .sort((left, right) => right.priority - left.priority || left.index - right.index);

  const acceptedKeys = new Set<string>();
  const occupiedCells = new Map<string, WifiLabelCollisionBox[]>();
  for (const candidate of candidates) {
    const cellKeys = getCollisionCellKeys(candidate.box);
    let overlaps = false;
    for (const cellKey of cellKeys) {
      const boxes = occupiedCells.get(cellKey) ?? [];
      if (boxes.some((box) => collisionBoxesOverlap(candidate.box, box))) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    acceptedKeys.add(candidate.key);
    for (const cellKey of cellKeys) {
      const boxes = occupiedCells.get(cellKey);
      if (boxes) boxes.push(candidate.box);
      else occupiedCells.set(cellKey, [candidate.box]);
    }
  }
  return acceptedKeys;
}

async function getWifiMassMarkerVisual(
  iconUrl: string,
  label: string,
  statusLabel: string,
  includeIcon: boolean,
): Promise<WifiCompositeMarkerVisual> {
  const { width: iconWidth, height: iconHeight } = getWifiMarkerDimensions(iconUrl);
  if (!label && !statusLabel) {
    return {
      src: iconUrl,
      width: iconWidth,
      height: iconHeight,
      anchor: { x: iconWidth / 2, y: iconHeight },
    };
  }

  const cacheKey = `${iconUrl}\u0001${label}\u0001${statusLabel}\u0001${includeIcon}`;
  let pending = wifiCompositeVisualCache.get(cacheKey);
  if (!pending) {
    pending = (includeIcon ? loadWifiIconDataUrl(iconUrl) : Promise.resolve(""))
      .then((iconDataUrl) => buildWifiCompositeMarkerVisual({
        iconDataUrl,
        iconWidth,
        iconHeight,
        label,
        statusLabel,
        includeIcon,
      }))
      .catch(() => ({
        src: iconUrl,
        width: iconWidth,
        height: iconHeight,
        anchor: { x: iconWidth / 2, y: iconHeight },
      }));
    wifiCompositeVisualCache.set(cacheKey, pending);
  }
  return pending;
}

export function buildWifiCompositeMarkerVisual(options: {
  iconDataUrl: string;
  iconWidth: number;
  iconHeight: number;
  label: string;
  statusLabel: string;
  includeIcon?: boolean;
}): WifiCompositeMarkerVisual {
  const { iconDataUrl, iconWidth, iconHeight, label, statusLabel, includeIcon = true } = options;
  const labelWidth = Math.max(
    iconWidth,
    measureMarkerTextWidth(label),
    measureMarkerTextWidth(statusLabel),
  );
  const width = Math.ceil(labelWidth + (label || statusLabel ? 8 : 0));
  const mainLabelHeight = label ? 15 : 0;
  const statusLabelHeight = statusLabel ? 14 : 0;
  const height = iconHeight + mainLabelHeight + statusLabelHeight;
  const iconX = (width - iconWidth) / 2;
  const mainLabelY = iconHeight + 11;
  const statusLabelY = iconHeight + mainLabelHeight + 10;
  const mainText = label
    ? `<text x="${width / 2}" y="${mainLabelY}" text-anchor="middle" font-family="Microsoft YaHei, Arial, sans-serif" font-size="${WIFI_LABEL_FONT_SIZE}" fill="${WIFI_LABEL_COLOR}">${escapeXml(label)}</text>`
    : "";
  const statusText = statusLabel
    ? `<text x="${width / 2}" y="${statusLabelY}" text-anchor="middle" font-family="Microsoft YaHei, Arial, sans-serif" font-size="${WIFI_LABEL_FONT_SIZE}" fill="${WIFI_LABEL_COLOR}">${escapeXml(statusLabel)}</text>`
    : "";
  const icon = includeIcon
    ? `<image href="${escapeXml(iconDataUrl)}" x="${iconX}" y="0" width="${iconWidth}" height="${iconHeight}" preserveAspectRatio="xMidYMid meet"/>`
    : "";
  // 以 2 倍固有像素生成，再由地图按原尺寸显示，减小字号后仍保持清晰边缘。
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * WIFI_LABEL_PIXEL_RATIO}" height="${height * WIFI_LABEL_PIXEL_RATIO}" viewBox="0 0 ${width} ${height}" text-rendering="geometricPrecision">${icon}${mainText}${statusText}</svg>`;

  return {
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width,
    height,
    // 地理坐标固定在水滴尖端；无论是否包含图标，文字都从尖端下方开始。
    anchor: { x: width / 2, y: iconHeight },
  };
}

function loadWifiIconDataUrl(iconUrl: string): Promise<string> {
  if (iconUrl.startsWith("data:")) return Promise.resolve(iconUrl);
  let pending = wifiIconDataUrlCache.get(iconUrl);
  if (!pending) {
    const resolvedUrl = typeof window === "undefined"
      ? iconUrl
      : new URL(iconUrl, window.location.href).href;
    pending = fetch(resolvedUrl).then(async (response) => {
      if (!response.ok) throw new Error(`加载点位图标失败: ${response.status}`);
      const source = await response.text();
      if (!/<svg[\s>]/iu.test(source)) throw new Error("点位图标不是 SVG");
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    });
    wifiIconDataUrlCache.set(iconUrl, pending);
  }
  return pending;
}

function measureMarkerTextWidth(value: string): number {
  let width = 0;
  for (const character of value) {
    width += (character.codePointAt(0) ?? 0) > 0xff
      ? WIFI_LABEL_FONT_SIZE
      : WIFI_LABEL_FONT_SIZE * 0.65;
  }
  return width;
}

function projectToWorldPixel(latitude: number, longitude: number, zoom: number): { x: number; y: number } {
  const worldSize = 256 * 2 ** Math.floor(zoom);
  const x = ((longitude + 180) / 360) * worldSize;
  const sine = Math.min(0.9999, Math.max(-0.9999, Math.sin(latitude * Math.PI / 180)));
  const y = (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * worldSize;
  return { x, y };
}

function getCollisionCellKeys(box: WifiLabelCollisionBox): string[] {
  const minX = Math.floor((box.left - WIFI_LABEL_COLLISION_MARGIN) / WIFI_LABEL_COLLISION_CELL_SIZE);
  const maxX = Math.floor((box.right + WIFI_LABEL_COLLISION_MARGIN) / WIFI_LABEL_COLLISION_CELL_SIZE);
  const minY = Math.floor((box.top - WIFI_LABEL_COLLISION_MARGIN) / WIFI_LABEL_COLLISION_CELL_SIZE);
  const maxY = Math.floor((box.bottom + WIFI_LABEL_COLLISION_MARGIN) / WIFI_LABEL_COLLISION_CELL_SIZE);
  const keys: string[] = [];
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) keys.push(`${x}:${y}`);
  }
  return keys;
}

function collisionBoxesOverlap(left: WifiLabelCollisionBox, right: WifiLabelCollisionBox): boolean {
  return !(
    left.right + WIFI_LABEL_COLLISION_MARGIN <= right.left ||
    left.left >= right.right + WIFI_LABEL_COLLISION_MARGIN ||
    left.bottom + WIFI_LABEL_COLLISION_MARGIN <= right.top ||
    left.top >= right.bottom + WIFI_LABEL_COLLISION_MARGIN
  );
}

function escapeXml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&apos;");
}

export function getWifiMarkerDimensions(iconUrl: string): { width: number; height: number } {
  if (iconUrl === WIFI_MARKER_FINISH_ICON) {
    return { width: WIFI_FINISH_MARKER_WIDTH, height: WIFI_FINISH_MARKER_HEIGHT };
  }
  return { width: WIFI_MARKER_SIZE, height: WIFI_MARKER_SIZE };
}

export function shouldRenderWifiMarkerLabels(
  zoom: number | null,
  renderedItemCount: number,
): boolean {
  if (zoom === null || zoom < WIFI_LABEL_MIN_ZOOM) return false;
  if (zoom >= WIFI_LABEL_DENSE_DATASET_MIN_ZOOM) return true;
  return renderedItemCount <= WIFI_LABEL_OVERVIEW_MAX_ITEMS;
}

export function getCurrentMapZoom(map: MapEngine.Map): number | null {
  if (map.isDestroyed()) return null;
  const zoom = (map as unknown as { getZoom?: () => unknown }).getZoom?.();
  return typeof zoom === "number" ? zoom : null;
}

export function clearWifiMarkerLayers(markerLayers: MapEngine.MultiMarker[]) {
  for (const layer of markerLayers) {
    layer.destroy();
  }
  markerLayers.length = 0;
}

export function clearWifiLabelLayers(labelLayers: MapEngine.MultiLabel[]) {
  for (const layer of labelLayers) {
    layer.destroy();
  }
  labelLayers.length = 0;
}

export function clearWifiLabelMarkerLayers(markerLayers: MapEngine.LabelMarkerLayer[]) {
  for (const layer of markerLayers) {
    layer.destroy();
  }
  markerLayers.length = 0;
}

export function clearWifiMassMarkerLayers(markerLayers: MapEngine.MassMarker[]) {
  for (const layer of markerLayers) {
    layer.destroy();
  }
  markerLayers.length = 0;
}

function bindMarkerClick(
  layer: MapEngine.MultiMarker | MapEngine.LabelMarkerLayer | MapEngine.MassMarker,
  onMarkerClick?: (row: WifiMarkerRow, lat: number, lng: number) => void,
) {
  layer.on("click", (event) => {
    if (!event.geometry?.properties) return;

    const properties = event.geometry.properties as Record<string, unknown>;
    const row = properties.row as WifiMarkerRow | undefined;
    if (row) onMarkerClick?.(row, event.latLng.lat, event.latLng.lng);
  });
}

function removeCancelledLayers<T extends { destroy(): void }>(
  markerLayers: T[],
  newLayers: T[],
  append?: boolean,
) {
  for (const layer of newLayers) layer.destroy();

  if (!append) {
    markerLayers.length = 0;
    return;
  }

  const cancelledLayers = new Set(newLayers);
  for (let index = markerLayers.length - 1; index >= 0; index--) {
    if (cancelledLayers.has(markerLayers[index])) {
      markerLayers.splice(index, 1);
    }
  }
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function getOperatorStyleId(iconUrl: string): string {
  return iconUrl.replace(/[^a-zA-Z0-9_-]/g, "_");
}
