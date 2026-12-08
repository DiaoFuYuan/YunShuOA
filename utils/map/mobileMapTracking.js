// 仅在协同地图前台页面使用；不启动后台定位，不保存或上传轨迹。
let activeRun = null;

function startMobileMapTracking(onPosition, onError, runtime = typeof wx === "undefined" ? null : wx) {
  if (activeRun) activeRun();
  let stopped = false;
  let requested = false;
  let pending = null;
  let flushTimer = null;
  let lastSent = 0;
  let failed = false;
  let startupTimer = null;
  const reportError = (error) => {
    if (!stopped && !failed) { failed = true; onError(String(error?.errMsg || error?.message || error?.errCode || '连续定位不可用').slice(0, 180)); }
  };
  const flush = () => {
    flushTimer = null;
    if (stopped || !pending) return;
    const next = pending;
    pending = null;
    lastSent = Date.now();
    failed = false;
    onPosition(next);
  };
  const changed = (result) => {
    if (stopped) return;
    const { longitude, latitude } = result || {};
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)
      || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return;
    pending = { longitude, latitude, timestamp: Date.now() };
    const delay = 1000 - (Date.now() - lastSent);
    if (delay <= 0) { clearTimeout(flushTimer); flush(); }
    else if (!flushTimer) flushTimer = setTimeout(flush, delay);
  };
  const error = (result) => {
    pending = null;
    clearTimeout(flushTimer);
    flushTimer = null;
    reportError(result);
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(flushTimer);
    clearTimeout(startupTimer);
    pending = null;
    runtime?.offLocationChange?.(changed);
    runtime?.offLocationChangeError?.(error);
    if (activeRun === stop) {
      activeRun = null;
      if (requested) runtime?.stopLocationUpdate?.({});
    }
  };
  activeRun = stop;
  if (!runtime?.startLocationUpdate || !runtime?.onLocationChange || !runtime?.offLocationChange || !runtime?.stopLocationUpdate) {
    reportError();
    stop();
    return stop;
  }
  try {
    runtime.onLocationChange(changed);
    runtime.onLocationChangeError?.(error);
    requested = true;
    startupTimer = setTimeout(() => { reportError({ message: 'startLocationUpdate 超过 15 秒未回调' }); stop(); }, 15_000);
    runtime.startLocationUpdate({
      type: "gcj02",
      success: () => {
        clearTimeout(startupTimer);
        // 页面离开期间权限请求才结束时，关闭迟到的定位，但不干扰新的前台会话。
        if (stopped && !activeRun) runtime.stopLocationUpdate({});
      },
      fail: (error) => { reportError(error); stop(); },
    });
  } catch (error) { reportError(error); stop(); }
  return stop;
}

module.exports = { startMobileMapTracking };
