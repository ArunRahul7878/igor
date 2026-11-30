"use client";

import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { SHEET_HEIGHT, SHEET_WIDTH } from "../../sheets/layout";
import type { SheetLayout } from "../../sheets/layout";
import type { SheetPack } from "../../sheets/model";
import { buildJpegPdf, pdfFilename } from "./pdf-writer";
import type { PdfJpegPage } from "./pdf-writer";
import { sheetPageSvgElements } from "./svg-page";

/** 2x raster scale (2246 x 1588 px ≈ 192 DPI on A4 landscape) keeps text crisp while keeping PDFs small on phones. */
const RASTER_SCALE = 2;
const JPEG_QUALITY = 0.92;

function renderSvgElementToString(svgElement: ReactElement): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(svgElement);
    });
    const svgNode = host.querySelector("svg");
    if (svgNode === null) {
      throw new Error("Could not render sheet SVG.");
    }
    if (!svgNode.getAttribute("xmlns")) {
      svgNode.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    }
    return new XMLSerializer().serializeToString(svgNode);
  } finally {
    root.unmount();
  }
}

function loadSvgImage(svgMarkup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "sync";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not rasterize wiring sheet SVG."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  });
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Canvas did not return a valid JPEG data URL.");
  const bin = atob(dataUrl.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function svgMarkupToJpegPage(svgMarkup: string): Promise<PdfJpegPage> {
  const img = await loadSvgImage(svgMarkup);
  const width = SHEET_WIDTH * RASTER_SCALE;
  const height = SHEET_HEIGHT * RASTER_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("Could not open 2D canvas to build the PDF.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  // Release mobile Safari canvas backing store immediately before the next page.
  canvas.width = 0;
  canvas.height = 0;
  return { jpeg: dataUrlToBytes(dataUrl), width, height };
}

/**
 * Builds a multi-page A4 landscape PDF directly in the browser from the standalone SVG sheets
 * and triggers a file download named `<plan title> wiring sheets.pdf`.
 */
export async function downloadSheetsPdf(pack: SheetPack, layout: SheetLayout): Promise<void> {
  const svgElements = sheetPageSvgElements(pack, layout);
  const pages: PdfJpegPage[] = [];
  for (const el of svgElements) {
    const markup = renderSvgElementToString(el);
    pages.push(await svgMarkupToJpegPage(markup));
  }
  const pdfBytes = buildJpegPdf(pages);
  const blob = new Blob([pdfBytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = pdfFilename(pack.title);
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Keep the Blob URL alive long enough for mobile browsers to hand off the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
