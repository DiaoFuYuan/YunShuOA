import { describe, expect, it } from "vitest";
import { bytesToBase64 } from "./base64";

/** 造一段跨多个分块边界的二进制数据 */
function makeBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = i % 251;
  return bytes;
}

describe("bytesToBase64", () => {
  it("空数组返回空字符串", () => {
    expect(bytesToBase64(new Uint8Array(0))).toBe("");
  });

  it("小数据与 btoa 直转结果一致", () => {
    const bytes = makeBytes(16);
    expect(bytesToBase64(bytes)).toBe(
      btoa(String.fromCharCode(...bytes)),
    );
  });

  it("跨分块边界的数据可完整往返（不抛栈溢出）", () => {
    // 1MB，约 128 个 8KB 分块；旧实现 btoa(String.fromCharCode(...bytes)) 会抛
    // RangeError: Maximum call stack size exceeded
    const bytes = makeBytes(1024 * 1024);
    const b64 = bytesToBase64(bytes);
    const decoded = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(decoded.length).toBe(bytes.length);
    expect(decoded.every((value, index) => value === bytes[index])).toBe(true);
  });

  it("8MB（批量导入单批的加密体积量级）仍可编码", () => {
    const bytes = makeBytes(8 * 1024 * 1024);
    const b64 = bytesToBase64(bytes);
    expect(b64.length).toBe(Math.ceil(bytes.length / 3) * 4);
  });
});
