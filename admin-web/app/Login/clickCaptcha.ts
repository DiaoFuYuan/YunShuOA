export type CaptchaPoint = {
  x: number;
  y: number;
  order: number;
};

export type ClickCaptchaChallenge = {
  type: "click_order";
  challengeId: string;
  image: string;
  prompt: string[];
  expiresIn: number;
};

type RawCaptchaChallenge = {
  captcha_enabled?: boolean;
  captcha_type?: string;
  challenge_id?: string;
  img?: string;
  prompt?: unknown;
  targets?: unknown;
  expires_in?: number;
};

const DEFAULT_EXPIRES_IN_SECONDS = 120;

export function parseClickCaptchaChallenge(
  value: RawCaptchaChallenge,
): ClickCaptchaChallenge | null {
  if (value.captcha_type !== "click_order") return null;

  const challengeId = value.challenge_id || "";
  const promptValue = value.prompt ?? value.targets;
  const prompt = Array.isArray(promptValue)
    ? promptValue.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

  if (!challengeId || !value.img || prompt.length < 2) {
    throw new Error("安全验证挑战数据不完整");
  }

  return {
    type: "click_order",
    challengeId,
    image: value.img,
    prompt,
    expiresIn:
      typeof value.expires_in === "number" && value.expires_in > 0
        ? value.expires_in
        : DEFAULT_EXPIRES_IN_SECONDS,
  };
}

export function requireClickCaptchaChallenge(
  value: RawCaptchaChallenge,
): ClickCaptchaChallenge {
  const challenge = parseClickCaptchaChallenge(value);
  if (!challenge) {
    throw new Error("服务端未返回顺序点击验证码，已阻止登录");
  }
  return challenge;
}

export function normalizeCaptchaPoint(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  order: number,
): CaptchaPoint {
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error("安全验证图片尺寸无效");
  }

  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const round = (value: number) => Math.round(value * 10_000) / 10_000;

  return {
    x: round(clamp((clientX - rect.left) / rect.width)),
    y: round(clamp((clientY - rect.top) / rect.height)),
    order,
  };
}
