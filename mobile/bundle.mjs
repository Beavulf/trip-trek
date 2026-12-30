// Встроенная страница не зависит от загруженных Next-чанков и сети.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("./client/", import.meta.url));
if (!process.argv[2]) throw Error("Укажите выходной путь index.html");
const dest = resolve(process.argv[2]);
const result = await Bun.build({
  entrypoints: [join(dir,"app.ts")], target: "browser", format: "iife",
  minify: true, env: "disable", sourcemap: "none",
});
if (!result.success || result.outputs.length !== 1) throw Error(result.logs.join("\n") || "Ожидался один клиентский файл");
const js = await result.outputs[0].text();
const css = await readFile(join(dir,"app.css"), "utf8");
const doc = (await readFile(join(dir,"index.html"), "utf8"))
  .replace("/*STYLES*/", () => css)
  .replace("/*CLIENT*/", () => js.replace(/<\/script/gi, "<\\/script"));
await mkdir(dirname(dest),{recursive:true});
await writeFile(dest,doc);
console.log("Локальная страница TripTrek", Buffer.byteLength(doc), "байт");
