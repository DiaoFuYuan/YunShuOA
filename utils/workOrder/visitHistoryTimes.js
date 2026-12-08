// 仅解析和展示服务端时间；旧记录空值不从设备时间或本机缓存补齐。
function parseVisitTime(value) {
  if (!value) return null;
  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'string') {
    const parts = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
    if (parts) {
      // 按本地时间构造，兼容手机对 YYYY-MM-DD HH:mm:ss 的解析差异。
      const [year, month, day, hour, minute, second] = parts.slice(1).map((part) => Number(part || 0));
      date = new Date(year, month - 1, day, hour, minute, second);
      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
        || date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second) return null;
    } else if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value.trim())) {
      date = new Date(value.trim());
    }
  }
  return date && Number.isFinite(date.getTime()) ? date : null;
}

function formatVisitTime(value) {
  const date = parseVisitTime(value);
  if (!date) return '';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

module.exports = { formatVisitTime, parseVisitTime };
