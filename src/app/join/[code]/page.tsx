import { redirect } from "next/navigation";

// Прямая ссылка /join/<КОД> — только редирект на единую страницу /join?code=…
// Превью, вход и присоединение живут в одном месте: у старой копии здесь
// неавторизованным показывалось «Неверный код» вместо поездки.
export default async function JoinByCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  redirect(`/join?code=${encodeURIComponent(code)}`);
}
