"use client";

import { useState, type FormEvent } from "react";

import LegalFooterLinks from "@/components/layout/LegalFooterLinks";

type SignupResponse = {
  message: string;
  emailSent: boolean;
};

type ErrorResponse = {
  error?: string;
  message?: string;
};

export default function SignupPage() {
  const [businessName, setBusinessName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<SignupResponse | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName,
          email,
          password,
          phone: phone || undefined,
        }),
      });

      const body = (await response.json()) as SignupResponse | ErrorResponse;

      if (!response.ok) {
        const errorBody = body as ErrorResponse;

        throw new Error(
          errorBody.message || errorBody.error || "ไม่สามารถสมัครสมาชิกได้",
        );
      }

      setResult(body as SignupResponse);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างสมัครสมาชิก",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (result) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <p className="text-lg font-bold tracking-tight text-slate-950">
            KrobTeam
          </p>

          <p className="mt-4 text-sm text-slate-700">{result.message}</p>

          <a
            href="/login"
            className="mt-6 inline-block text-sm font-bold text-emerald-700 hover:underline"
          >
            ไปหน้าเข้าสู่ระบบ
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-16">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <p className="text-lg font-bold tracking-tight text-slate-950">
            KrobTeam
          </p>

          <p className="mt-1 text-sm text-slate-600">
            สมัครใช้งานฟรี เริ่มต้นได้ทันที
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="businessName"
              className="text-sm font-bold text-slate-800"
            >
              ชื่อร้านหรือธุรกิจ
            </label>

            <input
              id="businessName"
              type="text"
              required
              value={businessName}
              onChange={(event) => setBusinessName(event.target.value)}
              disabled={isSubmitting}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            />
          </div>

          <div>
            <label htmlFor="email" className="text-sm font-bold text-slate-800">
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
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={isSubmitting}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            />

            <p className="mt-1 text-xs text-slate-500">อย่างน้อย 8 ตัวอักษร</p>
          </div>

          <div>
            <label htmlFor="phone" className="text-sm font-bold text-slate-800">
              เบอร์โทร (ไม่บังคับ)
            </label>

            <input
              id="phone"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              disabled={isSubmitting}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 px-4 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            />
          </div>

          {error ? (
            <p className="text-sm font-semibold text-red-700">{error}</p>
          ) : null}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-11 w-full rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isSubmitting ? "กำลังสมัครสมาชิก..." : "สมัครสมาชิก"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          มีบัญชีอยู่แล้ว?{" "}
          <a href="/login" className="font-bold text-emerald-700 hover:underline">
            เข้าสู่ระบบ
          </a>
        </p>
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white px-6 py-4">
        <LegalFooterLinks />
      </div>
    </div>
  );
}
