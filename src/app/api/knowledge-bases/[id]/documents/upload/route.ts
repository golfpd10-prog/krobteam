import { NextRequest, NextResponse } from "next/server";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import type { PoolClient } from "pg";

import {
  chunkText,
  type TextChunk,
} from "@/lib/chunk";
import { db } from "@/lib/db";
import {
  embeddingToVectorSql,
  generateEmbeddings,
  type GeneratedEmbedding,
} from "@/lib/openai";
import { assertTenantAccessible, TenantScopeError } from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_CHUNK_CHARACTERS = 1200;
const CHUNK_OVERLAP_CHARACTERS = 200;
const CHUNK_INSERT_BATCH_SIZE = 100;

const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "docx",
  "txt",
]);

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

type DatabaseId = string | number;

type KnowledgeBaseRow = {
  id: DatabaseId;
  tenant_id: DatabaseId;
};

type CreatedDocumentRow = {
  id: DatabaseId;
  document_title: string;
  document_type: string;
  status: string;
  created_at: string;
};

type ChunkWithEmbedding = {
  chunk: TextChunk;
  embedding: GeneratedEmbedding;
};

function getFileExtension(fileName: string): string {
  const parts = fileName
    .toLowerCase()
    .split(".");

  if (parts.length < 2) {
    return "";
  }

  return parts.at(-1) ?? "";
}

function createDocumentTitle(
  requestedTitle: FormDataEntryValue | null,
  fileName: string,
): string {
  if (
    typeof requestedTitle === "string" &&
    requestedTitle.trim() !== ""
  ) {
    return requestedTitle.trim();
  }

  return fileName
    .replace(/\.[^/.]+$/, "")
    .trim();
}

async function extractPdfText(
  fileBuffer: Buffer,
): Promise<string> {
  const parser = new PDFParse({
    data: new Uint8Array(fileBuffer),
  });

  try {
    const result = await parser.getText();

    return result.text;
  } finally {
    await parser.destroy();
  }
}

async function extractText(
  fileBuffer: Buffer,
  extension: string,
): Promise<string> {
  if (extension === "txt") {
    return fileBuffer.toString("utf-8");
  }

  if (extension === "docx") {
    const result =
      await mammoth.extractRawText({
        buffer: fileBuffer,
      });

    return result.value;
  }

  if (extension === "pdf") {
    return extractPdfText(fileBuffer);
  }

  throw new Error(
    "Unsupported file type",
  );
}

function combineChunksAndEmbeddings(
  chunks: TextChunk[],
  embeddings: GeneratedEmbedding[],
): ChunkWithEmbedding[] {
  if (chunks.length !== embeddings.length) {
    throw new Error(
      `Chunk and embedding count mismatch: ${chunks.length} chunks, ${embeddings.length} embeddings`,
    );
  }

  return chunks.map((chunk, index) => {
    const embedding = embeddings[index];

    if (!embedding) {
      throw new Error(
        `Missing embedding for chunk index ${index}`,
      );
    }

    return {
      chunk,
      embedding,
    };
  });
}

async function insertKnowledgeChunks(
  client: PoolClient,
  input: {
    tenantId: DatabaseId;
    knowledgeBaseId: DatabaseId;
    documentId: DatabaseId;
    fileName: string;
    fileExtension: string;
    chunksWithEmbeddings:
      ChunkWithEmbedding[];
  },
): Promise<void> {
  const {
    tenantId,
    knowledgeBaseId,
    documentId,
    fileName,
    fileExtension,
    chunksWithEmbeddings,
  } = input;

  for (
    let batchStart = 0;
    batchStart <
    chunksWithEmbeddings.length;
    batchStart +=
      CHUNK_INSERT_BATCH_SIZE
  ) {
    const batch =
      chunksWithEmbeddings.slice(
        batchStart,
        batchStart +
          CHUNK_INSERT_BATCH_SIZE,
      );

    const queryValues: unknown[] = [];

    const queryRows = batch.map(
      (item, batchIndex) => {
        const parameterOffset =
          batchIndex * 9;

        queryValues.push(
          tenantId,
          knowledgeBaseId,
          documentId,
          item.chunk.chunkIndex,
          item.chunk.text,
          item.chunk.tokenEstimate,
          JSON.stringify({
            source_type: "file",
            file_name: fileName,
            file_extension:
              fileExtension,
            start_char:
              item.chunk.startChar,
            end_char:
              item.chunk.endChar,
            character_count:
              item.chunk.characterCount,
            paragraph_count:
              item.chunk.paragraphCount,
          }),
          embeddingToVectorSql(
            item.embedding.embedding,
          ),
          item.embedding.model,
        );

        return `
          (
            $${parameterOffset + 1},
            $${parameterOffset + 2},
            $${parameterOffset + 3},
            $${parameterOffset + 4},
            $${parameterOffset + 5},
            $${parameterOffset + 6},
            'active',
            $${parameterOffset + 7}::jsonb,
            $${parameterOffset + 8}::vector,
            $${parameterOffset + 9},
            NOW(),
            NOW(),
            NOW()
          )
        `;
      },
    );

    await client.query(
      `
        INSERT INTO knowledge_chunks (
          tenant_id,
          knowledge_base_id,
          document_id,
          chunk_index,
          chunk_text,
          token_estimate,
          status,
          metadata,
          embedding,
          embedding_model,
          embedding_created_at,
          created_at,
          updated_at
        )
        VALUES
          ${queryRows.join(",")};
      `,
      queryValues,
    );
  }
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  let client: PoolClient | null = null;
  let transactionStarted = false;

  try {
    const { id } =
      await context.params;

    const knowledgeBaseId =
      Number(id);

    if (
      !Number.isInteger(
        knowledgeBaseId,
      ) ||
      knowledgeBaseId <= 0
    ) {
      return NextResponse.json(
        {
          error:
            "Invalid Knowledge Base ID",
        },
        {
          status: 400,
        },
      );
    }

    const knowledgeBaseResult =
      await db.query<KnowledgeBaseRow>(
        `
          SELECT
            id,
            tenant_id
          FROM knowledge_bases
          WHERE id = $1
            AND status = 'active'
          LIMIT 1;
        `,
        [knowledgeBaseId],
      );

    const knowledgeBase =
      knowledgeBaseResult.rows[0];

    if (!knowledgeBase) {
      return NextResponse.json(
        {
          error:
            "ไม่พบ Knowledge Base หรือ Knowledge Base ไม่ได้เปิดใช้งาน",
        },
        {
          status: 404,
        },
      );
    }

    try {
      await assertTenantAccessible(
        Number(knowledgeBase.tenant_id),
      );
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }
      throw scopeError;
    }

    const formData =
      await request.formData();

    const fileEntry =
      formData.get("file");

    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        {
          error: "กรุณาเลือกไฟล์",
        },
        {
          status: 400,
        },
      );
    }

    if (fileEntry.size === 0) {
      return NextResponse.json(
        {
          error: "ไฟล์ไม่มีข้อมูล",
        },
        {
          status: 400,
        },
      );
    }

    if (
      fileEntry.size >
      MAX_FILE_SIZE
    ) {
      return NextResponse.json(
        {
          error:
            "ขนาดไฟล์ต้องไม่เกิน 10 MB",
        },
        {
          status: 400,
        },
      );
    }

    const extension =
      getFileExtension(
        fileEntry.name,
      );

    if (
      !ALLOWED_EXTENSIONS.has(
        extension,
      )
    ) {
      return NextResponse.json(
        {
          error:
            "รองรับเฉพาะไฟล์ PDF, DOCX และ TXT",
        },
        {
          status: 400,
        },
      );
    }

    const documentTitle =
      createDocumentTitle(
        formData.get(
          "documentTitle",
        ),
        fileEntry.name,
      );

    if (documentTitle === "") {
      return NextResponse.json(
        {
          error:
            "Document Title ต้องไม่ว่าง",
        },
        {
          status: 400,
        },
      );
    }

    const arrayBuffer =
      await fileEntry.arrayBuffer();

    const fileBuffer =
      Buffer.from(arrayBuffer);

    const extractedText = (
      await extractText(
        fileBuffer,
        extension,
      )
    ).trim();

    if (extractedText === "") {
      return NextResponse.json(
        {
          error:
            "ไม่พบข้อความในเอกสาร ไฟล์ PDF ที่เป็นรูปภาพยังไม่รองรับ OCR",
        },
        {
          status: 422,
        },
      );
    }

    const chunks = chunkText(
      extractedText,
      {
        maxCharacters:
          MAX_CHUNK_CHARACTERS,
        overlapCharacters:
          CHUNK_OVERLAP_CHARACTERS,
      },
    );

    if (chunks.length === 0) {
      return NextResponse.json(
        {
          error:
            "ไม่สามารถสร้าง Chunk จากข้อความในเอกสารได้",
        },
        {
          status: 422,
        },
      );
    }

    const generatedEmbeddings =
      await generateEmbeddings(
        chunks.map(
          (chunk) => chunk.text,
        ),
      );

    const chunksWithEmbeddings =
      combineChunksAndEmbeddings(
        chunks,
        generatedEmbeddings,
      );

    client = await db.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    const insertResult =
      await client.query<CreatedDocumentRow>(
        `
          INSERT INTO knowledge_documents (
            tenant_id,
            knowledge_base_id,
            document_title,
            document_source,
            document_type,
            raw_content,
            status,
            created_at,
            updated_at
          )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            'file',
            $5,
            'active',
            NOW(),
            NOW()
          )
          RETURNING
            id,
            document_title,
            document_type,
            status,
            created_at;
        `,
        [
          knowledgeBase.tenant_id,
          knowledgeBase.id,
          documentTitle,
          fileEntry.name,
          extractedText,
        ],
      );

    const createdDocument =
      insertResult.rows[0];

    if (!createdDocument) {
      throw new Error(
        "Document was not created",
      );
    }

    await insertKnowledgeChunks(
      client,
      {
        tenantId:
          knowledgeBase.tenant_id,
        knowledgeBaseId:
          knowledgeBase.id,
        documentId:
          createdDocument.id,
        fileName:
          fileEntry.name,
        fileExtension:
          extension,
        chunksWithEmbeddings,
      },
    );

    await client.query("COMMIT");
    transactionStarted = false;

    const embeddingModel =
      generatedEmbeddings[0]?.model ??
      null;

    return NextResponse.json(
      {
        message:
          "Document uploaded, chunked, and embedded successfully",
        document:
          createdDocument,
        extraction: {
          file_name:
            fileEntry.name,
          file_extension:
            extension,
          file_size:
            fileEntry.size,
          character_count:
            extractedText.length,
        },
        chunking: {
          chunk_count:
            chunks.length,
          max_characters:
            MAX_CHUNK_CHARACTERS,
          overlap_characters:
            CHUNK_OVERLAP_CHARACTERS,
          total_token_estimate:
            chunks.reduce(
              (
                total: number,
                chunk: TextChunk,
              ) =>
                total +
                chunk.tokenEstimate,
              0,
            ),
        },
        embedding: {
          embedded_chunk_count:
            generatedEmbeddings.length,
          model:
            embeddingModel,
          dimensions: 1536,
        },
      },
      {
        status: 201,
      },
    );
  } catch (error) {
    if (
      client &&
      transactionStarted
    ) {
      try {
        await client.query(
          "ROLLBACK",
        );
      } catch (rollbackError) {
        console.error(
          "Knowledge document rollback failed:",
          rollbackError,
        );
      }
    }

    console.error(
      "Knowledge document upload failed:",
      error,
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "เกิดข้อผิดพลาดระหว่างอัปโหลดเอกสาร",
      },
      {
        status: 500,
      },
    );
  } finally {
    client?.release();
  }
}