const formatNumber = (value) => {
  const str = value.toString();
  return str[1] ? str : `0${str}`;
};

const formatTime = (date) => {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hour = date.getHours();
  const minute = date.getMinutes();
  const second = date.getSeconds();

  return `${[year, month, day].map(formatNumber).join("/")} ${[
    hour,
    minute,
    second,
  ]
    .map(formatNumber)
    .join(":")}`;
};

const formatChinaDateTime = (input = new Date()) => {
  const toUtcMs = (val) => {
    if (val instanceof Date) {
      const ms = val.getTime();
      return Number.isNaN(ms) ? null : ms;
    }

    if (typeof val === "number") {
      return Number.isFinite(val) ? val : null;
    }

    if (typeof val === "string") {
      const raw = val.trim();
      if (!raw) return null;

      if (/^\d+$/.test(raw)) {
        let ts = parseInt(raw, 10);
        if (raw.length === 10) ts *= 1000;
        return Number.isFinite(ts) ? ts : null;
      }

      const isoNoTz =
        /^(\d{4})-(\d{1,2})-(\d{1,2})T(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d{1,3})?$/.exec(
          raw,
        );
      if (isoNoTz) {
        const year = Number(isoNoTz[1]);
        const month = Number(isoNoTz[2]);
        const day = Number(isoNoTz[3]);
        const hour = Number(isoNoTz[4]);
        const minute = Number(isoNoTz[5]);
        const second = Number(isoNoTz[6] || 0);
        if (
          Number.isFinite(year) &&
          Number.isFinite(month) &&
          Number.isFinite(day) &&
          Number.isFinite(hour) &&
          Number.isFinite(minute) &&
          Number.isFinite(second)
        ) {
          return Date.UTC(year, month - 1, day, hour, minute, second) - 8 * 60 * 60 * 1000;
        }
      }

      if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) {
        const ms = new Date(raw).getTime();
        return Number.isNaN(ms) ? null : ms;
      }

      const m =
        /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(
          raw,
        );
      if (m) {
        const year = Number(m[1]);
        const month = Number(m[2]);
        const day = Number(m[3]);
        const hour = Number(m[4]);
        const minute = Number(m[5]);
        const second = Number(m[6] || 0);
        if (
          Number.isFinite(year) &&
          Number.isFinite(month) &&
          Number.isFinite(day) &&
          Number.isFinite(hour) &&
          Number.isFinite(minute) &&
          Number.isFinite(second)
        ) {
          return Date.UTC(year, month - 1, day, hour, minute, second) - 8 * 60 * 60 * 1000;
        }
      }

      const ms = new Date(raw.replace(/-/g, "/")).getTime();
      return Number.isNaN(ms) ? null : ms;
    }

    const ms = new Date(val).getTime();
    return Number.isNaN(ms) ? null : ms;
  };

  const utcMs = toUtcMs(input);
  if (utcMs === null) return "";

  const china = new Date(utcMs + 8 * 60 * 60 * 1000);

  const year = china.getUTCFullYear();
  const month = formatNumber(china.getUTCMonth() + 1);
  const day = formatNumber(china.getUTCDate());
  const hour = formatNumber(china.getUTCHours());
  const minute = formatNumber(china.getUTCMinutes());
  const second = formatNumber(china.getUTCSeconds());

  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
};

module.exports = { formatTime, formatChinaDateTime };
