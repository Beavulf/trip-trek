import styles from "./entry.module.css";

// Контур знака приложения в координатах иконки 192 × 192.
export function TripMark() {
  return (
    <svg aria-hidden="true" focusable="false" width="44" height="44" viewBox="0 0 192 192">
      <defs>
        <linearGradient id="tt-ink" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#ff9200" />
          <stop offset=".45" stopColor="#f82f90" />
          <stop offset="1" stopColor="#8446fe" />
        </linearGradient>
      </defs>
      <rect width="192" height="192" rx="45" fill="url(#tt-ink)" />
      <path fill="white" d="M40 61a12 12 0 0 1 12-12h70l11 14C121 69 92 70 82 81H52a12 12 0 0 1-12-12Zm112-3v11a12 12 0 0 1-12 12h-26v19c-17-5-36-6-36-13 0-11 45-12 60-22l4 4ZM77 101c16 5 31 6 31 11s-20 11-31 20Zm37 19v27q0 13-13 13H90q-13 0-13-11c0-11 28-17 37-29Z" />
      <path fill="white" fillRule="evenodd" d="M139 31a13 13 0 0 1 13 13c0 8-13 19-13 19s-13-11-13-19a13 13 0 0 1 13-13Zm0 7a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z" />
    </svg>
  );
}

// Собственная векторная открытка. Все цвета переключаются через класс темы
// до гидратации, без клиентской проверки размера экрана или второй картинки.
export function RoutePoster() {
  return (
    <svg className={styles.art} viewBox="0 0 760 610" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="tt-horizon" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--zenith)" />
          <stop offset=".56" stopColor="var(--sky)" />
          <stop offset="1" stopColor="var(--glow)" />
        </linearGradient>
        <linearGradient id="tt-water" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--lake)" />
          <stop offset="1" stopColor="var(--shore)" />
        </linearGradient>
        <path id="tt-fir" d="M0 0-9 24l5-3-11 22 7-3-14 24 11-4-16 27 23-5v21h8V82l21 6-14-26 10 4-13-26 8 4L4 21l5 3Z" />
        <g id="tt-grove">
          <use href="#tt-fir" transform="translate(0 26) scale(.8)" />
          <use href="#tt-fir" transform="translate(25 40) scale(.63)" />
          <use href="#tt-fir" transform="translate(48) scale(1.05)" />
          <use href="#tt-fir" transform="translate(77 53) scale(.5)" />
          <use href="#tt-fir" transform="translate(94 30) scale(.83)" />
          <use href="#tt-fir" transform="translate(120 44) scale(.68)" />
        </g>
        <path id="tt-spark" d="M0 -6 1 -1 5 0 1 1 0 6 -1 1 -5 0 -1 -1Z" />
      </defs>

      <path d="M-1200 0H1960V438H-1200Z" fill="url(#tt-horizon)" />
      <g fill="var(--sun)">
        <circle cx="520" cy="239" r="127" opacity=".055" />
        <circle cx="520" cy="239" r="105" opacity=".095" />
        <circle cx="520" cy="239" r="82" />
      </g>
      <g fill="var(--cloud)">
        <path d="M-50 237h118q7-15 29-11 12-34 52-28 19 2 28 20 24-5 38 11l82 7Zm518 30 134-8q18-20 43-12 32-49 90-18 17 8 22 24l123 14Zm-48 21 86-4 64 4ZM50 254h91l-38 4Z" />
      </g>
      <g fill="var(--sun)" className={styles.stars}>
        <use href="#tt-spark" x="143" y="146" />
        <use href="#tt-spark" x="417" y="68" />
        <use href="#tt-spark" x="660" y="186" />
        <path d="M257 65h3v3h-3zm29 57h2v2h-2zm-247 46h2v2h-2zm490-84h2v2h-2zm66 47h2v2h-2zm141-60h3v3h-3zm-411 98h3v3h-3z" />
      </g>

      {/* Дальние гряды, освещённый склон и снег */}
      <path fill="var(--far)" d="M-1200 280H-60l87 23 37-7 104 47 101-26 115 34 68-13 107-24 47-27 21 5 97-29 94-30h1142v199H-1200Z" />
      <path fill="var(--rock)" d="m-40 407 151-35 88-38 67-52 31-37 31-12 20-21 26 1 48 53 24 14 43 50 89 40 127 48Z" />
      <path fill="var(--ridge)" d="m361 217 19 8 42 41 24 14 43 50 89 40 99 40-153-24-115-47 41 42-82-63 7 28-52 39 27-66-14-20 21-40Z" />
      <path fill="var(--snow)" d="m222 317 43-35 32-37 31-12 20-21 26 1 48 53 24 14 29 34-48-28 8 18-51-45 24 47-48-65-5 29-13 14 4-29-30 26 8-25-49 43 7-17Z" />
      <path fill="var(--far)" d="m265 282 32-37 31-12 20-21 11 2-17 7-7 17-28 15-2 10Zm79-30 15-16-4 34-13 14Z" />
      <path fill="var(--shore)" opacity=".34" d="m337 289-31 26-28 39-66 16 70-35 31-31Zm-34 40-15 28-55 21Z" />

      {/* Озеро */}
      <path d="M-1200 406H1960V608H-1200Z" fill="url(#tt-water)" />
      <path fill="var(--mid)" d="M-1200 312H-42L80 345l73 8 104 30 56 2 93 27H-1200Zm3160-27H776l-66 23-49 32-49 13-45 20-50 9-113 30h1556Z" />
      <path fill="var(--shore)" d="M-1200 311H-45l157 62 96 10 79 24 43 6-66 5 130 23H-1200Zm3160 6H764l-61 44-82 24-33 19-57 8 67 5-105 15h1467Z" />
      <g fill="var(--glint)">
        <path d="M459 415h70l-17 2h-70Zm-65 6h165l-18 2h-86Zm69 6h35l-1 2h-54Zm-26 7h111l-40 2h-92Zm18 7h29l-2 3h-42Zm-28 9h118l-59 3h-45Zm54 9h30l20 3h-68Zm-70 11h58l-9 3h-71Zm43 10h52l-19 4h-63Z" />
        <path opacity=".6" d="M213 463h80l-35 3Zm92-14h57l-7 2h-40Zm26 53h71l-4 2h-59Zm49-13h24l10 2h-66Zm110 12h81l-28 3Zm-267 23h89l-16 3h-61Zm60-41h46l12 2h-72Zm113 44h80l-26 3Z" />
      </g>
      <g transform="translate(392 476)">
        <path d="M-35-1H16l-8 7h-35Z" fill="var(--land)" />
        <path d="M-29-6-3-57v51Zm30-35L15-6H1Z" fill="var(--sail)" />
        <path d="M-32 10H8l-9 2h-27Zm18 6H1l-9 2h-9Z" fill="var(--land)" opacity=".55" />
      </g>

      {/* Ближний берег */}
      <g fill="var(--wood)">
        <path d="M-1200 392H-4l98 41 116 25 91 45H-1200Zm3160-31H779l-98 44-16 22-50 23-114 51h1459Z" />
        <use href="#tt-grove" transform="translate(116 403) scale(.54)" />
        <use href="#tt-grove" transform="translate(187 445) scale(.37)" />
        <use href="#tt-grove" transform="translate(557 450) scale(.39)" />
        <use href="#tt-grove" transform="translate(617 381) scale(.78)" />
      </g>
      <g fill="var(--land)">
        <path d="M-1200 398H-10l113 61 55 15 82 44 100 30 69-9 77-28 106-19 93-56 103-45h1172v225H-1200Z" />
        <use href="#tt-grove" transform="translate(-65 317) scale(1.6)" />
        <use href="#tt-grove" transform="translate(106 412) scale(1.14)" />
        <use href="#tt-grove" transform="translate(197 471) scale(.76)" />
        <use href="#tt-grove" transform="translate(514 450) scale(.74)" />
        <use href="#tt-grove" transform="translate(600 381) scale(1.22)" />
        <use href="#tt-grove" transform="translate(652 288) scale(1.95)" />
      </g>

      {/* След самолёта рисуется один раз, не задерживая появление формы. */}
      <g className={styles.course}>
        <path fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5" strokeDasharray="5 9"
          d="M-85 259Q57 116 219 156c71 18 105 13 128-7 38-34-4-66-25-37-28 39 22 65 100 35Q514 108 592 99" />
        <g className={styles.plane}>
          <path fill="currentColor" transform="translate(620 94) rotate(-12)" d="M22-1c0-2-3-3-7-3H5L-9-20h-5l7 16h-9l-5-6h-3l3 10-3 10h3l5-6h9l-7 16h5L5 4h10q7 0 7-5Z" />
        </g>
      </g>
    </svg>
  );
}
