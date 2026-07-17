import { routeEmbeddings } from "@/lib/provider-router";

export { getOpenAIClient } from "@/lib/provider-router";

const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
const MAX_EMBEDDING_BATCH_SIZE = 100;

export type GeneratedEmbedding = {
  index: number;
  embedding: number[];
  model: string;
  dimensions: number;
};

function validateEmbeddingInput(texts: string[]): string[] {
  if (!Array.isArray(texts)) {
    throw new Error("Embedding input must be an array of strings");
  }

  if (texts.length === 0) {
    return [];
  }

  return texts.map((text, index) => {
    if (typeof text !== "string") {
      throw new Error(
        `Embedding input at index ${index} must be a string`,
      );
    }

    const normalizedText = text.trim();

    if (!normalizedText) {
      throw new Error(
        `Embedding input at index ${index} must not be empty`,
      );
    }

    return normalizedText;
  });
}

function validateEmbeddingVector(
  embedding: number[],
  expectedDimensions: number,
  inputIndex: number,
): void {
  if (!Array.isArray(embedding)) {
    throw new Error(
      `Embedding at index ${inputIndex} is not an array`,
    );
  }

  if (embedding.length !== expectedDimensions) {
    throw new Error(
      `Unexpected embedding dimensions at index ${inputIndex}: expected ${expectedDimensions}, received ${embedding.length}`,
    );
  }

  for (let index = 0; index < embedding.length; index += 1) {
    const value = embedding[index];

    if (
      typeof value !== "number" ||
      !Number.isFinite(value)
    ) {
      throw new Error(
        `Invalid embedding value at input index ${inputIndex}, vector position ${index}`,
      );
    }
  }
}

export async function generateEmbeddings(
  texts: string[],
  model: string = DEFAULT_EMBEDDING_MODEL,
): Promise<GeneratedEmbedding[]> {
  const normalizedTexts = validateEmbeddingInput(texts);

  if (normalizedTexts.length === 0) {
    return [];
  }

  const generatedEmbeddings: GeneratedEmbedding[] = [];

  for (
    let batchStartIndex = 0;
    batchStartIndex < normalizedTexts.length;
    batchStartIndex += MAX_EMBEDDING_BATCH_SIZE
  ) {
    const batchTexts = normalizedTexts.slice(
      batchStartIndex,
      batchStartIndex + MAX_EMBEDDING_BATCH_SIZE,
    );

    const response = await routeEmbeddings({
      model,
      input: batchTexts,
    });

    if (response.results.length !== batchTexts.length) {
      throw new Error(
        `OpenAI embedding count mismatch: requested ${batchTexts.length}, received ${response.results.length}`,
      );
    }

    const sortedResults = [...response.results].sort(
      (firstItem, secondItem) =>
        firstItem.index - secondItem.index,
    );

    sortedResults.forEach((item, batchIndex) => {
      const originalInputIndex =
        batchStartIndex + batchIndex;

      validateEmbeddingVector(
        item.embedding,
        DEFAULT_EMBEDDING_DIMENSIONS,
        originalInputIndex,
      );

      generatedEmbeddings.push({
        index: originalInputIndex,
        embedding: item.embedding,
        model: response.model,
        dimensions: item.embedding.length,
      });
    });
  }

  if (
    generatedEmbeddings.length !== normalizedTexts.length
  ) {
    throw new Error(
      `Generated embedding count mismatch: expected ${normalizedTexts.length}, received ${generatedEmbeddings.length}`,
    );
  }

  return generatedEmbeddings;
}

export function embeddingToVectorSql(
  embedding: number[],
): string {
  validateEmbeddingVector(
    embedding,
    DEFAULT_EMBEDDING_DIMENSIONS,
    0,
  );

  return `[${embedding.join(",")}]`;
}
