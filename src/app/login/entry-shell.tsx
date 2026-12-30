import type { ReactNode } from "react";
import { RoutePoster, TripMark } from "./route-poster";
import styles from "./entry.module.css";

// Смена режима меняет высоту формы. Верхний отступ зависит от окна, а не от высоты содержимого,
// поэтому заголовок и переключатель остаются на месте при регистрации и ошибках.
export function EntryShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-svh bg-card text-card-foreground md:grid md:grid-cols-[minmax(0,1fr)_minmax(27rem,48%)]">
      <div className={styles.poster}>
        <div className={styles.scene}>
          <RoutePoster />
        </div>
        <div className={styles.brand}>
          <TripMark />
          TripTrek
        </div>
        <div className={styles.copy}>
          <p className={styles.caption}>Один маршрут на всех</p>
          <p className={styles.description}>
            Планируйте дни, делите расходы и собирайте фотографии вместе с друзьями.
          </p>
        </div>
      </div>
      <section className={`${styles.form} mx-auto w-full min-w-0 max-w-[28rem] px-5 pt-5 pb-[calc(1.5rem+var(--safe-bottom))] sm:px-8 md:pt-[clamp(2rem,calc(50svh-16rem),22rem)]`}>
        {children}
      </section>
    </main>
  );
}
