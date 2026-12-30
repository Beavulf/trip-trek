import { createHash, hkdfSync, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { NextRequest, NextResponse } from "next/server";
import { getJwtSecret } from "./api-auth";
import { db } from "./db";
import { checkSecondFactor } from "./totp";

type Check = { ok: false } | { ok: true; revision: string | null; recovery: boolean };

export async function verifyLoginTotp(userId: string, code: unknown): Promise<Check> {
  const row = await db.userTotp.findUnique({ where: { userId } });
  if (!row?.enabledAt) return { ok: true, revision: null, recovery: false };
  const match = checkSecondFactor(row, code, getJwtSecret());
  if (!match) return { ok: false };
  const revision = randomUUID();
  const { count } = await db.userTotp.updateMany({
    where: { userId, revision: row.revision, enabledAt: { not: null } },
    data: { revision, lastStep: match.lastStep, recoveryHashes: match.recoveryHashes },
  });
  return count === 1 ? { ok: true, revision, recovery: match.recovery } : { ok: false };
}

// После входа по последнему резервному коду не требуем ещё один. Подтверждение
// живёт пять минут, работает с одной cookie и гасится при смене revision.
const proofName = "tt-totp-proof";
const audience = "/api/auth/totp";
function proofKey(userId: string) {
  return Buffer.from(hkdfSync("sha256", getJwtSecret(), userId, "TripTrek/TOTP/proof/v1", 32));
}
function fingerprint(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
export function grantRecovery(response: NextResponse, userId: string, revision: string) {
  const session = response.cookies.get("next-auth.session-token")?.value;
  if (!session) return;
  const proof = jwt.sign({ revision, session: fingerprint(session) }, proofKey(userId), {
    algorithm: "HS256", audience, expiresIn: 300,
  });
  response.cookies.set(proofName, proof, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: audience, maxAge: 300,
  });
}

export function recoveryGranted(req: NextRequest, userId: string, revision: string) {
  const proof = req.cookies.get(proofName)?.value;
  const session = req.cookies.get("next-auth.session-token")?.value;
  if (!proof || !session) return false;
  try {
    const data = jwt.verify(proof, proofKey(userId), { audience, algorithms: ["HS256"] });
    return typeof data === "object" && data.session === fingerprint(session) && data.revision === revision;
  } catch {
    return false;
  }
}
