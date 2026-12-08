import { RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { CaptchaPoint, ClickCaptchaChallenge } from "./clickCaptcha";
import { normalizeCaptchaPoint } from "./clickCaptcha";

const MARKER_TOGGLE_RADIUS_PX = 18;
const AUTO_VERIFY_DELAY_MS = 450;

type SecureClickCaptchaProps = {
  challenge: ClickCaptchaChallenge | null;
  loading?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh: () => Promise<void>;
  onVerify: (points: CaptchaPoint[]) => Promise<void>;
};

export function SecureClickCaptcha({
  challenge,
  loading = false,
  open,
  onOpenChange,
  onRefresh,
  onVerify,
}: SecureClickCaptchaProps) {
  const [points, setPoints] = useState<CaptchaPoint[]>([]);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(challenge?.expiresIn ?? 0);
  const autoVerifyTimerRef = useRef<number | null>(null);

  const clearAutoVerifyTimer = () => {
    if (autoVerifyTimerRef.current === null) return;
    window.clearTimeout(autoVerifyTimerRef.current);
    autoVerifyTimerRef.current = null;
  };

  useEffect(() => {
    clearAutoVerifyTimer();
    setPoints([]);
    setError("");
    setRemainingSeconds(challenge?.expiresIn ?? 0);
  }, [challenge?.challengeId, challenge?.expiresIn]);

  useEffect(() => () => clearAutoVerifyTimer(), []);

  useEffect(() => {
    if (!open || !challenge) return;

    const timer = window.setInterval(() => {
      setRemainingSeconds((current) => Math.max(0, current - 1));
    }, 1_000);

    return () => window.clearInterval(timer);
  }, [challenge, open]);

  const refresh = async () => {
    clearAutoVerifyTimer();
    setPoints([]);
    setError("");
    try {
      await onRefresh();
    } catch (err: any) {
      setError(err?.message || "安全验证刷新失败");
    }
  };

  const verifyPoints = async (clickedPoints: CaptchaPoint[]) => {
    if (!challenge) return;
    if (remainingSeconds <= 0) {
      setError("验证已过期，请刷新后重试");
      return;
    }
    if (clickedPoints.length !== challenge.prompt.length) {
      return;
    }

    setIsVerifying(true);
    setError("");
    clearAutoVerifyTimer();
    try {
      await onVerify(clickedPoints);
      onOpenChange(false);
    } catch (err: any) {
      setPoints([]);
      setError(err?.message || "验证失败，请重试");
    } finally {
      setIsVerifying(false);
    }
  };

  const handleImageClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!challenge) return;
    if (isVerifying || remainingSeconds <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const clickY = event.clientY - rect.top;
    const clickedMarkerIndex = points.findIndex((point) => {
      const markerX = point.x * rect.width;
      const markerY = point.y * rect.height;
      return Math.hypot(markerX - clickX, markerY - clickY) <= MARKER_TOGGLE_RADIUS_PX;
    });

    if (clickedMarkerIndex >= 0) {
      clearAutoVerifyTimer();
      const nextPoints = points
        .filter((_, index) => index !== clickedMarkerIndex)
        .map((point, index) => ({ ...point, order: index + 1 }));
      setPoints(nextPoints);
      setError("");
      return;
    }

    if (points.length >= challenge.prompt.length) return;
    const nextPoint = normalizeCaptchaPoint(
      event.clientX,
      event.clientY,
      rect,
      points.length + 1,
    );
    const nextPoints = [...points, nextPoint];
    setPoints(nextPoints);
    setError("");
    if (nextPoints.length === challenge.prompt.length) {
      clearAutoVerifyTimer();
      autoVerifyTimerRef.current = window.setTimeout(() => {
        autoVerifyTimerRef.current = null;
        void verifyPoints(nextPoints);
      }, AUTO_VERIFY_DELAY_MS);
    }
  };

  return (
    <>
      {open && (
        <div className="secure-captcha-overlay" role="presentation">
          <section
            aria-labelledby="secure-captcha-title"
            aria-modal="true"
            className="secure-captcha-dialog"
            role="dialog"
          >
            <header className="secure-captcha-dialog__header">
              <p className="secure-captcha-prompt" id="secure-captcha-title">
                {challenge ? (
                  <>
                    请依次点击
                    {challenge.prompt.map((item) => (
                      <span className="secure-captcha-prompt__char" key={item}>
                        "{item}"
                      </span>
                    ))}
                  </>
                ) : loading ? (
                  "正在加载安全验证..."
                ) : (
                  "安全验证加载失败"
                )}
              </p>
              <button
                aria-label="关闭安全验证"
                className="secure-captcha-icon-button"
                onClick={() => onOpenChange(false)}
                type="button"
              >
                <X aria-hidden="true" size={20} />
              </button>
            </header>

            {challenge ? (
              <button
                aria-label={`验证图片，已完成 ${points.length} 次点击`}
                className="secure-captcha-stage"
                disabled={isVerifying || remainingSeconds <= 0}
                onClick={handleImageClick}
                type="button"
              >
                <img
                  alt=""
                  draggable={false}
                  src={`data:image/png;base64,${challenge.image}`}
                />
                {points.map((point) => (
                  <span
                    aria-hidden="true"
                    className="secure-captcha-marker"
                    key={point.order}
                    style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
                  >
                    {point.order}
                  </span>
                ))}
              </button>
            ) : (
              <div
                aria-busy={loading}
                className="secure-captcha-stage secure-captcha-stage--loading"
                role="status"
              >
                <span className="secure-captcha-loading__spinner" aria-hidden="true" />
                <span>{loading ? "正在获取验证图片" : "后端暂时不可用，请稍后重试"}</span>
              </div>
            )}

            {error && <div className="secure-captcha-error" role="alert">{error}</div>}

            <footer className="secure-captcha-dialog__footer">
              <button
                className="secure-captcha-refresh"
                disabled={isVerifying || loading}
                onClick={() => void refresh()}
                type="button"
              >
                <RefreshCw aria-hidden="true" size={14} />
                看不清，换一张
              </button>
              <span className={challenge && remainingSeconds <= 15 ? "secure-captcha-expire is-expiring" : "secure-captcha-expire"}>
                {loading
                  ? "请稍候..."
                  : isVerifying
                    ? "正在验证..."
                    : challenge && remainingSeconds > 0
                      ? `${remainingSeconds} 秒后过期`
                      : challenge
                        ? "验证已过期"
                        : "点击左侧重试"}
              </span>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
