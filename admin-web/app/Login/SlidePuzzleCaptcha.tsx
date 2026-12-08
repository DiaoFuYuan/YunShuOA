import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  isTrackTooFast,
  normalizeSlideOffset,
  type SlideCaptchaChallenge,
  type SlideTrackPoint,
} from "./slideCaptcha";

const MIN_TRACK_INTERVAL_MS = 16;
const MIN_MOVE_PX = 0.5;

type SlidePuzzleCaptchaProps = {
  challenge: SlideCaptchaChallenge | null;
  loading?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh: () => Promise<void>;
  onVerify: (offset: number, track: SlideTrackPoint[]) => Promise<void>;
};

export function SlidePuzzleCaptcha({
  challenge,
  loading = false,
  open,
  onOpenChange,
  onRefresh,
  onVerify,
}: SlidePuzzleCaptchaProps) {
  const [offsetRatio, setOffsetRatio] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(challenge?.expiresIn ?? 0);

  const stageRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(0);
  const startXRef = useRef(0);
  const trackRef = useRef<SlideTrackPoint[]>([]);
  const lastPointRef = useRef<SlideTrackPoint | null>(null);

  const applyOffset = (value: number) => {
    offsetRef.current = value;
    setOffsetRatio(value);
  };

  const resetSlider = () => {
    applyOffset(0);
    trackRef.current = [];
    lastPointRef.current = null;
  };

  useEffect(() => {
    resetSlider();
    setIsSuccess(false);
    setError("");
    setRemainingSeconds(challenge?.expiresIn ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challenge?.challengeId, challenge?.expiresIn]);

  useEffect(() => {
    if (!open || !challenge) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((current) => Math.max(0, current - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [challenge, open]);

  const pushTrackPoint = (x: number, y: number) => {
    const now = Date.now();
    const last = lastPointRef.current;
    if (
      last &&
      now - last.t < MIN_TRACK_INTERVAL_MS &&
      Math.abs(x - last.x) < MIN_MOVE_PX &&
      Math.abs(y - last.y) < MIN_MOVE_PX
    ) {
      return;
    }
    const point = { x, y, t: now };
    trackRef.current.push(point);
    lastPointRef.current = point;
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!challenge || isVerifying || isSuccess || remainingSeconds <= 0) return;
    event.preventDefault();
    setError("");
    setIsDragging(true);
    startXRef.current = event.clientX;
    trackRef.current = [{ x: event.clientX, y: event.clientY, t: Date.now() }];
    lastPointRef.current = trackRef.current[0];
    applyOffset(0);
  };

  useEffect(() => {
    if (!isDragging || !challenge) return;

    const handleMove = (event: PointerEvent) => {
      event.preventDefault();
      const stageWidth = stageRef.current?.getBoundingClientRect().width ?? 0;
      if (stageWidth <= 0) return;
      const dragPixels = event.clientX - startXRef.current;
      applyOffset(normalizeSlideOffset(dragPixels, stageWidth, challenge.sliderRatio));
      pushTrackPoint(event.clientX, event.clientY);
    };

    const handleUp = (event: PointerEvent) => {
      trackRef.current.push({ x: event.clientX, y: event.clientY, t: Date.now() });
      setIsDragging(false);
      const offset = offsetRef.current;
      const track = trackRef.current;

      if (offset <= 0.005) {
        resetSlider();
        return;
      }
      if (isTrackTooFast(track)) {
        setError("拖动过快，请重新滑动");
        resetSlider();
        return;
      }
      if (remainingSeconds <= 0) {
        setError("验证已过期，请点击刷新");
        resetSlider();
        return;
      }

      setIsVerifying(true);
      setError("");
      void onVerify(offset, track)
        .then(() => {
          setIsSuccess(true);
          window.setTimeout(() => onOpenChange(false), 260);
        })
        .catch((err: any) => {
          resetSlider();
          setError(err?.message || "验证失败，请重试");
        })
        .finally(() => {
          setIsVerifying(false);
        });
    };

    window.addEventListener("pointermove", handleMove, { passive: false });
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDragging, challenge, remainingSeconds]);

  const refresh = async () => {
    resetSlider();
    setIsSuccess(false);
    setError("");
    try {
      await onRefresh();
    } catch (err: any) {
      setError(err?.message || "刷新失败，请稍后重试");
    }
  };

  const isExpired = remainingSeconds <= 0;
  const disabled = isVerifying || loading || isExpired || !challenge;
  // 拼图块最大位移为 1 - sliderRatio，手柄按该区间换算才能拖到轨道右端
  const handleMax = Math.max(0.01, 1 - (challenge?.sliderRatio ?? 0.13));
  const handleRatio = Math.min(1, offsetRatio / handleMax);

  const hintText = (() => {
    if (isSuccess) return "验证通过";
    if (isVerifying) return "正在验证...";
    if (isExpired) return "验证已过期，请点击刷新";
    if (isDragging) return "松开滑块完成拼图";
    return "向右拖动滑块填充拼图";
  })();

  return (
    <>
      {open && (
        <div className="geetest-overlay" role="presentation">
          <section
            aria-labelledby="slide-captcha-title"
            aria-modal="true"
            className="geetest-panel"
            role="dialog"
          >
            <header className="geetest-panel__header">
              <p className="geetest-panel__title" id="slide-captcha-title">
                {challenge || loading ? "请完成安全验证" : "安全验证加载失败"}
              </p>
              <button
                aria-label="关闭安全验证"
                className="geetest-panel__close"
                onClick={() => onOpenChange(false)}
                type="button"
              >
                <svg aria-hidden="true" height="16" viewBox="0 0 16 16" width="16">
                  <path
                    d="M2 2l12 12M14 2L2 14"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="1.6"
                  />
                </svg>
              </button>
            </header>

            <div className="geetest-panel__body">
              {challenge ? (
                <>
                  <div className="geetest-stage" ref={stageRef}>
                    <img
                      alt=""
                      className="geetest-stage__bg"
                      draggable={false}
                      src={`data:image/png;base64,${challenge.image}`}
                    />
                    <img
                      alt=""
                      className="geetest-stage__piece"
                      draggable={false}
                      src={`data:image/png;base64,${challenge.slider}`}
                      style={{
                        left: `${offsetRatio * 100}%`,
                        top: `${challenge.sliderY * 100}%`,
                        width: `${challenge.sliderRatio * 100}%`,
                      }}
                    />
                    <div className="geetest-stage__tools">
                      <button
                        aria-label="刷新验证图片"
                        className="geetest-stage__tool"
                        disabled={isVerifying || loading}
                        onClick={() => void refresh()}
                        type="button"
                      >
                        <svg aria-hidden="true" height="16" viewBox="0 0 16 16" width="16">
                          <path
                            d="M13.2 8a5.2 5.2 0 11-1.6-3.75M13.4 2.4v3.1h-3.1"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeWidth="1.4"
                          />
                        </svg>
                      </button>
                    </div>
                  </div>

                  <div
                    className={[
                      "geetest-track",
                      isDragging ? "is-dragging" : "",
                      isVerifying ? "is-verifying" : "",
                      isSuccess ? "is-success" : "",
                      isExpired ? "is-expired" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span className="geetest-track__hint">{hintText}</span>
                    <span
                      aria-hidden="true"
                      className="geetest-track__fill"
                      style={{ width: `${handleRatio * 100}%` }}
                    />
                    <div
                      aria-disabled={disabled}
                      aria-label="拖动滑块"
                      aria-valuemax={100}
                      aria-valuemin={0}
                      aria-valuenow={Math.round(handleRatio * 100)}
                      className="geetest-track__handle"
                      onPointerDown={startDrag}
                      role="slider"
                      style={{
                        left: `${handleRatio * 100}%`,
                        transform: `translateX(${-handleRatio * 100}%)`,
                      }}
                      tabIndex={0}
                    >
                      {isSuccess ? (
                        <svg aria-hidden="true" height="16" viewBox="0 0 16 16" width="16">
                          <path
                            d="M2.8 8.4l3.3 3.3 7-7.2"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="2"
                          />
                        </svg>
                      ) : (
                        <svg aria-hidden="true" height="16" viewBox="0 0 16 16" width="16">
                          <path
                            d="M2.5 8h10.4M9 4.2L12.9 8 9 11.8"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="1.6"
                          />
                        </svg>
                      )}
                    </div>
                  </div>

                  {error && (
                    <div className="geetest-panel__error" role="alert">
                      {error}
                    </div>
                  )}
                </>
              ) : (
                <div className="geetest-stage geetest-stage--loading" role="status">
                  <span className="geetest-spinner" aria-hidden="true" />
                  <span>{loading ? "正在加载验证图片..." : "服务暂时不可用，请稍后重试"}</span>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
