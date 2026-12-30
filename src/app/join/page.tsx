import { EntryShell } from "@/app/login/entry-shell";
import { JoinForm } from "./join-form";

export default async function JoinPage({ searchParams }: {
  searchParams: Promise<{ code?: string | string[]; join?: string | string[] }>;
}) {
  const params = await searchParams;
  const code = (Array.isArray(params.code) ? params.code[0] : params.code)?.trim() ?? "";
  const autoJoin = params.join === "1";
  return (
    <EntryShell>
      <JoinForm key={JSON.stringify([code, autoJoin])} initialCode={code} autoJoin={autoJoin} />
    </EntryShell>
  );
}
