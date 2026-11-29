// LAN HTTP pages do not expose the asynchronous Clipboard API.
export function copyText(text: string): Promise<void> {
  if (typeof navigator.clipboard?.writeText === "function") return navigator.clipboard.writeText(text);
  const previousFocus = document.activeElement;
  const input = document.createElement("textarea");
  input.value = text;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.append(input);
  try {
    input.focus();
    input.select();
    if (!document.execCommand("copy")) return Promise.reject(new Error("clipboard_copy_failed"));
    return Promise.resolve();
  } catch (error) {
    return Promise.reject(error);
  } finally {
    input.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}
