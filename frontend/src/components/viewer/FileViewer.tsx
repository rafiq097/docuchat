"use client";

import { Download, FileText } from "lucide-react";
import Link from "next/link";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, request } from "@/lib/api";
import type { DocumentVersion } from "@/lib/types";
import { Spinner } from "../ui/Button";

const TEXT_EXTENSIONS = [".txt", ".md", ".csv"];

type Content =
  | {
      kind: "pdf";
      pdf: PDFDocumentProxy;
      pageSizes: { width: number; height: number }[];
    }
  | { kind: "text"; text: string }
  | { kind: "download" };

/**
 * Shows a stored file inside the app. PDFs are drawn to canvas by pdf.js with no annotation, link, form or
 * script layer, so nothing inside the file can act. Text files are shown as escaped plain text. DOCX downloads.
 */
export function FileViewer({
  documentId,
  citedPage,
}: {
  documentId: string;
  citedPage: number | null;
}) {
  const fileUrl = `/api/documents/${documentId}/file`;

  const [version, setVersion] = useState<DocumentVersion | null>(null);
  const [content, setContent] = useState<Content | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;

    const load = async () => {
      const { document: loaded } = await request<{ document: DocumentVersion }>(
        "GET",
        `/documents/${documentId}`,
      );
      if (cancelled) return;
      setVersion(loaded);
      window.document.title = `${loaded.filename} - DocuChat`;

      const isPdf = loaded.mimeType === "application/pdf";
      const isText = TEXT_EXTENSIONS.some((extension) =>
        loaded.filename.toLowerCase().endsWith(extension),
      );
      if (!isPdf && !isText) {
        setContent({ kind: "download" });
        return;
      }

      const response = await fetch(fileUrl);
      // The record loaded above, so a 404 here means the stored file itself is missing on this server.
      if (!response.ok)
        throw new Error(response.status === 404 ? "The original file is missing on this server." : "The file could not be loaded.");
      if (isText) {
        const text = await response.text();
        if (!cancelled) setContent({ kind: "text", text });
        return;
      }

      // Loaded on demand so pdf.js only ships to this page.
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      loadingTask = pdfjs.getDocument({
        data: new Uint8Array(await response.arrayBuffer()),
      });
      const pdf = await loadingTask.promise;
      const pages = await Promise.all(
        Array.from({ length: pdf.numPages }, (_, index) =>
          pdf.getPage(index + 1),
        ),
      );
      if (!cancelled)
        setContent({
          kind: "pdf",
          pdf,
          pageSizes: pages.map((page) => page.getViewport({ scale: 1 })),
        });
    };

    load().catch((error: unknown) => {
      if (!cancelled)
        setFailure(
          error instanceof ApiError && error.status === 401
            ? "Sign in to view this file."
            : errorMessage(error),
        );
    });

    return () => {
      cancelled = true;
      loadingTask?.destroy();
    };
  }, [documentId, fileUrl]);

  useEffect(() => {
    if (content?.kind === "pdf" && citedPage)
      window.document.getElementById(`page-${citedPage}`)?.scrollIntoView();
  }, [content, citedPage]);

  return (
    <div className="flex h-full flex-col bg-fill">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-canvas px-4">
        <FileText size={16} className="shrink-0 text-muted" />
        <span className="truncate text-[14px] font-medium">
          {version?.filename ?? "Loading"}
        </span>
        {version && (
          <span className="shrink-0 font-mono text-[12px] text-muted">
            v{version.version}
          </span>
        )}
        {content?.kind === "pdf" && (
          <span className="hidden shrink-0 text-[13px] text-muted sm:inline">
            {content.pageSizes.length}{" "}
            {content.pageSizes.length === 1 ? "page" : "pages"}
          </span>
        )}
        {version && (
          <a
            href={fileUrl}
            download={version.filename}
            className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-[13px] font-medium transition hover:bg-fill"
          >
            <Download size={14} />
            Download
          </a>
        )}
      </header>

      <main className="flex-1 overflow-y-auto">
        {failure ? (
          <p className="pt-24 text-center text-[14px] text-muted">
            {failure}
            {failure.startsWith("Sign in") && (
              <Link
                href="/?auth=login"
                className="ml-1 font-medium text-link hover:underline"
              >
                Sign in
              </Link>
            )}
          </p>
        ) : !content ? (
          <div className="flex justify-center pt-24 text-muted">
            <Spinner className="size-5" />
          </div>
        ) : content.kind === "pdf" ? (
          <div className="mx-auto flex max-w-[900px] flex-col gap-4 px-3 py-6 sm:px-6">
            {content.pageSizes.map((size, index) => (
              <PdfPage
                key={index}
                pdf={content.pdf}
                pageNumber={index + 1}
                aspectRatio={size.width / size.height}
                cited={index + 1 === citedPage}
              />
            ))}
          </div>
        ) : content.kind === "text" ? (
          <pre className="mx-auto max-w-[900px] px-4 py-6 font-mono text-[13px] leading-relaxed whitespace-pre-wrap break-words text-ink sm:px-6">
            {content.text}
          </pre>
        ) : (
          <p className="pt-24 text-center text-[14px] text-muted">
            This file type cannot be previewed. Use Download to open it.
          </p>
        )}
      </main>
    </div>
  );
}

interface PdfPageProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  aspectRatio: number;
  cited: boolean;
}

/** One PDF page. It keeps its final size from the start and only draws once it nears the screen. */
function PdfPage({ pdf, pageNumber, aspectRatio, cited }: PdfPageProps) {
  const [nearScreen, setNearScreen] = useState(false);
  const [drawFailed, setDrawFailed] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Starts drawing about a screen ahead so pages are ready before they scroll into view.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNearScreen(true);
          observer.disconnect();
        }
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!nearScreen || !container || !canvas) return;
    let cancelled = false;
    let cancelRender = () => {};

    pdf
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return;
        const scale =
          (container.clientWidth / page.getViewport({ scale: 1 }).width) *
          window.devicePixelRatio;
        const viewport = page.getViewport({ scale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const task = page.render({ canvas, viewport });
        cancelRender = () => task.cancel();
        return task.promise;
      })
      .catch((error: unknown) => {
        if (
          !cancelled &&
          !(
            error instanceof Error &&
            error.name === "RenderingCancelledException"
          )
        )
          setDrawFailed(true);
      });

    return () => {
      cancelled = true;
      cancelRender();
    };
  }, [nearScreen, pdf, pageNumber]);

  return (
    <div id={`page-${pageNumber}`} className="scroll-mt-4">
      <div
        ref={containerRef}
        style={{ aspectRatio }}
        className={`relative overflow-hidden rounded-sm bg-white shadow-sm ${cited ? "ring-2 ring-link" : ""}`}
      >
        <canvas ref={canvasRef} className="block size-full" />
        {drawFailed && (
          <p className="absolute inset-0 flex items-center justify-center text-[13px] text-neutral-500">
            This page could not be drawn.
          </p>
        )}
      </div>
      <p className="mt-1.5 text-center font-mono text-[11.5px] text-muted">
        {pageNumber}
        {cited && " (cited)"}
      </p>
    </div>
  );
}
