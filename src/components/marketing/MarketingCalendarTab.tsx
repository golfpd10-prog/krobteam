"use client";

import { useEffect, useMemo, useState } from "react";

type CalendarAccount = {
  id: number;
  pageName: string;
  platform: string;
};

type CalendarPost = {
  id: number;
  socialAccountId: number;
  pageName: string;
  platform: string;
  caption: string | null;
  mediaType: string;
  status: string;
  facebookPostId: string | null;
  dateForCalendar: string;
};

type CalendarData = {
  accounts: CalendarAccount[];
  posts: CalendarPost[];
};

// Facebook is the only platform social_accounts.platform actually allows
// today (see its CHECK constraint) -- the other 5 are here purely for the
// Owner-requested legend row, which shows the full channel set regardless
// of what's connected yet (not data-driven off platformsPresent below).
const PLATFORM_COLOR: Record<string, string> = {
  facebook: "#4A6FA5",
  instagram: "#E1306C",
  line: "#06C755",
  tiktok: "#000000",
  shopee: "#F97316",
  lazada: "#7C3AED",
};

const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  line: "LINE",
  tiktok: "TikTok",
  shopee: "Shopee",
  lazada: "Lazada",
};

const LEGEND_PLATFORMS = [
  "facebook",
  "instagram",
  "line",
  "tiktok",
  "shopee",
  "lazada",
];

const STATUS_LABEL: Record<string, string> = {
  pending: "รอผล",
  posted: "โพสต์แล้ว",
  failed: "ล้มเหลว",
};

const STATUS_COLOR: Record<string, string> = {
  pending: "#C98500",
  posted: "#0CA30C",
  failed: "#D03B3B",
};

const WEEKDAY_LABELS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

// Same hydration-mismatch class as AgendaCmoView.tsx's formatScheduledAt
// (see its comment) -- unlike dateKey/selectedDay below (which only ever
// run against client-fetched data, never during the actual SSR pass, so
// they're latent rather than live), this one runs synchronously as
// useState's lazy initializer and directly drives monthLabel/grid in the
// very first render. now.getFullYear()/getMonth() read the ambient
// runtime timezone (server vs. browser), which only disagrees on which
// month it is during the ~7h/day window where UTC and Asia/Bangkok dates
// differ AND that window crosses a month boundary -- rare, but a real
// hydration mismatch when it happens. Reading the parts through
// Intl.DateTimeFormat pinned to Asia/Bangkok makes both sides agree
// regardless of the runtime's own timezone.
function getBangkokYearMonth(date: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "numeric",
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value) - 1;

  return { year, month };
}

function dateKey(value: string): string {
  const d = new Date(value);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function buildMonthGrid(year: number, month: number): (Date | null)[] {
  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = firstDay.getDay();

  const cells: (Date | null)[] = Array.from(
    { length: leadingBlanks },
    () => null,
  );

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(year, month, day));
  }

  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  return cells;
}

export default function MarketingCalendarTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [data, setData] = useState<CalendarData | null>(null);
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [cursor, setCursor] = useState(() => getBangkokYearMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      const params = new URLSearchParams({ tenantId: String(tenantId) });

      if (accountFilter !== "all") {
        params.set("accountId", accountFilter);
      }

      const response = await fetch(
        `/api/app/marketing/calendar?${params.toString()}`,
        { cache: "no-store" },
      );

      if (!response.ok || isCancelled) {
        return;
      }

      const body = (await response.json()) as CalendarData;

      if (!isCancelled) {
        setData(body);
        setSelectedDay(null);
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId, accountFilter]);

  const postsByDay = useMemo(() => {
    const map = new Map<string, CalendarPost[]>();

    for (const post of data?.posts ?? []) {
      const key = dateKey(post.dateForCalendar);
      const existing = map.get(key) ?? [];
      existing.push(post);
      map.set(key, existing);
    }

    return map;
  }, [data]);

  const grid = buildMonthGrid(cursor.year, cursor.month);
  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleDateString(
    "th-TH",
    { month: "long", year: "numeric", timeZone: "Asia/Bangkok" },
  );

  const selectedPosts = selectedDay ? postsByDay.get(selectedDay) ?? [] : [];

  return (
    <div className="flex flex-wrap gap-4">
      <div className="w-full max-w-[420px] rounded-2xl border border-[#DFE5F3] bg-white p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="เดือนก่อนหน้า"
              onClick={() =>
                setCursor((prev) => {
                  const month = prev.month - 1;
                  return month < 0
                    ? { year: prev.year - 1, month: 11 }
                    : { year: prev.year, month };
                })
              }
              className="rounded-full px-2 py-1 text-sm text-[#687292] hover:bg-[#F3F6FF]"
            >
              ‹
            </button>
            <span className="text-sm font-medium text-[#101936]">
              {monthLabel}
            </span>
            <button
              type="button"
              aria-label="เดือนถัดไป"
              onClick={() =>
                setCursor((prev) => {
                  const month = prev.month + 1;
                  return month > 11
                    ? { year: prev.year + 1, month: 0 }
                    : { year: prev.year, month };
                })
              }
              className="rounded-full px-2 py-1 text-sm text-[#687292] hover:bg-[#F3F6FF]"
            >
              ›
            </button>
          </div>

          <select
            value={accountFilter}
            onChange={(event) => setAccountFilter(event.target.value)}
            className="rounded-full border border-[#DFE5F3] bg-white px-3 py-1.5 text-xs text-[#101936]"
          >
            <option value="all">ทุกบัญชี</option>
            {(data?.accounts ?? []).map((account) => (
              <option key={account.id} value={String(account.id)}>
                {account.pageName}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-[#687292]">
          {WEEKDAY_LABELS.map((label) => (
            <div key={label} className="py-1">
              {label}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {grid.map((date, index) => {
            if (!date) {
              return <div key={`blank-${index}`} className="aspect-square" />;
            }

            const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
            const posts = postsByDay.get(key) ?? [];
            const isSelected = selectedDay === key;

            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedDay(isSelected ? null : key)}
                className="flex aspect-square flex-col items-center justify-start gap-1 rounded-lg p-1 text-xs"
                style={{
                  background: isSelected ? "#F3F6FF" : "transparent",
                  border: isSelected
                    ? "1px solid #C98500"
                    : "1px solid transparent",
                  color: "#101936",
                }}
              >
                <span>{date.getDate()}</span>
                {posts.length > 0 && (
                  <div className="flex flex-wrap justify-center gap-0.5">
                    {posts.slice(0, 4).map((post) => (
                      <span
                        key={post.id}
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          background:
                            PLATFORM_COLOR[post.platform] ?? "#687292",
                        }}
                      />
                    ))}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#DFE5F3] pt-3 text-[11px] text-[#687292]">
          {LEGEND_PLATFORMS.map((platform) => (
            <div key={platform} className="flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: PLATFORM_COLOR[platform] }}
              />
              {PLATFORM_LABEL[platform]}
            </div>
          ))}
        </div>
      </div>

      <div className="w-[260px] shrink-0 rounded-2xl border border-[#DFE5F3] bg-white p-4">
        <div className="mb-3 text-sm font-medium text-[#101936]">
          {selectedDay
            ? new Date(
                Number(selectedDay.split("-")[0]),
                Number(selectedDay.split("-")[1]),
                Number(selectedDay.split("-")[2]),
              ).toLocaleDateString("th-TH", {
                day: "numeric",
                month: "long",
              })
            : "เลือกวันที่เพื่อดูรายละเอียด"}
        </div>

        {selectedDay && selectedPosts.length === 0 && (
          <div className="text-xs text-[#687292]">ไม่มีโพสต์ในวันนี้</div>
        )}

        <div className="space-y-3">
          {selectedPosts.map((post) => (
            <div
              key={post.id}
              className="rounded-xl border border-[#DFE5F3] p-2.5 text-xs"
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-[#101936]">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: PLATFORM_COLOR[post.platform] ?? "#687292",
                    }}
                  />
                  {post.pageName}
                </span>
                <span
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-medium text-white"
                  style={{ background: STATUS_COLOR[post.status] ?? "#687292" }}
                >
                  {STATUS_LABEL[post.status] ?? post.status}
                </span>
              </div>
              <div className="text-[#687292]">
                {post.caption ? post.caption : "(ไม่มีแคปชั่น)"}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
