import {
  OWNER_PERSONAS,
  type OwnerPersonaKey,
} from "@/lib/owner-personas";

export default function OwnerEmployeeGrid({
  busyKeys,
}: {
  // Which persona keys are currently busy -- "ploy" is intentionally never
  // in this set (see src/lib/owner-dashboard.ts), so her card always renders
  // idle/generic rather than a fabricated status.
  busyKeys: Set<OwnerPersonaKey>;
}) {
  return (
    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
      {OWNER_PERSONAS.map((persona) => {
        const isBusy = busyKeys.has(persona.key);

        return (
          <div
            key={persona.key}
            className="rounded-[14px] border border-owner-border bg-owner-surface p-4 text-center"
          >
            <div
              className="mx-auto mb-2.5 flex h-14 w-14 items-center justify-center rounded-full text-[22px] font-bold text-white"
              style={{ background: persona.color }}
            >
              {persona.name.charAt(0)}
            </div>

            <div className="text-[13.5px] font-bold text-owner-ink">
              {persona.name}
            </div>

            <div className="mb-2 mt-0.5 text-[11.5px] text-owner-ink-2">
              {persona.role}
            </div>

            <span
              className={[
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
                isBusy
                  ? "bg-owner-serious-bg text-[#943f22]"
                  : "bg-owner-good-bg text-[#0a7a0a]",
              ].join(" ")}
            >
              <span
                className={[
                  "h-1.5 w-1.5 rounded-full bg-current",
                ].join(" ")}
              />
              {isBusy ? "กำลังทำงาน" : "พร้อมทำงาน"}
            </span>

            <div className="mt-2.5 min-h-[36px] rounded-[10px] border border-owner-border bg-owner-plane px-2.5 py-2 text-left text-[11.5px] text-owner-ink-2">
              {persona.greet}
            </div>
          </div>
        );
      })}
    </div>
  );
}
