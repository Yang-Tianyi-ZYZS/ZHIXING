import type { FolderPreview, SyncStatus } from "../api";

// Require an affirmative choice even for a new folder and a library with
// no tasks. It may still contain focus history or deletion records.
export function connectAfterReview(preview: FolderPreview | undefined, approved: boolean,
  status?: Pick<SyncStatus, "library">) {
  if (!approved || !status || !preview?.confirmation ||
      (status.library && status.library !== preview.library)) return;
  return { path: preview.path, library: preview.library, token: preview.confirmation };
}
