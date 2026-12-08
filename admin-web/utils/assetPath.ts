/**
 * 统一静态资源路径工具
 *
 * 所有 static/ 目录下的资源引用都应通过此模块构建路径，
 * 确保生产环境自动拼接 Vite BASE_URL 前缀（如 /dash/sc-center/）。
 *
 * 用法：
 *   import { img, svg, video, asset } from "../../utils/assetPath";
 *   const logo = img("logo.png");          // → /dash/sc-center/imgs/logo.png
 *   const icon = svg("map/YD.svg");        // → /dash/sc-center/svg/map/YD.svg
 *   const bg   = video("login-bg.mp4");    // → /dash/sc-center/videos/login-bg.mp4
 *   const raw  = asset("login-bg/ThreeWebGL.js");
 */

const BASE: string = ((import.meta as any).env?.BASE_URL as string) || "/";

/** 拼接 BASE + 子路径，去除多余斜杠 */
export function asset(sub: string): string {
  return `${BASE}${sub}`.replace(/\/+/g, "/");
}

/** static/imgs/ 目录下的图片 */
export function img(name: string): string {
  return asset(`imgs/${name}`);
}

/** static/svg/ 目录下的 SVG */
export function svg(name: string): string {
  return asset(`svg/${name}`);
}

/** static/videos/ 目录下的视频 */
export function video(name: string): string {
  return asset(`videos/${name}`);
}

/** static/login-bg/ 目录下的资源 */
export function loginBg(name: string): string {
  return asset(`login-bg/${name}`);
}
