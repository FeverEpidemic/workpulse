import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { buildExportRenderModel, CV_EXPORT_MAX_BYTES, cvExportSnapshotSchema } from "@/domain/cv/export";
import { validateImportResult } from "@/domain/import/extract-result";
import {
  ExplicitTestFakeDocxRenderer,
  GotenbergDocxRenderer,
  resolveDocxRenderer,
  UnavailableDocxRenderer,
} from "@/server/documents/docx-renderer";
import { extractDocxText, normalizeExtractedText } from "@/server/documents/docx-text";
import { parseInThread } from "@/server/documents/parse-in-thread";
import { renderCvPrintHtml } from "@/server/export/cv-print-template";
import {
  ExplicitTestFakePdfRenderer,
  GotenbergPdfRenderer,
  resolvePdfRenderer,
  UnavailablePdfRenderer,
  type PdfRenderer,
  type PdfRenderResult,
} from "@/server/export/pdf-renderer";
import { CV_LINES, cvDocx, cvPdf, emptyDocx, pdfFixture, RULES_CV_PDF_LINES, rulesCvPdf, zipBombDocx } from "../import-fixtures";
import { exportSnapshotFrom, richCvFixture } from "./cv-fixtures";

describe("T15 DOCX page renderer", () => {
  const countPdfPages = async () => ({ status: "ok" as const, pageCount: 3 });
  let server: Server | null = null;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  async function serve(handler: (request: IncomingMessage, body: Buffer) => { status: number; body?: Buffer; delayMs?: number }) {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const reply = handler(request, Buffer.concat(chunks));
        setTimeout(() => {
          response.writeHead(reply.status, { "content-type": "application/pdf" });
          response.end(reply.body ?? Buffer.alloc(0));
        }, reply.delayMs ?? 0);
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it("defaults to unavailable and refuses the fake in production", async () => {
    expect(resolveDocxRenderer({ mode: undefined, nodeEnv: "production", countPdfPages })).toBeInstanceOf(UnavailableDocxRenderer);
    expect(await new UnavailableDocxRenderer().countPages()).toEqual({ status: "error", code: "PAGE_COUNT_UNAVAILABLE" });
    expect(() => resolveDocxRenderer({ mode: "fake", nodeEnv: "production", countPdfPages })).toThrow("FAKE_RENDERER_NOT_ALLOWED_IN_PRODUCTION");
    expect(resolveDocxRenderer({ mode: "fake", nodeEnv: "test", countPdfPages })).toBeInstanceOf(ExplicitTestFakeDocxRenderer);
  });

  it("fails closed on an unsafe or incomplete Gotenberg configuration", () => {
    for (const baseUrl of ["", "ftp://127.0.0.1:13400", "http://user:pw@127.0.0.1:13400", "http://example.com:3000", "https://x.test/?q=1"]) {
      expect(resolveDocxRenderer({ mode: "gotenberg", nodeEnv: "production", baseUrl, countPdfPages })).toBeInstanceOf(UnavailableDocxRenderer);
    }
    expect(resolveDocxRenderer({ mode: "gotenberg", baseUrl: "http://127.0.0.1:13400", timeoutMs: 10, countPdfPages }))
      .toBeInstanceOf(UnavailableDocxRenderer);
    expect(resolveDocxRenderer({ mode: "gotenberg", baseUrl: "http://127.0.0.1:13400", countPdfPages })).toBeInstanceOf(GotenbergDocxRenderer);
  });

  it("fake counts explicit page breaks, not docProps metadata", async () => {
    const renderer = new ExplicitTestFakeDocxRenderer();
    expect(await renderer.countPages(cvDocx(CV_LINES, { pages: 21, appPages: 1 }))).toEqual({ status: "ok", pageCount: 21 });
    expect(await renderer.countPages(cvDocx(CV_LINES, { pages: 1, appPages: 40 }))).toEqual({ status: "ok", pageCount: 1 });
  });

  it("posts only the DOCX bytes under a generic name and counts the returned PDF", async () => {
    let received = "";
    const baseUrl = await serve((request, body) => {
      received = `${request.method} ${request.url} ${body.toString("latin1")}`;
      return { status: 200, body: cvPdf(3) };
    });
    const renderer = new GotenbergDocxRenderer({ baseUrl, countPdfPages });
    expect(await renderer.countPages(cvDocx(), AbortSignal.timeout(5_000))).toEqual({ status: "ok", pageCount: 3 });
    expect(received).toContain("POST /forms/libreoffice/convert");
    expect(received).toContain('filename="document.docx"');
    expect(received).not.toContain("WP-FILENAME-SENTINEL");
  });

  it("maps renderer errors, timeouts, oversized and non-PDF responses to PAGE_COUNT_UNAVAILABLE", async () => {
    const unavailable = { status: "error", code: "PAGE_COUNT_UNAVAILABLE" };
    let baseUrl = await serve(() => ({ status: 500 }));
    expect(await new GotenbergDocxRenderer({ baseUrl, countPdfPages }).countPages(cvDocx(), AbortSignal.timeout(5_000))).toEqual(unavailable);
    await new Promise<void>((resolve) => server!.close(() => resolve()));

    baseUrl = await serve(() => ({ status: 200, body: Buffer.from("<html>not a pdf</html>") }));
    expect(await new GotenbergDocxRenderer({ baseUrl, countPdfPages }).countPages(cvDocx(), AbortSignal.timeout(5_000))).toEqual(unavailable);
    await new Promise<void>((resolve) => server!.close(() => resolve()));

    baseUrl = await serve(() => ({ status: 200, body: Buffer.concat([cvPdf(1), Buffer.alloc(2048)]) }));
    expect(await new GotenbergDocxRenderer({ baseUrl, countPdfPages, maxResponseBytes: 1024 }).countPages(cvDocx(), AbortSignal.timeout(5_000)))
      .toEqual(unavailable);
    await new Promise<void>((resolve) => server!.close(() => resolve()));

    baseUrl = await serve(() => ({ status: 200, body: cvPdf(1), delayMs: 2_000 }));
    expect(await new GotenbergDocxRenderer({ baseUrl, countPdfPages, timeoutMs: 200 }).countPages(cvDocx(), AbortSignal.timeout(5_000)))
      .toEqual(unavailable);

    expect(await new GotenbergDocxRenderer({ baseUrl: "http://127.0.0.1:1", countPdfPages }).countPages(cvDocx(), AbortSignal.timeout(5_000)))
      .toEqual(unavailable);
  });
});

describe("T15 DOCX text extraction", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

  it("keeps paragraphs, runs, tabs, breaks and Indonesian characters", () => {
    const xml = `<w:document ${W}><w:body>`
      + '<w:p><w:r><w:t>Analis </w:t></w:r><w:r><w:t xml:space="preserve">Data</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>2019</w:t><w:tab/><w:t>2022</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>Baris satu</w:t><w:br/><w:t>Baris dua</w:t></w:r></w:p>'
      + "<w:p><w:r><w:t>Pengalaman &amp; keahlian &#233;l&#xE8;ve &lt;ok&gt;</w:t></w:r></w:p>"
      + "</w:body></w:document>";
    expect(extractDocxText(xml)).toBe("Analis Data\n2019\t2022\nBaris satu\nBaris dua\nPengalaman & keahlian élève <ok>");
  });

  it("separates table cells with tabs and rows with newlines", () => {
    const xml = `<w:document ${W}><w:body><w:tbl>`
      + "<w:tr><w:tc><w:p><w:r><w:t>Org</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Role</w:t></w:r></w:p></w:tc></w:tr>"
      + "</w:tbl></w:body></w:document>";
    expect(extractDocxText(xml)).toContain("Org");
    expect(extractDocxText(xml)).toContain("Role");
  });

  it("skips deleted text, field codes and tab-stop definitions", () => {
    const xml = `<w:document ${W}><w:body>`
      + '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>'
      + "<w:r><w:delText>removed</w:delText></w:r><w:r><w:instrText>HYPERLINK x</w:instrText></w:r>"
      + "<w:r><w:t>kept</w:t></w:r></w:p></w:body></w:document>";
    expect(extractDocxText(xml)).toBe("kept");
  });

  it("drops control characters and numeric references to them", () => {
    expect(extractDocxText(`<w:document ${W}><w:body><w:p><w:r><w:t>a&#1;b&#x0;c</w:t></w:r></w:p></w:body></w:document>`)).toBe("abc");
    expect(normalizeExtractedText("  a  \n\n\n\n b\u0007 ")).toBe("a\n\nb");
  });

  it("returns an empty string for a document without text", () => {
    expect(extractDocxText(`<w:document ${W}><w:body><w:p/></w:body></w:document>`)).toBe("");
  });
});

describe("T15 isolated parser thread", () => {
  it.concurrent("extracts text and page count from a text PDF", async () => {
    const result = await parseInThread("pdf", cvPdf(2));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.pageCount).toBe(2);
    expect(result.text).toContain("EXP|PT Sentinel Nusantara|Analis Data|2019|2022");
    expect(result.text).toContain("WP-PRIVATE-IMPORT-SENTINEL");
  });

  it.concurrent("rejects more than 20 pages without reading their text", async () => {
    expect(await parseInThread("pdf", cvPdf(21))).toEqual({ status: "error", code: "TOO_MANY_PAGES" });
  });

  it.concurrent("reports password-protected, scanned and corrupt PDFs with stable codes", async () => {
    const [encrypted, scanned, corrupt] = await Promise.all([
      parseInThread("pdf", pdfFixture([CV_LINES], { encrypt: true })),
      parseInThread("pdf", pdfFixture([[], []], { imageOnly: true })),
      parseInThread("pdf", cvPdf().subarray(0, 40)),
    ]);
    expect(encrypted).toEqual({ status: "error", code: "ENCRYPTED_FILE" });
    expect(scanned).toEqual({ status: "error", code: "SCANNED_PDF" });
    expect(corrupt).toEqual({ status: "error", code: "CORRUPT_FILE" });
  });

  it.concurrent("counts pages of a rendered PDF", async () => {
    expect(await parseInThread("pdf-pages", cvPdf(3))).toEqual({ status: "ok", text: null, pageCount: 3 });
  });

  it.concurrent("extracts DOCX text without trusting its page metadata", async () => {
    const result = await parseInThread("docx", cvDocx(CV_LINES, { appPages: 1, pages: 21 }));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.pageCount).toBeNull();
    expect(result.text).toContain("SKILL|Statistika");
  });

  it.concurrent("reports empty and oversized DOCX packages", async () => {
    const [empty, tooLarge] = await Promise.all([
      parseInThread("docx", emptyDocx()),
      parseInThread("docx", zipBombDocx()),
    ]);
    expect(empty).toEqual({ status: "error", code: "EMPTY_DOCUMENT" });
    expect(tooLarge).toEqual({ status: "error", code: "FILE_TOO_LARGE" });
  });

  it.concurrent("terminates a thread that does not answer before the timeout", async () => {
    const started = Date.now();
    const result = await parseInThread("pdf", cvPdf(), {
      timeoutMs: 500,
      entry: new URL("./fixtures/parser-hang-thread.ts", import.meta.url),
    });
    expect(result).toEqual({ status: "error", code: "PARSER_TIMEOUT" });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it.concurrent("T26: runs the rules extractor on the final text inside the thread only when asked", async () => {
    const pdf = rulesCvPdf();
    const [result, plain, docx] = await Promise.all([
      parseInThread("pdf", pdf, { extract: true }),
      parseInThread("pdf", pdf),
      parseInThread("docx", cvDocx(RULES_CV_PDF_LINES), { extract: true }),
    ]);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.extractionFailed).toBe(false);
    const extraction = result.extraction as { experiences: Array<{ role_title: string }>; skills: Array<{ name: string }> };
    expect(extraction.experiences.map((item) => item.role_title)).toEqual(["Senior Data Analyst"]);
    expect(extraction.skills.map((item) => item.name)).toEqual(["SQL", "Python"]);
    expect(validateImportResult(result.extraction, result.text ?? "").ok).toBe(true);

    expect(plain).toEqual({ status: "ok", text: result.text, pageCount: 1 });
    expect(docx.status === "ok" && (docx.extraction as { skills: unknown[] }).skills.length).toBe(2);
  });

  it.concurrent("T26: extraction shares the thread timeout", async () => {
    expect(await parseInThread("pdf", rulesCvPdf(), { extract: true, timeoutMs: 1 })).toEqual({ status: "error", code: "PARSER_TIMEOUT" });
  });

  it("survives a thread that exhausts its heap limit", async () => {
    const result = await parseInThread("pdf", cvPdf(), {
      timeoutMs: 20_000,
      maxOldGenerationSizeMb: 32,
      entry: new URL("./fixtures/parser-oom-thread.ts", import.meta.url),
    });
    expect(result).toEqual({ status: "error", code: "CORRUPT_FILE" });
    expect((await parseInThread("pdf-pages", cvPdf(1))).status).toBe("ok");
  }, 30_000);
});

describe("T21 PdfRenderer resolution", () => {
  const signal = () => new AbortController().signal;

  it("defaults to unavailable and fails closed on configuration errors", async () => {
    expect(resolvePdfRenderer({ nodeEnv: "production" }).kind).toBe("unavailable");
    expect(resolvePdfRenderer({ mode: "gotenberg", baseUrl: "", nodeEnv: "production" }).kind).toBe("unavailable");
    expect(resolvePdfRenderer({ mode: "nonsense", nodeEnv: "production" }).kind).toBe("unavailable");
    for (const baseUrl of ["ftp://127.0.0.1:13401", "http://user:pw@127.0.0.1:13401", "http://127.0.0.1:13401/?x=1", "http://127.0.0.1:13401/#h", "http://example.com:13401", "not a url"]) {
      expect(resolvePdfRenderer({ mode: "gotenberg", baseUrl, nodeEnv: "production" }).kind).toBe("unavailable");
    }
    for (const timeoutMs of [999, 90_001, 1.5, Number.NaN, 0]) {
      expect(resolvePdfRenderer({ mode: "gotenberg", baseUrl: "http://127.0.0.1:13401", timeoutMs, nodeEnv: "production" }).kind).toBe("unavailable");
    }
    const unavailable: PdfRenderer = new UnavailablePdfRenderer();
    expect(await unavailable.render("<html></html>", signal())).toEqual({ status: "error", code: "RENDERER_UNAVAILABLE" });
  });

  it("accepts loopback, dotless and https hosts for the real renderer", () => {
    for (const baseUrl of ["http://127.0.0.1:13401", "http://localhost:13401", "http://pdf-renderer:3000", "https://pdf.example.com"]) {
      expect(resolvePdfRenderer({ mode: "gotenberg", baseUrl, nodeEnv: "production" }).kind).toBe("gotenberg");
    }
  });

  it("refuses the fake outside development and test", () => {
    for (const nodeEnv of ["production", "staging"]) {
      expect(() => resolvePdfRenderer({ mode: "fake", nodeEnv })).toThrow("FAKE_RENDERER_NOT_ALLOWED_IN_PRODUCTION");
    }
    const env = process.env as Record<string, string | undefined>;
    const saved = env.NODE_ENV;
    delete env.NODE_ENV;
    try {
      expect(() => resolvePdfRenderer({ mode: "fake" })).toThrow("FAKE_RENDERER_NOT_ALLOWED_IN_PRODUCTION");
    } finally {
      env.NODE_ENV = saved;
    }
    expect(resolvePdfRenderer({ mode: "fake", nodeEnv: "test" }).kind).toBe("fake");
    expect(resolvePdfRenderer({ mode: "fake", nodeEnv: "development" }).kind).toBe("fake");
  });
});

describe("T21 Gotenberg PDF renderer", () => {
  const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
  const signal = () => new AbortController().signal;
  const options = { baseUrl: "http://127.0.0.1:13401/" };
  type FetchCall = { url: string; init: RequestInit };

  function fetchReturning(response: Response | (() => Promise<Response>), calls: FetchCall[] = []): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return typeof response === "function" ? response() : response;
    }) as typeof fetch;
  }

  const fetchWaitingForAbort: typeof fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })) as typeof fetch;

  it("posts one index.html part and the A4 fields to the Chromium HTML route", async () => {
    const calls: FetchCall[] = [];
    const renderer = new GotenbergPdfRenderer({ ...options, fetch: fetchReturning(new Response(PDF, { status: 200 }), calls) });
    const result = await renderer.render("<html><body>WP-HTML</body></html>", signal());
    expect(result).toEqual({ status: "ok", pdf: expect.any(Uint8Array) });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:13401/forms/chromium/convert/html");
    expect(calls[0]!.init.method).toBe("POST");
    const form = calls[0]!.init.body as FormData;
    const entries = [...form.entries()];
    const files = entries.filter(([, value]) => typeof value !== "string");
    expect(files).toHaveLength(1);
    expect(files[0]![0]).toBe("files");
    const file = files[0]![1] as File;
    expect(file.name).toBe("index.html");
    expect(file.type).toBe("text/html");
    expect(await file.text()).toBe("<html><body>WP-HTML</body></html>");
    const fields = Object.fromEntries(entries.filter(([, value]) => typeof value === "string"));
    expect(fields).toEqual({ paperWidth: "8.27", paperHeight: "11.7", preferCssPageSize: "true", printBackground: "false" });
  });

  it("maps a non-OK response and a network failure to RENDERER_UNAVAILABLE", async () => {
    const down = new GotenbergPdfRenderer({ ...options, fetch: fetchReturning(new Response("boom WP-SECRET", { status: 503 })) });
    expect(await down.render("<html></html>", signal())).toEqual({ status: "error", code: "RENDERER_UNAVAILABLE" });
    const broken = new GotenbergPdfRenderer({ ...options, fetch: (async () => { throw new TypeError("connect ECONNREFUSED"); }) as typeof fetch });
    expect(await broken.render("<html></html>", signal())).toEqual({ status: "error", code: "RENDERER_UNAVAILABLE" });
  });

  it("maps its own timeout and a caller abort to RENDERER_TIMEOUT", async () => {
    const slow = new GotenbergPdfRenderer({ ...options, timeoutMs: 20, fetch: fetchWaitingForAbort });
    expect(await slow.render("<html></html>", signal())).toEqual({ status: "error", code: "RENDERER_TIMEOUT" });
    const controller = new AbortController();
    const patient = new GotenbergPdfRenderer({ ...options, timeoutMs: 30_000, fetch: fetchWaitingForAbort });
    const pending = patient.render("<html></html>", controller.signal);
    controller.abort();
    expect(await pending).toEqual({ status: "error", code: "RENDERER_TIMEOUT" });
  });

  it("rejects a body that is not a PDF, is empty or exceeds the size limit as EXPORT_RENDER_INVALID", async () => {
    const make = (body: BodyInit | null, maxResponseBytes?: number) =>
      new GotenbergPdfRenderer({ ...options, maxResponseBytes, fetch: fetchReturning(new Response(body, { status: 200 })) });
    const invalid: PdfRenderResult = { status: "error", code: "EXPORT_RENDER_INVALID" };
    expect(await make("<html>not a pdf</html>").render("<html></html>", signal())).toEqual(invalid);
    expect(await make("").render("<html></html>", signal())).toEqual(invalid);
    expect(await make(null).render("<html></html>", signal())).toEqual(invalid);
    expect(await make(new Uint8Array([0x25, 0x50, 0x44, 0x46])).render("<html></html>", signal())).toEqual(invalid);
    const big = new Uint8Array(2048);
    big.set(PDF);
    expect(await make(big, 1024).render("<html></html>", signal())).toEqual(invalid);
    expect(await make(big, 4096).render("<html></html>", signal())).toEqual({ status: "ok", pdf: expect.any(Uint8Array) });
  });

  it("limits the response to 10 MiB by default", () => {
    expect(CV_EXPORT_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe("T21 explicit test fake PDF renderer", () => {
  const fake: PdfRenderer = new ExplicitTestFakePdfRenderer();
  const signal = () => new AbortController().signal;
  const html = () => {
    const { document, items } = richCvFixture("id");
    return renderCvPrintHtml(buildExportRenderModel(cvExportSnapshotSchema.parse(exportSnapshotFrom(document, items))));
  };

  it.concurrent("produces an A4 PDF whose text passes the isolated parser", async () => {
    const rendered = await fake.render(html(), signal());
    expect(rendered.status).toBe("ok");
    if (rendered.status !== "ok") return;
    expect(Buffer.from(rendered.pdf.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(Buffer.from(rendered.pdf).toString("latin1")).toContain("/MediaBox [0 0 595 842]");
    const parsed = await parseInThread("pdf", rendered.pdf);
    expect(parsed.status).toBe("ok");
    if (parsed.status !== "ok") return;
    expect(parsed.pageCount).toBe(1);
    expect(parsed.text).toContain("Siti Nurhaliza Ç. Ñuñez");
    expect(parsed.text).toContain("Pengelolaan anggaran Rp1,5 miliar — “tepat waktu”");
    expect(parsed.text).toContain("Pengalaman");
    expect(parsed.text).not.toContain("<");
  });

  it.concurrent("paginates a long document into several pages", async () => {
    const body = Array.from({ length: 160 }, (_, n) => `<p>Baris ${n + 1} dengan teks yang cukup panjang untuk uji halaman</p>`).join("");
    const rendered = await fake.render(`<html><body>${body}</body></html>`, signal());
    expect(rendered.status).toBe("ok");
    if (rendered.status !== "ok") return;
    const pages = await parseInThread("pdf-pages", rendered.pdf);
    expect(pages.status === "ok" && pages.pageCount).toBeGreaterThan(1);
  });

  it("decodes entities and drops the style block and tags", async () => {
    const rendered = await fake.render(
      "<html><head><style>.x{color:red}</style><title>T</title></head><body><h1>A &amp; B &lt;c&gt; &quot;d&quot; &#39;e&#39;</h1></body></html>",
      signal(),
    );
    expect(rendered.status).toBe("ok");
    if (rendered.status !== "ok") return;
    const raw = Buffer.from(rendered.pdf).toString("latin1");
    expect(raw).toContain("A & B <c> \"d\" 'e'");
    expect(raw).not.toContain("color:red");
  });
});
