export type TextChunk = {
  chunkIndex: number;
  text: string;
  tokenEstimate: number;
  startChar: number;
  endChar: number;
  characterCount: number;
  paragraphCount: number;
};

export type ChunkTextOptions = {
  maxCharacters?: number;
  overlapCharacters?: number;
  minimumBoundaryRatio?: number;
};

const DEFAULT_MAX_CHARACTERS = 1200;
const DEFAULT_OVERLAP_CHARACTERS = 200;
const DEFAULT_MINIMUM_BOUNDARY_RATIO = 0.55;

function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findSentenceBoundary(
  text: string,
  start: number,
  end: number,
  minimumEnd: number,
): number | null {
  const section = text.slice(start, end);
  const sentencePattern = /[.!?。！？](?:\s|$)/g;

  let match: RegExpExecArray | null;
  let latestBoundary: number | null = null;

  while ((match = sentencePattern.exec(section)) !== null) {
    const boundary =
      start + match.index + match[0].length;

    if (boundary >= minimumEnd) {
      latestBoundary = boundary;
    }
  }

  return latestBoundary;
}

function findChunkEnd(
  text: string,
  start: number,
  desiredEnd: number,
  minimumEnd: number,
): number {
  if (desiredEnd >= text.length) {
    return text.length;
  }

  const paragraphBoundary = text.lastIndexOf(
    "\n\n",
    desiredEnd,
  );

  if (paragraphBoundary >= minimumEnd) {
    return paragraphBoundary;
  }

  const lineBoundary = text.lastIndexOf(
    "\n",
    desiredEnd,
  );

  if (lineBoundary >= minimumEnd) {
    return lineBoundary;
  }

  const sentenceBoundary = findSentenceBoundary(
    text,
    start,
    desiredEnd,
    minimumEnd,
  );

  if (sentenceBoundary !== null) {
    return sentenceBoundary;
  }

  const whitespaceBoundary = text.lastIndexOf(
    " ",
    desiredEnd,
  );

  if (whitespaceBoundary >= minimumEnd) {
    return whitespaceBoundary;
  }

  return desiredEnd;
}

function countParagraphs(text: string): number {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");

  return Math.max(paragraphs.length, 1);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function chunkText(
  input: string,
  options: ChunkTextOptions = {},
): TextChunk[] {
  const maxCharacters =
    options.maxCharacters ??
    DEFAULT_MAX_CHARACTERS;

  const overlapCharacters =
    options.overlapCharacters ??
    DEFAULT_OVERLAP_CHARACTERS;

  const minimumBoundaryRatio =
    options.minimumBoundaryRatio ??
    DEFAULT_MINIMUM_BOUNDARY_RATIO;

  if (
    !Number.isInteger(maxCharacters) ||
    maxCharacters <= 0
  ) {
    throw new Error(
      "maxCharacters must be a positive integer",
    );
  }

  if (
    !Number.isInteger(overlapCharacters) ||
    overlapCharacters < 0 ||
    overlapCharacters >= maxCharacters
  ) {
    throw new Error(
      "overlapCharacters must be zero or greater and smaller than maxCharacters",
    );
  }

  if (
    minimumBoundaryRatio <= 0 ||
    minimumBoundaryRatio > 1
  ) {
    throw new Error(
      "minimumBoundaryRatio must be greater than 0 and no more than 1",
    );
  }

  const normalizedText = normalizeText(input);

  if (normalizedText === "") {
    return [];
  }

  const chunks: TextChunk[] = [];

  let start = 0;
  let chunkIndex = 0;

  while (start < normalizedText.length) {
    while (
      start < normalizedText.length &&
      /\s/.test(normalizedText[start])
    ) {
      start += 1;
    }

    if (start >= normalizedText.length) {
      break;
    }

    const desiredEnd = Math.min(
      start + maxCharacters,
      normalizedText.length,
    );

    const minimumEnd = Math.min(
      start +
        Math.floor(
          maxCharacters * minimumBoundaryRatio,
        ),
      desiredEnd,
    );

    let end = findChunkEnd(
      normalizedText,
      start,
      desiredEnd,
      minimumEnd,
    );

    while (
      end > start &&
      /\s/.test(normalizedText[end - 1])
    ) {
      end -= 1;
    }

    if (end <= start) {
      end = desiredEnd;
    }

    const chunkContent = normalizedText
      .slice(start, end)
      .trim();

    if (chunkContent !== "") {
      chunks.push({
        chunkIndex,
        text: chunkContent,
        tokenEstimate:
          estimateTokens(chunkContent),
        startChar: start,
        endChar: end,
        characterCount: chunkContent.length,
        paragraphCount:
          countParagraphs(chunkContent),
      });

      chunkIndex += 1;
    }

    if (end >= normalizedText.length) {
      break;
    }

    const nextStart = Math.max(
      end - overlapCharacters,
      start + 1,
    );

    start =
      nextStart > start
        ? nextStart
        : end;
  }

  return chunks;
}