"use client";

import { useSearchParams } from "next/navigation";
import {
  Suspense,
  useRef,
  useState,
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

const FB_ERROR_MESSAGES: Record<string, string> = {
  invalid_state:
    "เซสชันเชื่อมต่อหมดอายุหรือไม่ถูกต้อง กรุณาลองเชื่อมต่อใหม่",
  no_pages:
    "ไม่พบ Facebook Page ที่บัญชีนี้เป็นแอดมินอยู่",
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export default function PublishingManager(props: {
  initialAccounts: SocialAccountSummary[];
}) {
  return (
    <Suspense fallback={null}>
      <PublishingManagerInner {...props} />
    </Suspense>
  );
}

function PublishingManagerInner({
  initialAccounts,
}: {
  initialAccounts: SocialAccountSummary[];
}) {
  const searchParams = useSearchParams();
  const fbConnected = searchParams.get("fb_connected");
  const fbError = searchParams.get("fb_error");

  const [accounts] = useState(initialAccounts);
  const [selectedAccountId, setSelectedAccountId] =
    useState<number | null>(
      initialAccounts[0]?.id ?? null,
    );
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(
    null,
  );
  const [isPosting, setIsPosting] = useState(false);
  const [lastResult, setLastResult] =
    useState<PostResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handlePost(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setError(null);
    setLastResult(null);

    const file = fileInputRef.current?.files?.[0];

    if (!file) {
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
      formData.append("file", file);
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

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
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
    <div className="space-y-5">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[15px] font-bold text-owner-ink">
              Publishing -- Facebook
            </div>
            <div className="text-[12.5px] text-owner-ink-2">
              เชื่อมต่อ Facebook Page แล้วโพสต์รูป/วิดีโอได้ตรงจากหน้านี้
            </div>
          </div>

          <a
            href="/api/app/publishing/facebook/connect"
            className="rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
          >
            {accounts.length > 0
              ? "เชื่อมต่อ Page เพิ่ม"
              : "เชื่อมต่อ Facebook Page"}
          </a>
        </div>

        {fbConnected ? (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
            เชื่อมต่อสำเร็จ {fbConnected} Page
          </p>
        ) : null}

        {fbError ? (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
            {FB_ERROR_MESSAGES[fbError] ?? fbError}
          </p>
        ) : null}
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5 text-[13px] text-owner-ink-2">
          ยังไม่ได้เชื่อมต่อ Facebook Page กดปุ่ม
          &quot;เชื่อมต่อ Facebook Page&quot; ด้านบนเพื่อเริ่ม
        </div>
      ) : (
        <form
          onSubmit={handlePost}
          className="space-y-3 rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5"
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
                <option
                  key={account.id}
                  value={account.id}
                >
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
              accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm"
              disabled={isPosting}
              className="mt-1 w-full text-[13px]"
            />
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
      )}

      {accounts.length > 0 ? (
        <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
          <div className="text-[13px] font-bold text-owner-ink">
            Page ที่เชื่อมต่อไว้
          </div>

          <ul className="mt-2 space-y-1.5">
            {accounts.map((account) => (
              <li
                key={account.id}
                className="text-[12.5px] text-owner-ink-2"
              >
                {account.pageName} -- เชื่อมต่อเมื่อ{" "}
                {formatDate(account.connectedAt)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
