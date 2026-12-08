import { useEffect, useId, useRef } from "react";

export function MobileMapNotice({ message, onClose, title = "定位提示" }: { message: string; onClose(): void; title?: string }) {
  const titleId = useId();
  const messageId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);

  return (
    <div className="mobile-map-notice" onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key === "Tab") { event.preventDefault(); confirmRef.current?.focus(); }
    }}>
      <section className="mobile-map-notice__panel" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
        <div className="mobile-map-notice__content">
          <h2 id={titleId}>{title}</h2>
          <p id={messageId}>{message}</p>
        </div>
        <button ref={confirmRef} type="button" onClick={onClose}>好</button>
      </section>
    </div>
  );
}
