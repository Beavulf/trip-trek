import { EntryShell } from "@/app/login/entry-shell";
import { safeCallback } from "@/lib/safe-callback";
import { ResetForm } from "./reset-form";

export default async function ResetPasswordPage({ searchParams }: {
  searchParams: Promise<{ token?: string | string[]; callbackUrl?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = (Array.isArray(params.token) ? params.token[0] : params.token) || "";
  const callback = safeCallback(Array.isArray(params.callbackUrl) ? params.callbackUrl[0] : params.callbackUrl);
  const target = callback === "/" ? "" : `&callbackUrl=${encodeURIComponent(callback)}`;
  return (
    <EntryShell>
      <ResetForm key={token} token={token} loginHref={`/login?mode=login${target}`} />
    </EntryShell>
  );
}
