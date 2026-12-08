export function MobileMapLoading() {
  return (
    <section className="mobile-map-loading" role="status" aria-live="polite">
      <div className="mobile-map-loading__spinner" aria-hidden="true" />
      <span>正在加载中</span>
    </section>
  );
}
