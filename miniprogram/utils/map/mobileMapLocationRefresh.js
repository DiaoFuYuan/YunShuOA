// 连续定位静默时补取一次真实原生位置；仅前台运行，不刷新旧坐标的时间戳。
function startMobileMapLocationRefresh(getLocation, publish, now = Date.now) {
  let stopped = false;
  let pending = false;
  let lastFix = now();
  let lastAttempt = now();
  const observe = (location) => {
    if (!stopped && !location.error && Number.isFinite(location.timestamp)) lastFix = Math.max(lastFix, location.timestamp);
  };
  const timer = setInterval(async () => {
    if (stopped || pending || now() - lastFix < 8_000 || now() - lastAttempt < 10_000) return;
    pending = true;
    lastAttempt = now();
    const baseline = lastFix;
    try {
      const location = await getLocation();
      // 连续定位已恢复时，忽略并发单次定位的迟到结果（尤其不能用失败覆盖成功）。
      if (!stopped && lastFix === baseline) { observe(location); publish(location); }
    } catch {
      if (!stopped && lastFix === baseline) publish({ error: true, timestamp: now() });
    } finally { pending = false; }
  }, 1000);
  return { observe, stop() { stopped = true; clearInterval(timer); } };
}
module.exports = { startMobileMapLocationRefresh };
