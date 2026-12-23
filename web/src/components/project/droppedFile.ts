import { APIError, type ProjectFile } from "@/api/client";
import { getLocalFilePath } from "@/lib/desktopBridge";
import { DROPPED_ROOT } from "./types";

const limit = 2 * 1024 * 1024;

// Keep the capability scoped to the file that the desktop actually dropped.
export function droppedHandles(transfer: DataTransfer) {
  const handles = new Map<string, Promise<FileSystemHandle | null>>();
  for (const item of transfer.items) {
    if (item.kind !== "file" || item.webkitGetAsEntry()?.isDirectory) continue;
    const file = item.getAsFile();
    if (!file) continue;
    const path = getLocalFilePath(file);
    if (!path) continue;
    const source = item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
    // Chromium only allows requesting the handle during the synchronous drop event.
    if (source.getAsFileSystemHandle) handles.set(path, source.getAsFileSystemHandle().catch(() => null));
  }
  return handles;
}

export async function readDroppedFile(handle: FileSystemFileHandle, path: string): Promise<ProjectFile> {
  const file = await handle.getFile();
  if (file.size > limit) throw new APIError(413, "project_file_too_large");
  const bytes = await file.arrayBuffer();
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new APIError(415, "project_file_not_text");
  }
  if (content.includes("\0")) throw new APIError(415, "project_file_not_text");
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const revision = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  return { rootID: DROPPED_ROOT, path, name: file.name, mime: file.type, content, size: file.size,
    revision, mtime: new Date(file.lastModified).toISOString() };
}

export async function saveDroppedFile(handle: FileSystemFileHandle, path: string, content: string, expectedRevision: string) {
  const current = await readDroppedFile(handle, path);
  if (current.revision !== expectedRevision) throw new APIError(409, "project_file_revision_conflict");
  const encoder = new TextEncoder();
  // TextDecoder strips a UTF-8 BOM. Preserve it, especially for Windows text files.
  const bom = current.size === encoder.encode(current.content).length + 3;
  const bytes = encoder.encode(bom ? "\uFEFF" + content : content);
  if (bytes.length > limit) throw new APIError(413, "project_file_too_large");
  if (content.includes("\0")) throw new APIError(415, "project_file_not_text");
  const stream = await handle.createWritable();
  await stream.write(bytes);
  await stream.close();
  return readDroppedFile(handle, path);
}
