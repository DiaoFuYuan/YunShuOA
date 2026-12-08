/**
 * 二进制 ↔ base64 工具（浏览器端）
 *
 * WHY（2026-12-07）：`btoa(String.fromCharCode(...bytes))` 会把整个字节数组展开成
 * 函数实参，实参个数超过引擎上限（V8 约 12 万）就抛
 * `RangeError: Maximum call stack size exceeded`。
 * 批量导入 WiFi 数据单批 1 万行，明文约 8MB，加密后必然触发该限制，
 * 表现为界面「第 N 批导入失败: Maximum call stack size exceeded」且 0 条成功。
 *
 * 因此统一改为按固定大小分块拼接：每块 8192 字节，远低于各引擎的实参上限。
 */

/** 单次 fromCharCode 的字节数上限；8192 在 Chrome/Safari/Firefox 均安全 */
const BASE64_CHUNK_BYTES = 0x2000;

/** 把 Uint8Array 转成标准 base64（分块，支持数十 MB 的载荷） */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + BASE64_CHUNK_BYTES),
    );
  }
  return btoa(binary);
}
