"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type UploadDocumentFormProps = {
  knowledgeBaseId: number;
  knowledgeBaseName: string;
};

type UploadResponse = {
  document?: {
    id: number;
    document_title: string;
  };
  error?: string;
};

const MAX_FILE_SIZE = 10 * 1024 * 1024;

export default function UploadDocumentForm({
  knowledgeBaseId,
  knowledgeBaseName,
}: UploadDocumentFormProps) {
  const router = useRouter();

  const [file, setFile] = useState<File | null>(null);
  const [documentTitle, setDocumentTitle] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setErrorMessage("");

    if (!file) {
      setErrorMessage("กรุณาเลือกไฟล์ก่อนอัปโหลด");
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      setErrorMessage("ขนาดไฟล์ต้องไม่เกิน 10 MB");
      return;
    }

    const formData = new FormData();

    formData.append("file", file);
    formData.append("documentTitle", documentTitle.trim());

    setIsUploading(true);

    try {
      const response = await fetch(
        `/api/knowledge-bases/${knowledgeBaseId}/documents/upload`,
        {
          method: "POST",
          body: formData,
        },
      );

      const result = (await response.json()) as UploadResponse;

      if (!response.ok || !result.document) {
        throw new Error(
          result.error || "ไม่สามารถอัปโหลดเอกสารได้",
        );
      }

      router.push(
        `/knowledge-bases/${knowledgeBaseId}/documents/${result.document.id}`,
      );

      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "เกิดข้อผิดพลาดระหว่างอัปโหลดเอกสาร",
      );
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 px-6 py-5">
        <h2 className="text-lg font-bold text-slate-950">
          Add to {knowledgeBaseName}
        </h2>

        <p className="mt-1 text-sm text-slate-600">
          รองรับ PDF, DOCX และ TXT ขนาดไม่เกิน 10 MB
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6 p-6">
        <div>
          <label
            htmlFor="documentTitle"
            className="block text-sm font-bold text-slate-800"
          >
            Document Title
          </label>

          <input
            id="documentTitle"
            name="documentTitle"
            type="text"
            value={documentTitle}
            onChange={(event) =>
              setDocumentTitle(event.target.value)
            }
            placeholder="เว้นว่างเพื่อใช้ชื่อไฟล์"
            disabled={isUploading}
            className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor="documentFile"
            className="block text-sm font-bold text-slate-800"
          >
            Document File
          </label>

          <label
            htmlFor="documentFile"
            className="mt-2 flex min-h-48 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center transition hover:border-emerald-400 hover:bg-emerald-50"
          >
            <span className="text-base font-bold text-slate-900">
              {file ? file.name : "คลิกเพื่อเลือกเอกสาร"}
            </span>

            <span className="mt-2 text-sm text-slate-500">
              PDF, DOCX หรือ TXT
            </span>

            {file && (
              <span className="mt-2 text-xs font-semibold text-emerald-700">
                {(file.size / 1024 / 1024).toFixed(2)} MB
              </span>
            )}

            <input
              id="documentFile"
              name="documentFile"
              type="file"
              accept=".pdf,.docx,.txt,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={isUploading}
              onChange={(event) => {
                const selectedFile =
                  event.target.files?.[0] ?? null;

                setFile(selectedFile);
                setErrorMessage("");

                if (
                  selectedFile &&
                  documentTitle.trim() === ""
                ) {
                  setDocumentTitle(
                    selectedFile.name.replace(
                      /\.[^/.]+$/,
                      "",
                    ),
                  );
                }
              }}
              className="sr-only"
            />
          </label>
        </div>

        {errorMessage && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
            <p className="text-sm font-semibold text-red-700">
              {errorMessage}
            </p>
          </div>
        )}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={isUploading}
            onClick={() => router.back()}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={isUploading || !file}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isUploading
              ? "กำลังอ่านและอัปโหลด..."
              : "Upload Document"}
          </button>
        </div>
      </form>
    </section>
  );
}