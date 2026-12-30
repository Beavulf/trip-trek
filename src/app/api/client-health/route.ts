import { NextRequest, NextResponse } from "next/server";
import { androidClient } from "@/lib/android-release";
import { requireUser } from "@/lib/api-auth";
import { recordHealth } from "@/lib/client-health";
import { userRateLimit } from "@/lib/rate-limit";

// Один короткий JSON на событие. Ограничиваем и поток без Content-Length.
const MAX_BYTES = 512;
async function readEvent(req: NextRequest): Promise<unknown> {
  if (!req.body || Number(req.headers.get("content-length")) > MAX_BYTES) return null;
  const reader = req.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, length);
      length += value.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  const limited = userRateLimit(req, user.id, "client-health", 60, 60_000);
  if (limited) return limited;
  const event = await readEvent(req);
  if (!recordHealth(event, androidClient(req.headers.get("user-agent") ?? ""))) {
    return NextResponse.json({ error: "Некорректное событие." }, { status: 400 });
  }
  return new NextResponse(null, { status: 204 });
}
