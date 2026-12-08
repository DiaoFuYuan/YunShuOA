import { asset } from "../../../utils/assetPath";
import { getWifiMarkerIcon, type WifiMarkerRow } from "../wifi/WifiMarkers";

/** 复用管理端的质量/状态优先级，只将 DX/LT 资源换成小程序提供的原始 PNG。 */
export function getMobileMapMarkerIcon(point: WifiMarkerRow): string {
  const desktopIcon = getWifiMarkerIcon(point);
  const matched = desktopIcon.match(/\/map\/(DX|LT)\/((?:DX|LT)_(?:completed|pending|danger|inprogress))\.svg$/);
  return matched ? asset(`map/${matched[1]}/${matched[2]}.png`) : desktopIcon;
}
