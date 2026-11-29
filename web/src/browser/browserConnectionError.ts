export function browserConnectionError(code = "") {
  const name = code.replace(/^net::/, "");
  if (name === "browser_renderer_crashed") return {kind: "crashed", titleKey: "browser.errorCrashedTitle", descriptionKey: "browser.errorCrashed"};
  if (name === "browser_renderer_unresponsive") return {kind: "unresponsive", titleKey: "browser.errorUnresponsiveTitle", descriptionKey: "browser.errorUnresponsive"};
  let kind = "generic";
  if (name === "ERR_CERT_DATE_INVALID") kind = "certificateDate";
  else if (name === "ERR_CERT_COMMON_NAME_INVALID") kind = "certificateName";
  else if (name.startsWith("ERR_CERT_")) kind = "certificate";
  else if (name.startsWith("ERR_SSL_") || name.startsWith("ERR_TLS_")) kind = "tls";
  else if (["ERR_NAME_NOT_RESOLVED", "ERR_NAME_RESOLUTION_FAILED"].includes(name)) kind = "dns";
  else if (name === "ERR_INTERNET_DISCONNECTED") kind = "offline";
  else if (["ERR_CONNECTION_TIMED_OUT", "ERR_TIMED_OUT"].includes(name)) kind = "timeout";
  else if (name === "ERR_CONNECTION_REFUSED") kind = "refused";
  else if (["ERR_CONNECTION_RESET", "ERR_CONNECTION_CLOSED", "ERR_NETWORK_CHANGED"].includes(name)) kind = "interrupted";
  else if (/PROXY|TUNNEL/.test(name)) kind = "proxy";
  else if (name.startsWith("ERR_BLOCKED_")) kind = "blocked";
  return {kind, titleKey: kind.startsWith("certificate") ? "browser.connectionCertificateError" : "browser.connectionError", descriptionKey: `browser.connectionError_${kind}`};
}
