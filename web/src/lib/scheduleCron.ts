import cronstrue from "cronstrue";
import "cronstrue/locales/zh_CN";
import "cronstrue/locales/zh_TW";
import "cronstrue/locales/de";
import "cronstrue/locales/es";
import "cronstrue/locales/fr";
import "cronstrue/locales/ja";
import "cronstrue/locales/ko";

// cRonstrue also describes Quartz syntax and Sunday=7. Don't preview
// extensions that the daemon's five-field calendar does not accept.
const term = /^(?:\*|(?:\d+|[a-z]{3})(?:-(?:\d+|[a-z]{3}))?)(?:\/[1-9]\d*)?$/i;

export function describeCron(
  expression: string,
  locale: string,
  t: (key: string, values?: Record<string, number>) => string,
) {
  const fields = expression.trim().split(/\s+/);
  if (expression.length > 256 || fields.length !== 5 ||
      fields.some((field) => field.split(",").some((part) => !term.test(part))) ||
      fields[4].split(",").some((part) => part.split("/")[0].split("-").some((day) => Number(day) > 6)))
    return "";
  if (/^\d{1,2}$/.test(fields[0]) && Number(fields[0]) < 60 && fields.slice(1).every((f) => f === "*")) {
    const minute = Number(fields[0]);
    return minute ? t("schedule.cronMinute", { minute }) : t("schedule.cronHourly");
  }
  try {
    return cronstrue.toString(fields.join(" "), {
      locale: locale.replace("-", "_"),
      use24HourTimeFormat: true,
      logicalAndDayFields: false,
    });
  } catch {
    // Partial expressions are normal while typing. Core validates on save.
    return "";
  }
}
