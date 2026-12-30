import { NextResponse } from "next/server";

// Content-Length служит только ранней отсечкой. У chunked-запросов его может не быть.
// До разбора JSON/multipart считаем реальные байты, останавливая чтение при превышении.
export async function boundedBody(req: Request, max: number) {
  const tooLarge = () => NextResponse.json({ error: "Файл слишком большой" }, { status: 413 });
  if (Number(req.headers.get("content-length")) > max) return { error: tooLarge() };
  const reader = req.body?.getReader();
  if (!reader) return { error: NextResponse.json({ error: "Пустой запрос" }, { status: 400 }) };
  let size = 0;
  const chunks: BlobPart[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        void reader.cancel().catch(() => undefined);
        return { error: tooLarge() };
      }
      chunks.push(value as Uint8Array<ArrayBuffer>);
    }
    const headers = { "Content-Type": req.headers.get("content-type") || "application/octet-stream" };
    return { body: new Response(new Blob(chunks), { headers }) };
  } catch {
    return { error: NextResponse.json({ error: "Не удалось прочитать запрос" }, { status: 400 }) };
  } finally {
    reader.releaseLock();
  }
}

export async function limitedForm(req: Request, fileLimit: number) {
  // 64 КБ на поля формы и разделители. Хранилище отдельно проверяет размер самого файла.
  const result = await boundedBody(req, fileLimit + 64 * 1024);
  if (result.error) return { error: result.error };
  try {
    return { formData: await result.body.formData() };
  } catch {
    return { error: NextResponse.json({ error: "Не удалось прочитать файл" }, { status: 400 }) };
  }
}
