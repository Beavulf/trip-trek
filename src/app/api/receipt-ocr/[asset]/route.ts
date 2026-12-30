import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Только публичные ресурсы распознавания. Здесь нет приёма чека или произвольного пути.
const assets = new Map([
  ["worker.min.js", "tesseract.js/dist/worker.min.js"],
  ["worker.min.js.LICENSE.txt", "tesseract.js/dist/worker.min.js.LICENSE.txt"],
  ["LICENSE.txt", "tesseract.js-core/LICENSE"],
  ...["", "-simd", "-relaxedsimd"].map((variant): [string, string] => {
    const name = `tesseract-core${variant}-lstm.wasm.js`;
    return [name, "tesseract.js-core/" + name];
  }),
  ...["rus", "eng"].map((lang): [string, string] => [
    lang + ".traineddata.gz", `@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
  ]),
]);

export async function GET(_req: Request, { params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params;
  const path = assets.get(asset);
  if (!path) return new Response(null, { status: 404 });
  try {
    const file = await readFile(join(process.cwd(), "node_modules", path));
    return new Response(new Uint8Array(file), { headers: {
      "Content-Type": asset.endsWith(".js") ? "application/javascript" : asset.endsWith(".txt") ? "text/plain" : "application/gzip",
      "Cache-Control": "public, max-age=86400",
      "Cross-Origin-Resource-Policy": "same-origin",
    } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
