import { headers } from "next/headers";
import { getAndroidPackage } from "@/lib/android-package";
import { androidClient } from "@/lib/android-release";
import { AndroidLink } from "./android-link";

// Ссылка и номер версии доступны сразу в HTML даже при медленном запуске JS.
export async function AndroidDownload({ placement }: { placement: "login" | "landing" | "profile" }) {
  const [apk, h] = await Promise.all([getAndroidPackage(), headers()]);
  return <AndroidLink initial={apk?.release ?? null} client={androidClient(h.get("user-agent") ?? "")} placement={placement} />;
}
