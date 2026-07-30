// "Goblin Company" -- the 5-floor building visualizing every AI employee. Final
// spec from Owner's real asset pass: each floor is a static background plus
// one movable "person+desk" layer per person, all exported as an identical
// canvas so every layer overlays the background at (0,0) with no offset
// math anywhere here or in the rendering component. Assets live in
// public/krobteam-company-assets/<floor-folder>/ -- each folder may also contain
// a full.png reference image; that one is never loaded, it's a preview
// Owner used to sanity-check the composite by eye.
//
// Source files were shot at 2580x1920 (~4:3) and are resized down for the
// web -- the real delivered assets in public/krobteam-company-assets/ are all
// 900x670 (verified on every file, not just assumed from the resize
// instructions). See GOBLIN_COMPANY_ASPECT_RATIO below. Display is a plain CSS
// pixel width now, not an integer multiple of a tiny native canvas --
// image-rendering stays "auto" (smooth), per Owner's side-by-side test.
import { getOwnerPersona, type OwnerPersonaKey } from "./owner-personas";

export const GOBLIN_COMPANY_ASPECT_RATIO = 900 / 670;

// Now embedded (left half of the dashboard's top box, chat panel on the
// right) rather than a standalone page, so all 5 floors need to fit without
// scrolling inside that half-width box -- Owner tested 140-190px per floor
// as the range that fits typical screens; 160 is the chosen point in it.
export const GOBLIN_COMPANY_EMBEDDED_WIDTH = 160;

const ASSET_BASE = "/krobteam-company-assets";

type FramePair = [string, string];

// A floor slot that's purely decorative -- no real employee_key backs it,
// so it only ever shows its idle frames (no working state to switch to).
type GoblinCompanyDecorationPerson = {
  kind: "decoration";
  // null for a slot with no name at all (floor 1's NPC). Not rendered
  // anywhere as UI text (per-floor status labels were dropped -- the
  // idle/working character art is the only status signal now); kept as
  // data for anything that still wants to know who's who (alt text, etc).
  label: string | null;
  idleFrames: FramePair;
};

// Where this person's head sits within the shared 900x670 canvas, as a
// percentage of the floor's own width/height -- measured directly off each
// working_a.png asset (every layer is a full-canvas overlay with no
// per-floor offset math, so this is the only place head position is known
// at all). Positions genuinely differ per character (desk side, hairstyle
// height), confirmed by inspecting every floor's actual asset rather than
// assuming one shared value -- see GoblinSpeechBubble, which anchors its
// tail to this point.
type HeadAnchor = {
  leftPercent: number;
  topPercent: number;
};

// A floor slot tied to a real persona -- idle/working driven by that
// persona's actual busy status (see getOwnerEmployeeStatuses), never
// fabricated.
type GoblinCompanyStaffPerson = {
  kind: "staff";
  personaKey: OwnerPersonaKey;
  label: string;
  idleFrames: FramePair;
  workingFrames: FramePair;
  headAnchor: HeadAnchor;
};

export type GoblinCompanyPerson =
  | GoblinCompanyDecorationPerson
  | GoblinCompanyStaffPerson;

export type GoblinCompanyFloor = {
  id: 1 | 2 | 3 | 4 | 5;
  title: string;
  bgSrc: string;
  people: GoblinCompanyPerson[];
};

function framePair(
  folder: string,
  prefix: string,
  state: "idle" | "working",
): FramePair {
  return [
    `${ASSET_BASE}/${folder}/${prefix}_${state}_a.png`,
    `${ASSET_BASE}/${folder}/${prefix}_${state}_b.png`,
  ];
}

function backgroundSrc(folder: string): string {
  return `${ASSET_BASE}/${folder}/background.png`;
}

const FLOOR1 = "floor1-reception";
const FLOOR2 = "floor2-marketing-qa";
const FLOOR3 = "floor3-content-image";
const FLOOR4 = "floor4-video-voice";
const FLOOR5 = "floor5-executive";

function staffPerson(
  folder: string,
  filePrefix: string,
  personaKey: OwnerPersonaKey,
  headAnchor: HeadAnchor,
): GoblinCompanyStaffPerson {
  return {
    kind: "staff",
    personaKey,
    label: getOwnerPersona(personaKey).name,
    idleFrames: framePair(folder, filePrefix, "idle"),
    workingFrames: framePair(folder, filePrefix, "working"),
    headAnchor,
  };
}

// Rendered top to bottom in this array order (floor 5 / Executive at the
// top, floor 1 / Reception at the bottom) to read like a real building
// facade, per the confirmed page layout.
export const GOBLIN_COMPANY_FLOORS: GoblinCompanyFloor[] = [
  {
    id: 5,
    title: "ชั้น 5 — Executive",
    bgSrc: backgroundSrc(FLOOR5),
    people: [
      {
        kind: "decoration",
        label: "CEO",
        idleFrames: framePair(FLOOR5, "ceo", "idle"),
      },
      staffPerson(FLOOR5, "lekha", "mali", {
        leftPercent: 22,
        topPercent: 45,
      }),
    ],
  },
  {
    id: 4,
    title: "ชั้น 4 — Video & Voice",
    bgSrc: backgroundSrc(FLOOR4),
    people: [
      staffPerson(FLOOR4, "video", "videoTeam", {
        leftPercent: 22,
        topPercent: 43,
      }),
      staffPerson(FLOOR4, "voice", "voiceTeam", {
        leftPercent: 78,
        topPercent: 48,
      }),
    ],
  },
  {
    id: 3,
    title: "ชั้น 3 — Content & Image",
    bgSrc: backgroundSrc(FLOOR3),
    people: [
      staffPerson(FLOOR3, "content", "kw", {
        leftPercent: 22,
        topPercent: 40,
      }),
      staffPerson(FLOOR3, "image", "imageTeam", {
        leftPercent: 76,
        topPercent: 45,
      }),
    ],
  },
  {
    id: 2,
    title: "ชั้น 2 — Marketing & QA",
    bgSrc: backgroundSrc(FLOOR2),
    people: [
      staffPerson(FLOOR2, "neua", "nua", {
        leftPercent: 22,
        topPercent: 42,
      }),
      staffPerson(FLOOR2, "ploy", "ploy", {
        leftPercent: 75,
        topPercent: 45,
      }),
    ],
  },
  {
    id: 1,
    title: "ชั้น 1 — Reception",
    bgSrc: backgroundSrc(FLOOR1),
    people: [
      {
        kind: "decoration",
        label: null,
        idleFrames: framePair(FLOOR1, "npc", "idle"),
      },
    ],
  },
];

// Total rendered height of the building stack (5 floor boxes + the gaps
// between them -- see GoblinCompanyBuilding's "gap-2" between floors, 8px at
// the default root font size). The dashboard's chat column needs this as
// an explicit height: it's a normal scrolling page with no viewport-anchored
// height anywhere, so flexbox's cross-axis "stretch to tallest sibling"
// can't resolve on its own -- the chat column's own message list is a
// nested flex-1 with nothing definite to size against, so without an
// explicit anchor it grows with every new message instead of scrolling
// internally, dragging the whole row (including this building column)
// along with it. Giving the chat column this computed height directly
// sidesteps that instead of fighting flexbox's stretch algorithm.
const EMBEDDED_FLOOR_HEIGHT = GOBLIN_COMPANY_EMBEDDED_WIDTH / GOBLIN_COMPANY_ASPECT_RATIO;
const EMBEDDED_GAP_PX = 8;

export const GOBLIN_COMPANY_EMBEDDED_HEIGHT =
  GOBLIN_COMPANY_FLOORS.length * EMBEDDED_FLOOR_HEIGHT +
  (GOBLIN_COMPANY_FLOORS.length - 1) * EMBEDDED_GAP_PX;
