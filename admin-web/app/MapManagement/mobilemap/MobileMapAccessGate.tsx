import { useState } from "react";
import { isWechatBrowser, returnToMiniProgram } from "./MobileMapWechat";
import { MobileMapLoading } from "./MobileMapLoading";

type AccessGateProps = { state: "checking" | "denied" | "error"; message: string; onRetry(): void };

export function MobileMapAccessGate({ state, message, onRetry }: AccessGateProps) {
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState("");
  const canReturn = isWechatBrowser();
  const reenter = async () => {
    if (returning) return;
    setReturning(true);
    setReturnError("");
    try { await returnToMiniProgram(); }
    catch (error) { setReturnError(error instanceof Error ? error.message : "请返回小程序重新进入"); }
    finally { setReturning(false); }
  };
  if (state === "checking") {
    return <main className="mobile-map-access" aria-label="加载地图"><MobileMapLoading /></main>;
  }
  return (
    <main className="mobile-map-access" aria-label="任务地图访问验证">
      <section className="mobile-map-access__content" role="status" aria-live="polite">
        <h1>{state === "denied" ? "请先登录" : "暂时无法进入"}</h1>
        <p>{returnError || (state === "denied"
          ? "请从微信小程序进入，登录后查看您的任务点位" : message)}</p>
        {state === "error" && <button type="button" onClick={onRetry}>重试</button>}
        {state === "denied" && canReturn && (
          <button type="button" disabled={returning} onClick={() => void reenter()}>{returning ? "正在返回…" : "返回小程序验证登录"}</button>
        )}
      </section>
    </main>
  );
}
