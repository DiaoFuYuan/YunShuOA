/**
 * authorizationAccessEvents — 身份授权变更的跨组件通知
 *
 * WHY
 * ----
 * 「身份授权管理」页保存权限后，AppShell 持有的 my-access（tabs/forms）仍是旧值，
 * 侧边栏的三级选项卡要等刷新页面才会跟着变。这里用一个轻量事件把变更广播出去，
 * AppShell 收到后重新拉取权限，实现「关掉开关 → 菜单立即消失」的闭环。
 */

const AUTH_ACCESS_UPDATED_EVENT = "sc-auth-access-updated";

/** 权限已变更（保存成功后调用） */
export function notifyAuthAccessUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AUTH_ACCESS_UPDATED_EVENT));
}

/** 订阅权限变更，返回取消订阅函数 */
export function subscribeAuthAccessUpdated(handler: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener = () => handler();
  window.addEventListener(AUTH_ACCESS_UPDATED_EVENT, listener);
  return () => window.removeEventListener(AUTH_ACCESS_UPDATED_EVENT, listener);
}
