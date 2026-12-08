import forge from "node-forge";

// 与 wxapp/utils/crypto.js 的既有接口协议一致；不是登录凭证。
// 仅用于兼容旧接口，权限仍由 HTTPS + Bearer 会话和后端校验保障。
const key = [56, 57, 58, 59, 60, 61, 62, 63, 64, 55, 56, 57, 58, 59, 60, 61]
  .map((code) => String.fromCharCode(code - 7)).join("");
const iv = [57, 56, 55, 54, 53, 52, 51, 60, 59, 58, 57, 56, 55, 54, 53, 52]
  .map((code) => String.fromCharCode(code - 3)).join("");

export class MobileMapApiError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
    this.name = "MobileMapApiError";
  }
}

export function encryptMobileMapParams(value: Record<string, unknown>): string {
  const cipher = forge.cipher.createCipher("AES-CBC", key);
  cipher.start({ iv });
  cipher.update(forge.util.createBuffer(JSON.stringify(value), "utf8"));
  if (!cipher.finish()) throw new MobileMapApiError("地图请求编码失败");
  return forge.util.encode64(cipher.output.getBytes());
}

export function decodeMobileMapResponse(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("payload" in value)) return value;
  try {
    const payload = (value as { payload: unknown }).payload;
    if (typeof payload !== "string" || !payload) throw new Error("Invalid payload");
    const decipher = forge.cipher.createDecipher("AES-CBC", key);
    decipher.start({ iv });
    decipher.update(forge.util.createBuffer(forge.util.decode64(payload)));
    if (!decipher.finish()) throw new Error("Invalid padding");
    return JSON.parse(forge.util.decodeUtf8(decipher.output.getBytes()));
  } catch {
    throw new MobileMapApiError("地图接口响应解密失败，请重试");
  }
}

export async function mobileMapRequest(
  path: string,
  accessToken: string,
  fetcher: typeof fetch,
  params?: Record<string, unknown>,
): Promise<unknown> {
  const query = params ? `?payload=${encodeURIComponent(encryptMobileMapParams(params))}` : "";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetcher(`/api${path}${query}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "X-Content-Encrypted": "true",
      },
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    // 即使错误体无法解密，401/403 仍必须触发清除点位与失效凭证。
    if (response.status === 401 || response.status === 403) {
      throw new MobileMapApiError("小程序登录状态已失效，请返回后重新进入", response.status);
    }
    const body = await response.text();
    let payload: unknown;
    try {
      payload = decodeMobileMapResponse(JSON.parse(body));
    } catch (error) {
      if (error instanceof MobileMapApiError) throw error;
      throw new MobileMapApiError("地图接口返回了无法识别的数据", response.status);
    }
    if (!response.ok) {
      throw new MobileMapApiError(`地图数据加载失败（HTTP ${response.status}）`, response.status);
    }
    if (payload && typeof payload === "object" && "code" in payload) {
      const code = Number(payload.code);
      if (Number.isFinite(code) && code !== 0 && code !== 200) {
        throw new MobileMapApiError("地图接口未能返回工单数据，请重新进入或重试", code);
      }
    }
    return payload;
  } catch (error) {
    if (controller.signal.aborted) throw new MobileMapApiError("地图数据加载超时，请检查网络后重试");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
