/**
 * Small, dependency-free PDF-1.4 writer for multi-page A4 landscape wiring sheets.
 * Embeds one baseline JPEG image per page using `/Filter /DCTDecode`.
 */

/** A4 landscape width in PostScript points (297 mm). */
export const PDF_A4_LANDSCAPE_W = 841.89;
/** A4 landscape height in PostScript points (210 mm). */
export const PDF_A4_LANDSCAPE_H = 595.28;

export interface PdfJpegPage {
  /** Raw JPEG bytes (baseline DCT, RGB). */
  jpeg: Uint8Array;
  /** Image width in pixels. */
  width: number;
  /** Image height in pixels. */
  height: number;
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0x7f;
  }
  return out;
}

function fmtPt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/**
 * Formats the download filename for a plan's PDF: `<plan title> wiring sheets.pdf`,
 * stripping characters that are illegal in Windows/macOS/mobile file names.
 */
export function pdfFilename(title: string): string {
  const clean = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${clean.length > 0 ? clean : "IGOR"} wiring sheets.pdf`;
}

/**
 * Builds a valid PDF-1.4 document with one A4 landscape page per JPEG image.
 * Zero external dependencies; safe to run in any browser or Node environment.
 */
export function buildJpegPdf(pages: readonly PdfJpegPage[]): Uint8Array<ArrayBuffer> {
  if (pages.length === 0) {
    throw new Error("buildJpegPdf requires at least one page.");
  }

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p.width <= 0 || p.height <= 0 || !Number.isFinite(p.width) || !Number.isFinite(p.height)) {
      throw new Error(`Page ${i + 1} has invalid image dimensions (${p.width}x${p.height}).`);
    }
    if (p.jpeg.byteLength < 2) {
      throw new Error(`Page ${i + 1} has an empty JPEG payload.`);
    }
  }

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };
  const pushAscii = (text: string) => push(asciiBytes(text));

  // PDF-1.4 header + binary marker comment (4 bytes >= 0x80 per PDF spec §3.4.1).
  pushAscii("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object layout:
  //   1: Catalog
  //   2: Pages
  //   For page i (0-based):
  //     3 + 3*i: Page dictionary
  //     4 + 3*i: Image XObject (JPEG stream)
  //     5 + 3*i: Content stream (places /Im0 filling A4 landscape)
  const totalObjects = 2 + pages.length * 3;
  const objOffsets = new Array<number>(totalObjects + 1).fill(0);

  const beginObj = (id: number) => {
    objOffsets[id] = offset;
    pushAscii(`${id} 0 obj\n`);
  };
  const endObj = () => pushAscii("endobj\n");

  // 1: Catalog
  beginObj(1);
  pushAscii("<< /Type /Catalog /Pages 2 0 R >>\n");
  endObj();

  // 2: Pages
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  beginObj(2);
  pushAscii(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`);
  endObj();

  const pageW = PDF_A4_LANDSCAPE_W;
  const pageH = PDF_A4_LANDSCAPE_H;

  pages.forEach((page, i) => {
    const pageId = 3 + i * 3;
    const imgId = 4 + i * 3;
    const contentId = 5 + i * 3;

    // Fit image inside A4 landscape preserving aspect ratio; snap exact A4 pages edge-to-edge.
    const scale = Math.min(pageW / page.width, pageH / page.height);
    let drawW = page.width * scale;
    let drawH = page.height * scale;
    let tx = (pageW - drawW) / 2;
    let ty = (pageH - drawH) / 2;
    if (Math.abs(drawW - pageW) < 0.6 && Math.abs(drawH - pageH) < 0.6) {
      drawW = pageW;
      drawH = pageH;
      tx = 0;
      ty = 0;
    }

    // Page object
    beginObj(pageId);
    pushAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtPt(pageW)} ${fmtPt(pageH)}] ` +
        `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\n`,
    );
    endObj();

    // Image XObject
    beginObj(imgId);
    pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${Math.round(page.width)} /Height ${Math.round(page.height)} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.byteLength} >>\nstream\n`,
    );
    push(page.jpeg);
    pushAscii("\nendstream\n");
    endObj();

    // Content stream
    const streamStr = `q\n${fmtPt(drawW)} 0 0 ${fmtPt(drawH)} ${fmtPt(tx)} ${fmtPt(ty)} cm\n/Im0 Do\nQ\n`;
    const streamBytes = asciiBytes(streamStr);
    beginObj(contentId);
    pushAscii(`<< /Length ${streamBytes.byteLength} >>\nstream\n`);
    push(streamBytes);
    pushAscii("endstream\n");
    endObj();
  });

  // Cross-reference table (every entry is strictly 20 bytes per PDF 1.4 spec).
  const xrefOffset = offset;
  pushAscii(`xref\n0 ${totalObjects + 1}\n`);
  pushAscii("0000000000 65535 f \n");
  for (let id = 1; id <= totalObjects; id++) {
    pushAscii(`${String(objOffsets[id]).padStart(10, "0")} 00000 n \n`);
  }

  // Trailer
  pushAscii(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  const out = new Uint8Array(new ArrayBuffer(offset));
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}
