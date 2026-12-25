export function toolAttachmentsRenderInside(name: string | undefined) {
  // builtin_attachment_read_image is display-only for canonical history; the backend no longer registers it.
  return name === "builtin_media_read"
    || name === "builtin_attachment_read_image"
    || isInspectionScreenshotTool(name);
}

export function isInspectionScreenshotTool(name: string | undefined) {
  return name === "builtin_browser_screenshot"
    || name === "builtin_desktop_screenshot"
    || name === "builtin_computer_observe"
    || name === "builtin_computer_act"
    || name === "widget_inspect";
}

export function attachmentIdentity(attachment: { attachmentKey?: string; id: string; url?: string }) {
  return attachment.attachmentKey || attachment.url || attachment.id;
}
