"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";

export type SocialAccountSummary = {
  id: number;
  pageId: string;
  pageName: string;
  connectedAt: string;
};

type PostResult = {
  facebookPostId: string;
  mediaUrl: string;
};

const ACCEPTED_FILE_TYPES =
  "image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kb = bytes / 1024;

  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }

  return `${(kb / 1024).toFixed(1)} MB`;
}

function CloudUploadIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      className="h-8 w-8 text-owner-ink-2"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M7 16a4 4 0 0 1-1-7.874A5 5 0 0 1 15.9 6.1 4.5 4.5 0 0 1 17.5 15"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 12v8m0-8-3 3m3-3 3 3"
      />
    </svg>
  );
}

function VideoIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      className="h-8 w-8 text-owner-ink-2"
    >
      <rect
        x="2.5"
        y="6"
        width="13"
        height="12"
        rx="2"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m21.5 8-6 4 6 4V8Z"
      />
    </svg>
  );
}

export default function PublishingManager({
  initialAccounts,
}: {
  initialAccounts: SocialAccountSummary[];
}) {
  const [accounts] = useState(initialAccounts);
  const [selectedAccountId, setSelectedAccountId] =
    useState<number | null>(
      initialAccounts[0]?.id ?? null,
    );
  const [caption, setCaption] = useState("");
  const [selectedFile, setSelectedFile] =
    useState<File | null>(null);
  const [isDraggingOver, setIsDraggingOver] =
    useState(false);
  const [error, setError] = useState<string | null>(
    null,
  );
  const [isPosting, setIsPosting] = useState(false);
  const [lastResult, setLastResult] =
    useState<PostResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Derived during render (not effect+setState) so creating the object
  // URL can't trigger an extra render cycle -- only the cleanup (revoking
  // the previous URL) needs an effect, and that never calls setState.
  const previewUrl = useMemo(() => {
    if (
      !selectedFile ||
      !selectedFile.type.startsWith("image/")
    ) {
      return null;
    }

    return URL.createObjectURL(selectedFile);
  }, [selectedFile]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  function pickFile() {
    fileInputRef.current?.click();
  }

  function clearFile() {
    setSelectedFile(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleFileInputChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
  }

  function handleDrop(
    event: DragEvent<HTMLDivElement>,
  ) {
    event.preventDefault();
    setIsDraggingOver(false);

    const file = event.dataTransfer.files?.[0];

    if (file) {
      setSelectedFile(file);
    }
  }

  async function handlePost(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setError(null);
    setLastResult(null);

    if (!selectedFile) {
      setError("กรุณาเลือกไฟล์รูปหรือวิดีโอ");
      return;
    }

    if (selectedAccountId === null) {
      setError("กรุณาเชื่อมต่อ Facebook Page ก่อน");
      return;
    }

    setIsPosting(true);

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("caption", caption);
      formData.append(
        "socialAccountId",
        String(selectedAccountId),
      );

      const response = await fetch(
        "/api/app/publishing/post",
        { method: "POST", body: formData },
      );

      const body = (await response.json()) as {
        facebookPostId?: string;
        mediaUrl?: string;
        error?: string;
      };

      if (
        !response.ok ||
        !body.facebookPostId ||
        !body.mediaUrl
      ) {
        throw new Error(
          body.error || "โพสต์ไม่สำเร็จ",
        );
      }

      setLastResult({
        facebookPostId: body.facebookPostId,
        mediaUrl: body.mediaUrl,
      });
      setCaption("");
      clearFile();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างโพสต์",
      );
    } finally {
      setIsPosting(false);
    }
  }

  return (
    <form
      onSubmit={handlePost}
      className="space-y-3 rounded-[18px] shadow-[0_10px_30px_rgba(16,25,54,0.04)] border border-owner-border bg-owner-surface px-5 py-4.5"
    >
      <div className="text-[14px] font-bold text-owner-ink">
        โพสต์ไปที่ Facebook
      </div>

      <div>
        <label className="text-[12.5px] font-semibold text-owner-ink-2">
          Page
        </label>
        <select
          value={selectedAccountId ?? ""}
          onChange={(event) =>
            setSelectedAccountId(
              Number(event.target.value),
            )
          }
          disabled={isPosting}
          className="mt-1 min-h-10 w-full rounded-lg border border-owner-border px-3 text-[13.5px] outline-none focus:border-owner-brand"
        >
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.pageName}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="text-[12.5px] font-semibold text-owner-ink-2">
          รูปหรือวิดีโอ
        </label>

        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_FILE_TYPES}
          disabled={isPosting}
          onChange={handleFileInputChange}
          className="hidden"
        />

        {selectedFile ? (
          <div className="mt-1 flex items-center gap-3 rounded-[14px] border border-owner-border px-4 py-3">
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewUrl}
                alt={selectedFile.name}
                className="h-16 w-16 shrink-0 rounded-lg object-cover"
              />
            ) : (
              <VideoIcon />
            )}

            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-owner-ink">
                {selectedFile.name}
              </div>
              <div className="text-[12px] text-owner-ink-2">
                {formatFileSize(selectedFile.size)}
              </div>
            </div>

            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={pickFile}
                disabled={isPosting}
                className="rounded-lg border border-owner-border px-2.5 py-1.5 text-[12px] font-semibold text-owner-ink hover:bg-owner-plane"
              >
                เปลี่ยนไฟล์
              </button>
              <button
                type="button"
                onClick={clearFile}
                disabled={isPosting}
                className="rounded-lg border border-owner-border px-2.5 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-50"
              >
                ลบ
              </button>
            </div>
          </div>
        ) : (
          <div
            onClick={pickFile}
            onDragOver={(event) => {
              event.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setIsDraggingOver(false);
            }}
            onDrop={handleDrop}
            className={`mt-1 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed px-4 py-8 text-center transition-colors ${
              isDraggingOver
                ? "border-owner-brand bg-owner-brand/5"
                : "border-owner-border hover:border-owner-brand"
            }`}
          >
            <CloudUploadIcon />
            <p className="text-[13px] font-semibold text-owner-ink">
              ลากไฟล์มาวาง หรือคลิกเพื่อเลือก
            </p>
            <p className="text-[11.5px] text-owner-ink-2">
              รองรับรูป (jpg/png/gif/webp) และวิดีโอ
              (mp4/mov/webm)
            </p>
          </div>
        )}
      </div>

      <div>
        <label className="text-[12.5px] font-semibold text-owner-ink-2">
          ข้อความประกอบโพสต์
        </label>
        <textarea
          rows={4}
          value={caption}
          onChange={(event) =>
            setCaption(event.target.value)
          }
          disabled={isPosting}
          className="mt-1 w-full rounded-lg border border-owner-border px-3 py-2 text-[13.5px] outline-none focus:border-owner-brand"
        />
      </div>

      {error ? (
        <p className="text-[13px] font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      {lastResult ? (
        <p className="text-[13px] font-semibold text-emerald-700">
          โพสต์สำเร็จ Facebook Post ID:{" "}
          {lastResult.facebookPostId}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={isPosting}
        className="rounded-lg bg-owner-brand px-4 py-2 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
      >
        {isPosting ? "กำลังโพสต์..." : "โพสต์"}
      </button>
    </form>
  );
}
