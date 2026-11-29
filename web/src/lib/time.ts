// Session 列表要极短:中文 1分/1时/1天,英文 now/1m/1h/1d。
export function formatRelative(iso: string, locale: string) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) {
    return "";
  }

  const elapsedSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  const units = getShortRelativeUnits(locale);
  if (elapsedSec < 60) {
    return units.now;
  }
  if (elapsedSec < 3600) {
    return `${Math.max(1, Math.floor(elapsedSec / 60))}${units.minute}`;
  }
  if (elapsedSec < 86400) {
    return `${Math.floor(elapsedSec / 3600)}${units.hour}`;
  }
  return `${Math.floor(elapsedSec / 86400)}${units.day}`;
}

function getShortRelativeUnits(locale: string) {
  if (locale.startsWith("zh-TW")) {
    return { now: "現在", minute: "分", hour: "時", day: "天", week: "週" };
  }
  if (locale.startsWith("zh")) {
    return { now: "现在", minute: "分", hour: "时", day: "天", week: "周" };
  }
  if (locale.startsWith("ja")) return { now: "今", minute: "分", hour: "時間", day: "日", week: "週" };
  if (locale.startsWith("ko")) return { now: "지금", minute: "분", hour: "시간", day: "일", week: "주" };
  if (locale.startsWith("es")) return { now: "ahora", minute: " min", hour: " h", day: " d", week: " sem" };
  if (locale.startsWith("de")) return { now: "jetzt", minute: " Min.", hour: " Std.", day: " T.", week: " Wo." };
  if (locale.startsWith("fr")) return { now: "maint.", minute: " min", hour: " h", day: " j", week: " sem" };
  return { now: "now", minute: "m", hour: "h", day: "d", week: "w" };
}

// 消息底部保留时分，并按本地自然日补充日期；近一周优先于跨年判断。
export function formatMessageTime(iso: string, locale: string, now = new Date()) {
  const date = new Date(iso);
  if (Number.isNaN(date.valueOf())) {
    return "";
  }
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  // 将本地年月日映射为日序号，避免夏令时的 23/25 小时日影响边界。
  const calendarDay = (value: Date) => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / 86_400_000;
  const daysAgo = calendarDay(now) - calendarDay(date);
  if (daysAgo === 0) {
    return time;
  }
  if (daysAgo === 1) {
    return `${new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-1, "day")} ${time}`;
  }
  const options: Intl.DateTimeFormatOptions = daysAgo >= 2 && daysAgo <= 6
    ? { weekday: "short" }
    : { month: "short", day: "numeric", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" as const } : {}) };
  return `${new Intl.DateTimeFormat(locale, options).format(date)} ${time}`;
}
