import { KeyRound, ShieldCheck, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  type MfaChallenge,
  verifyRecoveryMfa,
  verifyTotpMfa,
} from "../Api/LoginApi";

type MfaDialogProps = {
  challenge: MfaChallenge;
  onCancel: () => void;
  onComplete: (token: string) => void;
};

type MfaMode = "totp" | "recovery";

export function MfaDialog({
  challenge,
  onCancel,
  onComplete,
}: MfaDialogProps) {
  const initialMode: MfaMode = challenge.availableMethods.includes("totp")
    ? "totp"
    : "recovery";
  const [mode, setMode] = useState<MfaMode>(initialMode);
  const [code, setCode] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(challenge.expiresIn);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemainingSeconds((current) => Math.max(0, current - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const switchMode = (nextMode: MfaMode) => {
    setMode(nextMode);
    setCode("");
    setError("");
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (remainingSeconds <= 0) {
      setError("认证事务已过期，请重新登录");
      return;
    }
    if (mode === "totp" && !/^\d{6}$/.test(code)) {
      setError("请输入认证器中的6位动态码");
      return;
    }
    if (mode === "recovery" && code.trim().length < 8) {
      setError("请输入有效的恢复码");
      return;
    }

    setIsSubmitting(true);
    setError("");
    try {
      const token = mode === "totp"
        ? await verifyTotpMfa(challenge.transactionId, code)
        : await verifyRecoveryMfa(challenge.transactionId, code.trim());
      onComplete(token);
    } catch (err: any) {
      setCode("");
      setError(err?.message || "多因素认证失败");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="secure-captcha-overlay" role="presentation">
      <section
        aria-labelledby="mfa-dialog-title"
        aria-modal="true"
        className="mfa-dialog"
        role="dialog"
      >
        <header className="mfa-dialog__header">
          <span className="mfa-dialog__icon" aria-hidden="true">
            <ShieldCheck size={26} />
          </span>
          <div>
            <h2 id="mfa-dialog-title">二次身份验证</h2>
            <p>密码验证已通过，请完成第二重验证</p>
          </div>
          <button
            aria-label="取消二次验证"
            className="secure-captcha-icon-button"
            onClick={onCancel}
            type="button"
          >
            <X aria-hidden="true" size={20} />
          </button>
        </header>

        <form onSubmit={handleSubmit}>
          <label className="mfa-dialog__field">
            <span>{mode === "totp" ? "6位动态验证码" : "一次性恢复码"}</span>
            <div>
              <KeyRound aria-hidden="true" size={19} />
              <input
                autoComplete="one-time-code"
                autoFocus
                inputMode={mode === "totp" ? "numeric" : "text"}
                maxLength={mode === "totp" ? 6 : 64}
                placeholder={mode === "totp" ? "000000" : "请输入恢复码"}
                value={code}
                onChange={(event) => {
                  const value = mode === "totp"
                    ? event.target.value.replace(/\D/g, "").slice(0, 6)
                    : event.target.value;
                  setCode(value);
                  setError("");
                }}
              />
            </div>
          </label>

          <div className="mfa-dialog__meta">
            <span className={remainingSeconds <= 30 ? "is-expiring" : ""}>
              {remainingSeconds > 0
                ? `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, "0")} 后过期`
                : "认证事务已过期"}
            </span>
            <button
              onClick={() => switchMode(mode === "totp" ? "recovery" : "totp")}
              type="button"
            >
              {mode === "totp" ? "使用恢复码" : "使用动态验证码"}
            </button>
          </div>

          {error && <div className="secure-captcha-error" role="alert">{error}</div>}

          <button
            className="mfa-dialog__submit"
            disabled={isSubmitting || remainingSeconds <= 0}
            type="submit"
          >
            {isSubmitting ? "验证中..." : "确认并登录"}
          </button>
        </form>
      </section>
    </div>
  );
}
