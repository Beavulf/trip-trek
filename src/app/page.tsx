import { YandexMetrika } from "@/components/analytics/yandex-metrika";
import { UpdateIndex } from "@/components/trip/updates/update-index";
import { MainApp } from "./app-client";
import { launchScript } from "./launch-script";

// Сам SPA — клиентский, а счётчику Метрики нужно читать env в рантайме (как на
// /login): без force-dynamic страница отрисовалась бы при сборке и «запомнила»
// отсутствие переменной. Счётчик монтируем ради целей онбординга — tour_start и
// шаги тура (tour-host) срабатывают уже внутри приложения, после входа.
export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: launchScript }} />
      <YandexMetrika />
      <UpdateIndex scope="trip"><MainApp /></UpdateIndex>
    </>
  );
}
