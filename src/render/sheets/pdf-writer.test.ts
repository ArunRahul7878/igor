import { describe, expect, it } from "vitest";
import {
  PDF_A4_LANDSCAPE_H,
  PDF_A4_LANDSCAPE_W,
  buildJpegPdf,
  pdfFilename,
} from "./pdf-writer";

/** Minimal valid-looking JPEG byte sequence (SOI + APP0 + synthetic payload + EOI). */
function fakeJpeg(tag: number, payloadLen = 32): Uint8Array {
  const bytes = new Uint8Array(payloadLen + 6);
  bytes[0] = 0xff;
  bytes[1] = 0xd8; // SOI
  bytes[2] = 0xff;
  bytes[3] = 0xe0; // APP0
  for (let i = 0; i < payloadLen; i++) {
    bytes[4 + i] = (tag * 37 + i) & 0xff;
  }
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9; // EOI
  return bytes;
}

function bytesToLatin1(buf: Uint8Array): string {
  let out = "";
  for (let i = 0; i < buf.length; i++) out += String.fromCharCode(buf[i]);
  return out;
}

describe("hand-written PDF-1.4 JPEG writer", () => {
  it("writes a valid multi-page A4 landscape PDF with exact byte-offset xref table and embedded JPEG streams", () => {
    const pages = [1, 2, 3, 4, 5].map((n) => ({
      jpeg: fakeJpeg(n, 40 + n * 7),
      width: 2246,
      height: 1588,
    }));

    const pdf = buildJpegPdf(pages);
    const text = bytesToLatin1(pdf);

    // Header & EOF trailer
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.endsWith("%%EOF\n")).toBe(true);

    // Page count & A4 landscape MediaBox on every page
    expect(text).toContain("/Count 5");
    const mediaBoxMatches = text.match(/\/MediaBox \[0 0 841\.89 595\.28\]/g) ?? [];
    expect(mediaBoxMatches).toHaveLength(5);
    expect(PDF_A4_LANDSCAPE_W).toBe(841.89);
    expect(PDF_A4_LANDSCAPE_H).toBe(595.28);

    // DCTDecode image XObjects with exact pixel dimensions and binary payloads
    const dctMatches = text.match(/\/Filter \/DCTDecode/g) ?? [];
    expect(dctMatches).toHaveLength(5);
    expect(text).toContain("/Width 2246 /Height 1588 /ColorSpace /DeviceRGB /BitsPerComponent 8");

    // Verify startxref points to the exact byte offset of `xref\n`
    const startXrefMatch = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch![1]);
    expect(text.slice(xrefOffset, xrefOffset + 5)).toBe("xref\n");

    // Parse every 20-byte xref entry and verify each object starts at its exact recorded byte offset
    const totalObjects = 2 + pages.length * 3; // 17 objects (+ free object 0 = 18 entries)
    const xrefSection = text.slice(xrefOffset);
    const xrefLines = xrefSection.split("\n");
    expect(xrefLines[0]).toBe("xref");
    expect(xrefLines[1]).toBe(`0 ${totalObjects + 1}`);
    expect(`${xrefLines[2]}\n`).toBe("0000000000 65535 f \n");
    expect(`${xrefLines[2]}\n`.length).toBe(20);

    for (let id = 1; id <= totalObjects; id++) {
      const entry = `${xrefLines[2 + id]}\n`;
      expect(entry.length, `xref entry ${id} is 20 bytes`).toBe(20);
      expect(entry.endsWith(" 00000 n \n")).toBe(true);
      const objOffset = Number(entry.slice(0, 10));
      const expectedHeader = `${id} 0 obj\n`;
      expect(
        text.slice(objOffset, objOffset + expectedHeader.length),
        `object ${id} starts at offset ${objOffset}`,
      ).toBe(expectedHeader);
    }

    // Verify each page's binary JPEG bytes are embedded verbatim without UTF-8 corruption
    pages.forEach((p, idx) => {
      const imgObjId = 4 + idx * 3;
      const entry = xrefLines[2 + imgObjId];
      const objOffset = Number(entry.slice(0, 10));
      const streamMarker = "stream\n";
      const streamIdx = text.indexOf(streamMarker, objOffset);
      expect(streamIdx).toBeGreaterThan(objOffset);
      const payloadStart = streamIdx + streamMarker.length;
      const embedded = pdf.slice(payloadStart, payloadStart + p.jpeg.byteLength);
      expect(Array.from(embedded)).toEqual(Array.from(p.jpeg));
    });
  });

  it("rejects empty page lists and invalid image dimensions", () => {
    expect(() => buildJpegPdf([])).toThrow(/at least one page/i);
    expect(() => buildJpegPdf([{ jpeg: fakeJpeg(1), width: 0, height: 100 }])).toThrow(/invalid image dimensions/i);
    expect(() => buildJpegPdf([{ jpeg: new Uint8Array([0xff]), width: 100, height: 100 }])).toThrow(/empty JPEG/i);
  });

  it("formats PDF download filenames cleanly", () => {
    expect(pdfFilename("Soil moisture plant alarm")).toBe("Soil moisture plant alarm wiring sheets.pdf");
    expect(pdfFilename('A/B:C*D?"<E>|F')).toBe("A B C D E F wiring sheets.pdf");
    expect(pdfFilename("   ")).toBe("IGOR wiring sheets.pdf");
  });
});
