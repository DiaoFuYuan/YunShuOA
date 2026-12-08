
type MobileMapLocation = Pick<Location, "hash" | "pathname" | "search">;
type MobileMapHistory = Pick<History, "replaceState">;

let inMemoryAccessToken = "";

/**
 * 小程序通过 URL fragment 交接现有 Bearer Token。fragment 不会随 HTTP 请求
 * 发送到服务器；读取后立即从地址栏和历史记录中移除，只保存在当前页面内存中。
 * 不写 localStorage/sessionStorage，避免高德等第三方脚本读取持久化凭证。
 */
export function consumeMobileMapAccessToken(
  location: MobileMapLocation = window.location,
  history: MobileMapHistory = window.history,
): string {
  const params = new URLSearchParams(location.hash.replace(/^#/, ""));
  captureNativeLocation(params);
  const token = (params.get("access_token") || "").trim();

  if (token) {
    inMemoryAccessToken = token;
  }
  if (token || params.get("location_source") === "miniprogram") {
    history.replaceState(null, "", `${location.pathname}${location.search}`);
  }

  return inMemoryAccessToken;
}

export function clearMobileMapAccessToken(): void {
  inMemoryAccessToken = "";
  clearNativeLocation();
}
import { captureNativeLocation, clearNativeLocation } from "./MobileMapNativeLocation";
