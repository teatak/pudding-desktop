import { useEffect, useRef } from "react";
import type { Attachment } from "@/api/client";
import { useI18n } from "@/i18n";
import type { DroppedLocalItems } from "@/lib/localFolders";
import { toast } from "@/lib/notifications";

export type DroppedFilesBatch = DroppedLocalItems & {
  attachments?: Attachment[];
  failedFiles?: string[];
  failedFileCount?: number;
  nonce: number;
};

export function useComposerDrop({ droppedFiles, addFiles, addUploadedAttachments, addLocalFolderPaths, focusTextarea }: {
  droppedFiles?: DroppedFilesBatch | null;
  addFiles: (files: File[], options: { sourcePaths: string[] }) => void;
  addUploadedAttachments: (attachments: Attachment[]) => void;
  addLocalFolderPaths: (paths: string[]) => void;
  focusTextarea: () => void;
}) {
  const { t } = useI18n();
  const lastNonce = useRef(0);
  useEffect(() => {
    if (!droppedFiles || droppedFiles.nonce === lastNonce.current) return;
    lastNonce.current = droppedFiles.nonce;
    if (droppedFiles.files.length > 0) {
      addFiles(droppedFiles.files, { sourcePaths: droppedFiles.fileSourcePaths });
    }
    if (droppedFiles.attachments && droppedFiles.attachments.length > 0) {
      addUploadedAttachments(droppedFiles.attachments);
    }
    if (droppedFiles.folderPaths.length > 0) {
      addLocalFolderPaths(droppedFiles.folderPaths);
    }
    if (droppedFiles.failedFileCount) {
      toast.error(dropFailedMessage(droppedFiles.failedFiles, t));
    }
    if (droppedFiles.folderPathUnavailable) {
      toast.error(t("composer.folderDropPathUnavailable"));
    }
    focusTextarea();
  }, [addFiles, addLocalFolderPaths, addUploadedAttachments, droppedFiles, focusTextarea, t]);
}

function dropFailedMessage(paths: string[] | undefined, t: (key: string) => string) {
  const names = (paths || []).map(pathBaseName).filter(Boolean).slice(0, 3);
  if (names.length === 0) return t("composer.uploadFailed");
  return `${names.join(", ")}: ${t("composer.uploadFailed")}`;
}

function pathBaseName(path: string) {
  const normalized = path.replaceAll("\\", "/").replace(/\/+$/, "");
  const name = normalized.split("/").pop();
  return name || path;
}
