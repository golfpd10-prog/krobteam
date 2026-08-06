"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

// OwnerSidebar.tsx was a fixed w-[220px] flex sibling with no mobile
// treatment at all (no breakpoint variants, no toggle) -- at narrow
// viewports it just permanently occupied 220px, unconditionally, forcing
// the rest of the app into overflow. This is the shared open/close state
// behind the off-canvas drawer pattern that fixes that: OwnerSidebar
// becomes `fixed` + translated off-screen below `md`, OwnerTopbar gets a
// hamburger button to open it, and MobileSidebarScrim dims the page while
// it's open. Same createContext/useContext shape as ChatWidgetProvider.tsx
// (this file's sibling), not a new pattern.
type MobileSidebarContextValue = {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
};

const MobileSidebarContext =
  createContext<MobileSidebarContextValue | null>(null);

export function MobileSidebarProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();

  // Closes the drawer on every navigation -- without this, tapping a nav
  // link on mobile would leave the drawer covering the page it just
  // navigated to instead of revealing it.
  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  const value: MobileSidebarContextValue = {
    isOpen,
    open: () => setIsOpen(true),
    close: () => setIsOpen(false),
    toggle: () => setIsOpen((current) => !current),
  };

  return (
    <MobileSidebarContext.Provider value={value}>
      {children}
    </MobileSidebarContext.Provider>
  );
}

export function useMobileSidebar(): MobileSidebarContextValue {
  const context = useContext(MobileSidebarContext);

  if (!context) {
    throw new Error(
      "useMobileSidebar must be used within MobileSidebarProvider",
    );
  }

  return context;
}
