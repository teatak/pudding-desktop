import { revealDesktopPath } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
};

export type ImageDownloadResult = {
  saved: boolean;
  filename: string;
  path?: string;
};

export async function downloadImageFile(image: { url: string; name?: string }): Promise<ImageDownloadResult> {
  const response = await fetch(image.url);
  if (!response.ok) {
    throw new Error(`Image fetch failed (${response.status})`);
  }
  const blob = await response.blob();
  const filename = resolveDownloadFilename(image.name, image.url, blob.type);
  const bridge = window.puddingElectronDesktop;
  if (bridge?.saveToDownloads) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    const result = await bridge.saveToDownloads({ filename, data: btoa(binary) });
    return {
      saved: Boolean(result?.saved),
      filename: result?.filename || filename,
      path: result?.path,
    };
  }
  const objectURL = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectURL;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
  return { saved: true, filename };
}

export async function downloadImageWithToast(
  image: { url: string; name?: string },
  t: (key: string) => string,
) {
  try {
    const result = await downloadImageFile(image);
    if (!result.saved) {
      return;
    }
    const savedPath = result.path;
    toast.success(t("imageLightbox.downloaded").replace("{name}", result.filename), {
      action: savedPath
        ? {
            label: t("imageLightbox.showInFolder"),
            onClick: () => {
              void revealDesktopPath(savedPath);
            },
          }
        : undefined,
    });
  } catch {
    toast.error(t("imageLightbox.downloadFailed"));
  }
}

function resolveDownloadFilename(name: string | undefined, url: string, mimeType: string): string {
  const urlBase = filenameFromURL(url);
  const urlExt = extensionOf(urlBase);
  const mimeExt = MIME_EXTENSIONS[mimeType.split(";")[0].trim().toLowerCase()] || "";
  const preferredExt = urlExt || mimeExt || ".png";

  const sanitized = sanitizeFilename(name || "");
  if (sanitized) {
    return extensionOf(sanitized) ? sanitized : `${sanitized}${preferredExt}`;
  }
  const sanitizedURLBase = sanitizeFilename(urlBase);
  if (sanitizedURLBase) {
    return extensionOf(sanitizedURLBase) ? sanitizedURLBase : `${sanitizedURLBase}${preferredExt}`;
  }
  return `image${preferredExt}`;
}

function filenameFromURL(rawURL: string): string {
  try {
    const parsed = new URL(rawURL, window.location.origin);
    const segment = parsed.pathname.split("/").filter(Boolean).pop() || "";
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}

function extensionOf(filename: string): string {
  const match = /\.[a-zA-Z0-9]{1,8}$/.exec(filename);
  return match ? match[0].toLowerCase() : "";
}

function sanitizeFilename(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/^\.+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}
