import { describe, expect, it } from "vitest";
import {
  normalizeCaptchaPoint,
  parseClickCaptchaChallenge,
  requireClickCaptchaChallenge,
} from "./clickCaptcha";

describe("click captcha protocol", () => {
  it("parses a server-issued challenge without exposing answer coordinates", () => {
    expect(
      parseClickCaptchaChallenge({
        captcha_type: "click_order",
        challenge_id: "challenge-1",
        img: "base64-image",
        prompt: ["云", "枢", "澜"],
        expires_in: 90,
      }),
    ).toEqual({
      type: "click_order",
      challengeId: "challenge-1",
      image: "base64-image",
      prompt: ["云", "枢", "澜"],
      expiresIn: 90,
    });
  });

  it("normalizes click coordinates independently of rendered image size", () => {
    expect(
      normalizeCaptchaPoint(
        150,
        100,
        { left: 50, top: 50, width: 200, height: 100 },
        2,
      ),
    ).toEqual({ x: 0.5, y: 0.5, order: 2 });
  });

  it("clamps coordinates at the image boundary", () => {
    expect(
      normalizeCaptchaPoint(
        500,
        -20,
        { left: 0, top: 0, width: 200, height: 100 },
        1,
      ),
    ).toEqual({ x: 1, y: 0, order: 1 });
  });

  it("accepts a complete click-order challenge even when the legacy flag is false", () => {
    expect(
      requireClickCaptchaChallenge({
        captcha_enabled: false,
        captcha_type: "click_order",
        challenge_id: "challenge-2",
        img: "base64-image",
        prompt: ["露", "凤", "兰"],
      }),
    ).toEqual({
      type: "click_order",
      challengeId: "challenge-2",
      image: "base64-image",
      prompt: ["露", "凤", "兰"],
      expiresIn: 120,
    });
  });

  it("fails closed when the server does not return a click-order challenge", () => {
    expect(() =>
      requireClickCaptchaChallenge({
        captcha_enabled: false,
      }),
    ).toThrow("服务端未返回顺序点击验证码，已阻止登录");
  });
});
