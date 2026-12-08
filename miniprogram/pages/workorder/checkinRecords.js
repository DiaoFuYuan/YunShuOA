const { getLatestNotAtHomeVisitTime } = require('../../utils/workOrder/visitHistory');
const { formatVisitTime, parseVisitTime } = require('../../utils/workOrder/visitHistoryTimes');

function formatCheckinLabel(checkedInAt, now = new Date()) {
  const date = parseVisitTime(checkedInAt);
  if (!date) return '';
  const elapsed = now.getTime() - date.getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return '';
  if (elapsed <= 2 * 60 * 60 * 1000) {
    const minutes = Math.floor(elapsed / (60 * 1000));
    if (minutes === 0) return '1分钟内已打卡';
    if (minutes === 30) return '半小时前已打卡';
    if (minutes < 60) return `${minutes}分钟前已打卡`;
    return `${Math.floor(minutes / 60)}小时前已打卡`;
  }

  const day = (value) => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  const daysAgo = Math.round((day(now) - day(date)) / (24 * 60 * 60 * 1000));
  if (daysAgo === 0) return `今天（${formatVisitTime(date).slice(11, 16)}）已打卡`;
  if (daysAgo === 1) return '昨天已打卡';
  return `${daysAgo}天前已打卡`;
}

function withCheckinRecords(items, progressByTask = {}, now = new Date()) {
  return (Array.isArray(items) ? items : []).map((item) => {
    const checkedInAt = item.sourceType === 'wifi-task' && item.statusClass === 'todo'
      ? getLatestNotAtHomeVisitTime(progressByTask[String(item.taskId)], item.pointId) : '';
    return { ...item, checkedInAt, checkinLabel: formatCheckinLabel(checkedInAt, now) };
  });
}

module.exports = {
  formatCheckinLabel,
  withCheckinRecords,
};
