"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import Sidebar from "./Sidebar";

// Admin-realm mobile navigation (2026-12-16). Below md (768px) MainLayout
// hides the static Sidebar column; this hamburger in the Topbar opens the
// same Sidebar as a left drawer instead:
//   - role="dialog" + aria-modal, focus moves into it on open and back to
//     the hamburger on close, Tab/Shift+Tab are trapped inside
//   - closes on Escape, on a tap outside (the scrim), on the close button,
//     on tapping any nav link, and if the viewport grows to md or wider
//   - page scroll is locked while it's open
// Separate from the owner realm's MobileSidebarProvider (src/app/app/*),
// which is deliberately left untouched.
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
const DESKTOP_QUERY = "(min-width: 768px)";

export default function AdminMobileNav() {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setIsOpen(false), []);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const panel = panelRef.current;
    const trigger = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    panel?.querySelector<HTMLElement>('[data-drawer-close="true"]')?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsOpen(false);
        return;
      }

      if (event.key !== "Tab" || !panel) {
        return;
      }

      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));

      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!panel.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    const desktop = window.matchMedia(DESKTOP_QUERY);
    function handleViewportChange(event: MediaQueryListEvent) {
      if (event.matches) {
        setIsOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    desktop.addEventListener("change", handleViewportChange);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      desktop.removeEventListener("change", handleViewportChange);
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [isOpen]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label="เปิดเมนู"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls="admin-mobile-nav"
        className="-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500 md:hidden"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      {isOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          {/* Scrim: a tap outside the drawer closes it. Not focusable --
              keyboard users close with Escape or the close button. */}
          <div aria-hidden="true" onClick={close} className="absolute inset-0 bg-slate-950/60" />

          <div
            ref={panelRef}
            id="admin-mobile-nav"
            role="dialog"
            aria-modal="true"
            aria-label="เมนูหลัก"
            className="absolute inset-y-0 left-0 flex w-64 max-w-[85vw] flex-col overflow-y-auto bg-slate-950 shadow-2xl"
          >
            <button
              type="button"
              onClick={close}
              data-drawer-close="true"
              aria-label="ปิดเมนู"
              className="absolute right-2 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>

            <Sidebar className="flex w-full flex-1 border-r-0" onNavigate={close} />
          </div>
        </div>
      ) : null}
    </>
  );
}
