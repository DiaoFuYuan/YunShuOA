// 会话级 AES-256-GCM 密钥：登录/MFA/getInfo 响应注入，仅存内存，登出即废。
// 不落 localStorage/sessionStorage，不做构建期注入，源码与构建产物中无密钥。
let sessionKeyHex: string | null = null;

export function setSessionAesKey(hex: string): void {
  sessionKeyHex = hex;
}

export function clearSessionAesKey(): void {
  sessionKeyHex = null;
}

export function hasSessionAesKey(): boolean {
  return sessionKeyHex !== null;
}

export function getSessionAesKey(): string | null {
  return sessionKeyHex;
}
