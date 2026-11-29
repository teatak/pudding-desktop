const {nativeText} = require("./native-i18n.cjs");

function startupErrorOptions(error, locale, logsDir) {
  const reason = String(error?.message || error);
  const newer = reason.includes("database schema is newer than this application");
  return {type: "error", title: nativeText(locale, "startupFailedTitle"),
    message: nativeText(locale, newer ? "startupSchemaTooNew" : "startupFailedMessage"),
    detail: `${reason.slice(0, 1500)}\n\n${nativeText(locale, "startupLogs")}: ${logsDir}`,
    buttons: [nativeText(locale, "showLogs"), nativeText(locale, "startupClose")],
    defaultId: 1, cancelId: 1, noLink: true};
}

module.exports = {startupErrorOptions};
