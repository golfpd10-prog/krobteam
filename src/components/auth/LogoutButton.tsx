"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LogoutButton({
  className,
}: {
  className?: string;
}) {
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  async function handleLogout() {
    setIsLoggingOut(true);

    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleLogout()}
      disabled={isLoggingOut}
      className={
        className ??
        "text-sm font-semibold text-slate-600 hover:text-slate-900 disabled:text-slate-400"
      }
    >
      {isLoggingOut ? "กำลังออกจากระบบ..." : "ออกจากระบบ"}
    </button>
  );
}
