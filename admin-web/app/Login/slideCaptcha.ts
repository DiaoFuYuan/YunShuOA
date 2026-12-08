import type { ClickCaptchaChallenge } from "./clickCaptcha";
import { parseClickCaptchaChallenge } from "./clickCaptcha";

/** 拖动轨迹采样点：页面坐标 + 毫秒时间戳 */
export type SlideTrackPoint = {
  x: number;
  y: number;
  t: number;
};

export type SlideCaptchaChallenge = {
  type: "slide_puzzle";
  challengeId: string;
  /** 带缺口的背景图（base64，不含 data URL 前缀） */
  image: string;
  /** 拼图块（base64，PNG 透明背景） */
  slider: string;
  /** 缺口上边界，归一化到图片高度 [0, 1] */
  sliderY: number;
  /** 拼图块边长 / 图片宽度 */
  sliderRatio: number;
  expiresIn: number;
};

export type CaptchaChallenge = ClickCaptchaChallenge | SlideCaptchaChallenge;

type RawCaptchaChallenge = {
  captcha_enabled?: boolean;
  captcha_type?: string;
  challenge_id?: string;
  img?: string;
  slider?: string;
  slider_y?: number;
  slider_ratio?: number;
  prompt?: unknown;
  targets?: unknown;
  expires_in?: number;
};

const DEFAULT_EXPIRES_IN_SECONDS = 120;
const DEFAULT_SLIDER_RATIO = 0.13;

function readExpiresIn(value: unknown): number {
  return typeof value === "number" && value > 0 ? value : DEFAULT_EXPIRES_IN_SECONDS;
}

export function parseSlideCaptchaChallenge(
  value: RawCaptchaChallenge,
): SlideCaptchaChallenge | null {
  if (value.captcha_type !== "slide_puzzle") return null;

  const challengeId = value.challenge_id || "";
  const slider = value.slider || "";

  if (
    !challengeId ||
    !value.img ||
    !slider ||
    typeof value.slider_y !== "number" ||
    typeof value.slider_ratio !== "number"
  ) {
    throw new Error("滑块验证挑战数据不完整");
  }

  const sliderY = Math.min(1, Math.max(0, value.slider_y));
  const sliderRatio =
    value.slider_ratio > 0 && value.slider_ratio < 1
      ? value.slider_ratio
      : DEFAULT_SLIDER_RATIO;

  return {
    type: "slide_puzzle",
    challengeId,
    image: value.img,
    slider,
    sliderY,
    sliderRatio,
    expiresIn: readExpiresIn(value.expires_in),
  };
}

/**
 * 解析统一验证码挑战（滑动拼图 / 顺序点击）。
 *
 * 后端通过 captcha_type 声明类型，前端据此渲染对应交互组件。
 */
export function parseCaptchaChallenge(
  value: RawCaptchaChallenge,
): CaptchaChallenge | null {
  const slide = parseSlideCaptchaChallenge(value);
  if (slide) return slide;
  return parseClickCaptchaChallenge(value);
}

export function requireCaptchaChallenge(value: RawCaptchaChallenge): CaptchaChallenge {
  const challenge = parseCaptchaChallenge(value);
  if (!challenge) {
    throw new Error("服务端返回了不支持的验证码类型，已阻止登录");
  }
  return challenge;
}

export function isSlideCaptcha(
  challenge: CaptchaChallenge | null | undefined,
): challenge is SlideCaptchaChallenge {
  return challenge?.type === "slide_puzzle";
}

/**
 * 将拖动像素换算为「归一化到图片宽度」的偏移量。
 *
 * 拼图块最大位移 = 图片宽度 - 拼图块宽度，因此上界为 1 - sliderRatio。
 */
export function normalizeSlideOffset(
  dragPixels: number,
  imageWidth: number,
  sliderRatio: number,
): number {
  if (!Number.isFinite(imageWidth) || imageWidth <= 0) {
    throw new Error("滑块验证图片尺寸无效");
  }
  const maxRatio = Math.max(0, 1 - sliderRatio);
  const ratio = dragPixels / imageWidth;
  return Math.min(maxRatio, Math.max(0, ratio));
}

/** 拖动是否过快（低于服务端 200ms 阈值时前端先提示，避免浪费一次尝试） */
export function isTrackTooFast(track: SlideTrackPoint[], minDurationMs = 200): boolean {
  if (track.length < 2) return true;
  return track[track.length - 1].t - track[0].t < minDurationMs;
}
