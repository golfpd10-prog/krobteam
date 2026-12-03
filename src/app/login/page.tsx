"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";

import LegalFooterLinks from "@/components/layout/LegalFooterLinks";

type LoginResponse = {
  redirectTo: string;
};

type ErrorResponse = {
  error?: string;
  message?: string;
  requiresVerification?: boolean;
};

// `next` comes straight from the query string, so it must be validated
// before router.push() ever sees it -- otherwise /login?next=https://evil.com
// or the protocol-relative /login?next=//evil.com (and the /\evil.com
// backslash variant some browsers still normalize to //evil.com) would
// send a just-authenticated user off to an attacker-controlled site. A
// plain startsWith("/") check also misses a control character like a
// tab or newline (/login?next=/%09/evil.com) that the browser strips,
// turning "/\t/evil.com" into "//evil.com" after the fact -- rejecting
// control characters and backslashes up front, then re-resolving what
// is left through the URL constructor and comparing origins, catches
// that case too. Only an in-app absolute path is accepted; anything
// else falls back to the role-correct redirectTo the login API already
// computed.
function isSafeRedirectPath(path: string | null): path is string {
  if (!path || !path.startsWith("/") || /[\u0000-\u001F\\]/.test(path)) {
    return false;
  }

  try {
    const url = new URL(path, window.location.origin);
    return url.origin === window.location.origin;
  } catch {
    return false;
  }
}

const VERIFY_BANNER_TEXT: Record<string, { text: string; tone: "success" | "error" }> = {
  ok: { text: "ยืนยันอีเมลสำเร็จ กรุณาเข้าสู่ระบบ", tone: "success" },
  invalid: { text: "ลิงก์ยืนยันไม่ถูกต้อง", tone: "error" },
  expired: { text: "ลิงก์ยืนยันหมดอายุแล้ว กรุณาขอส่งอีเมลยืนยันอีกครั้งหลังเข้าสู่ระบบ", tone: "error" },
  already_used: { text: "ลิงก์นี้ถูกใช้ไปแล้ว", tone: "error" },
  missing_token: { text: "ลิงก์ยืนยันไม่ถูกต้อง", tone: "error" },
};

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const verifyStatus = searchParams.get("verify");
  const verifyBanner = verifyStatus ? VERIFY_BANNER_TEXT[verifyStatus] : null;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);

  async function handleResend() {
    setIsResending(true);
    setResendStatus(null);

    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const body = (await response.json()) as { message?: string };
      setResendStatus(body.message ?? "ส่งอีเมลยืนยันแล้ว");
    } catch {
      setResendStatus("ไม่สามารถส่งอีเมลยืนยันได้ กรุณาลองใหม่ภายหลัง");
    } finally {
      setIsResending(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError(null);
    setNeedsVerification(false);
    setResendStatus(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const body = (await response.json()) as
        | LoginResponse
        | ErrorResponse;

      if (!response.ok) {
        const errorBody = body as ErrorResponse;

        if (errorBody.requiresVerification) {
          setNeedsVerification(true);
        }

        throw new Error(
          errorBody.message ||
            errorBody.error ||
            "ไม่สามารถเข้าสู่ระบบได้",
        );
      }

      const { redirectTo } = body as LoginResponse;

      const rawNext = new URLSearchParams(
        window.location.search,
      ).get("next");
      const next = isSafeRedirectPath(rawNext) ? rawNext : null;

      router.push(next || redirectTo);
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างเข้าสู่ระบบ",
      );
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <p className="text-lg font-bold tracking-tight text-slate-950">
            KrobTeam
          </p>

          <p className="mt-1 text-sm text-slate-600">
            เข้าสู่ระบบเพื่อดำเนินการต่อ
          </p>
        </div>

        {verifyBanner ? (
          <p
            className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${
              verifyBanner.tone === "success"
                ? "bg-emerald-50 text-emerald-800"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            {verifyBanner.text}
          </p>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="email"
              className="text-sm font-bold text-slate-800"
            >
              อีเมล
            </label>

            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={isSubmitting}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="password"
              className="text-sm font-bold text-slate-800"
            >
              รหัสผ่าน
            </label>

            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) =>
                setPassword(event.target.value)
              }
              disabled={isSubmitting}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            />
          </div>

          {error ? (
            <p className="text-sm font-semibold text-red-700">
              {error}
            </p>
          ) : null}

          {needsVerification ? (
            <div className="rounded-xl bg-slate-50 p-3">
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={isResending}
                className="text-sm font-bold text-emerald-700 hover:underline disabled:text-slate-400"
              >
                {isResending ? "กำลังส่ง..." : "ส่งอีเมลยืนยันอีกครั้ง"}
              </button>

              {resendStatus ? (
                <p className="mt-2 text-xs text-slate-600">{resendStatus}</p>
              ) : null}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-11 w-full rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isSubmitting ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          ยังไม่มีบัญชี?{" "}
          <a href="/signup" className="font-bold text-emerald-700 hover:underline">
            สมัครสมาชิก
          </a>
        </p>
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white px-6 py-4">
        <LegalFooterLinks />
      </div>
    </div>
  );
}
