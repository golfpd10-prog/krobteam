export type ChatAttachmentType = "image" | "video" | "file";

// General-purpose media attachment for a chat message -- covers the
// upcoming "Mali sends a generated poster/video" flow as well as arbitrary
// file drops, so the UI doesn't need a special case per media kind. Files
// live on disk under MEDIA_STORAGE_DIR and are served by
// src/app/media/[...path]/route.ts, never inlined into the DB or routed
// through a DB-backed API handler.
export type ChatAttachment = {
  type: ChatAttachmentType;
  url: string;
  thumbnailUrl?: string;
  mimeType: string;
  sizeBytes: number;
  filename: string;
};
