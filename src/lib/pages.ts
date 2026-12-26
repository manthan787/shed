/**
 * Print engraving: the lead sheet's MusicXML laid out on pages by Verovio
 * (bundled, WebAssembly). The on-screen sheet is drawn for editing at the
 * pane's width; paper gets proper page layout instead.
 *
 * Verovio is about 8 MB, so it loads the first time something is printed.
 */

import type { VerovioToolkit } from "verovio/esm";

let toolkit: Promise<InstanceType<typeof VerovioToolkit>> | null = null;

function load() {
  toolkit ??= Promise.all([import("verovio/wasm"), import("verovio/esm")]).then(async ([wasm, esm]) => {
    const module = await wasm.default();
    return new esm.VerovioToolkit(module);
  });
  return toolkit;
}

/**
 * Pages as SVG, sized for the printable area of A4 or Letter (the print
 * margins are the page's own). Verovio units are tenths of a millimetre.
 */
export async function engravePages(musicXml: string): Promise<string[]> {
  const tk = await load();
  tk.setOptions({
    pageWidth: 1820,
    pageHeight: 2400,
    pageMarginTop: 0,
    pageMarginBottom: 0,
    pageMarginLeft: 0,
    pageMarginRight: 0,
    scale: 48,
    adjustPageHeight: false,
    breaks: "auto",
    header: "auto",
    footer: "none",
    svgViewBox: true,
    justifyVertically: false,
  });
  // The part's name ("Transcription") would label the first staff; the title says it all.
  const xml = musicXml.replace(/<part-name>[^<]*<\/part-name>/, '<part-name print-object="no"></part-name>');
  if (!tk.loadData(xml)) throw new Error("Couldn't lay out the sheet for printing.");
  const n = tk.getPageCount();
  return Array.from({ length: n }, (_, i) => tk.renderToSVG(i + 1, false));
}
