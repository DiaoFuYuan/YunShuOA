const visitTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** 统一按北京时间展示服务端时间，缺失或无效时间不补造。 */
export function formatVisitTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const parts = Object.fromEntries(visitTimeFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function VisitTime({ value, className }: { value: string | null; className?: string }) {
  const text = formatVisitTime(value);
  return text === "—"
    ? <span className={className} title="无触客时间">—</span>
    : <time className={className} dateTime={value!} title="触客时间（北京时间）">{text}</time>;
}
