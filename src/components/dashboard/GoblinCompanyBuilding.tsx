import type { OwnerPersonaKey } from "@/lib/owner-personas";
import {
  GOBLIN_COMPANY_ASPECT_RATIO,
  GOBLIN_COMPANY_EMBEDDED_WIDTH,
  GOBLIN_COMPANY_FLOORS,
  type GoblinCompanyPerson,
} from "@/lib/goblin-company";

const DISPLAY_HEIGHT = GOBLIN_COMPANY_EMBEDDED_WIDTH / GOBLIN_COMPANY_ASPECT_RATIO;

// Owner-confirmed spec (tested against the real ~145-190px room sizes this
// renders at, side by side with speech_bubble_mockup.html) -- sized as a
// percentage of room width/height rather than a fixed px value, so it stays
// legible if GOBLIN_COMPANY_EMBEDDED_WIDTH is ever tuned. Brand green
// #1d9567, white fill, icon + short label, small pointer tail.
const BUBBLE_BRAND_GREEN = "#1d9567";
const BUBBLE_FONT_SIZE = GOBLIN_COMPANY_EMBEDDED_WIDTH * 0.045;
const BUBBLE_PADDING_BLOCK = DISPLAY_HEIGHT * 0.025;
const BUBBLE_PADDING_INLINE = GOBLIN_COMPANY_EMBEDDED_WIDTH * 0.04;
const BUBBLE_BORDER_WIDTH = GOBLIN_COMPANY_EMBEDDED_WIDTH * 0.006;
const BUBBLE_TAIL_SIZE = GOBLIN_COMPANY_EMBEDDED_WIDTH * 0.025;
// How far the tail's tip sits above the measured head-top point -- small
// on purpose ("ชิดเหนือหัวตัวละครมาก" -- right above the head, not floating
// with a big gap), just enough that the tail doesn't visually fuse into
// the hairline.
const BUBBLE_HEAD_CLEARANCE = 2;

// Renders the 5-floor building embedded in the dashboard (left half of the
// top box, chat panel on the right -- see src/app/app/page.tsx). Each floor
// stacks its background then one "person+desk" layer per person, all
// pre-aligned canvases (same aspect ratio, exported at a shared high source
// resolution) overlaid at (0,0) -- no per-floor x/y offsets computed here,
// every asset already lines up. Confirmed by real-asset testing that
// image-rendering: auto (smooth) reads better than pixelated for this art
// style (see .goblin-layer in globals.css). Per Owner's explicit call: no
// idle/working status label under each floor -- the character art's own
// idle-vs-working frames are the only status signal now. The small
// top-left floor-name chip (e.g. "ชั้น 5 — Executive") stays.
export default function GoblinCompanyBuilding({
  busyKeys,
}: {
  busyKeys: Set<OwnerPersonaKey>;
}) {
  return (
    <div className="flex flex-col gap-2">
      {GOBLIN_COMPANY_FLOORS.map((floor) => (
        <div
          key={floor.id}
          className="relative overflow-hidden rounded-[8px] border border-owner-border"
          style={{
            width: GOBLIN_COMPANY_EMBEDDED_WIDTH,
            height: DISPLAY_HEIGHT,
          }}
        >
          <span className="absolute left-1.5 top-1.5 z-10 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold text-white">
            {floor.title}
          </span>

          <img src={floor.bgSrc} alt="" className="goblin-layer" />

          {floor.people.map((person, index) => (
            <GoblinCompanyPersonLayer
              // Staff slots key off their stable personaKey; the one
              // decoration-only slot per floor never repeats, so its index
              // is stable too.
              key={person.kind === "staff" ? person.personaKey : index}
              person={person}
              isBusy={
                person.kind === "staff" && busyKeys.has(person.personaKey)
              }
            />
          ))}

          {floor.people.map((person) =>
            person.kind === "staff" && busyKeys.has(person.personaKey) ? (
              <GoblinSpeechBubble
                key={person.personaKey}
                leftPercent={person.headAnchor.leftPercent}
                topPercent={person.headAnchor.topPercent}
              />
            ) : null,
          )}
        </div>
      ))}
    </div>
  );
}

// Floats "⚡ กำลังทำงาน" right above a working person's head, anchored to
// their own measured headAnchor (see goblin-company.ts) so it never
// collides with the sibling desk in a 2-person room and never covers the
// character's face. A CSS-border triangle pair (outer green + inner white,
// offset by the border width) fakes a bordered speech-bubble tail without
// a separate image asset -- same idle/working character art underneath,
// this is purely an overlay layer per Owner's ask.
function GoblinSpeechBubble({
  leftPercent,
  topPercent,
}: {
  leftPercent: number;
  topPercent: number;
}) {
  return (
    <div
      className="absolute z-20"
      style={{
        left: `${leftPercent}%`,
        top: `${topPercent}%`,
        transform: `translate(-50%, calc(-100% - ${
          BUBBLE_TAIL_SIZE + BUBBLE_HEAD_CLEARANCE
        }px))`,
      }}
    >
      <div
        className="whitespace-nowrap rounded-md bg-white font-bold leading-none"
        style={{
          color: BUBBLE_BRAND_GREEN,
          border: `${BUBBLE_BORDER_WIDTH}px solid ${BUBBLE_BRAND_GREEN}`,
          fontSize: `${BUBBLE_FONT_SIZE}px`,
          paddingBlock: `${BUBBLE_PADDING_BLOCK}px`,
          paddingInline: `${BUBBLE_PADDING_INLINE}px`,
        }}
      >
        ⚡ กำลังทำงาน
      </div>

      <div
        className="absolute left-1/2"
        style={{
          top: "100%",
          width: 0,
          height: 0,
          transform: "translateX(-50%)",
          borderLeft: `${BUBBLE_TAIL_SIZE}px solid transparent`,
          borderRight: `${BUBBLE_TAIL_SIZE}px solid transparent`,
          borderTop: `${BUBBLE_TAIL_SIZE}px solid ${BUBBLE_BRAND_GREEN}`,
        }}
      />

      <div
        className="absolute left-1/2"
        style={{
          top: `calc(100% - ${BUBBLE_BORDER_WIDTH}px)`,
          width: 0,
          height: 0,
          transform: "translateX(-50%)",
          borderLeft: `${BUBBLE_TAIL_SIZE - BUBBLE_BORDER_WIDTH}px solid transparent`,
          borderRight: `${BUBBLE_TAIL_SIZE - BUBBLE_BORDER_WIDTH}px solid transparent`,
          borderTop: `${BUBBLE_TAIL_SIZE - BUBBLE_BORDER_WIDTH}px solid white`,
        }}
      />
    </div>
  );
}

function GoblinCompanyPersonLayer({
  person,
  isBusy,
}: {
  person: GoblinCompanyPerson;
  isBusy: boolean;
}) {
  const [frameA, frameB] =
    person.kind === "staff" && isBusy
      ? person.workingFrames
      : person.idleFrames;

  return (
    <>
      <img src={frameA} alt="" className="goblin-layer goblin-frame-a" />
      <img src={frameB} alt="" className="goblin-layer goblin-frame-b" />
    </>
  );
}
