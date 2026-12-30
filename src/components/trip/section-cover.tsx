import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const palette = {
  stay: ["#273942", "#7d6757", "#ffd9a0"],
  food: ["#4c2827", "#a14c35", "#ffd89e"],
  phrases: ["#173947", "#3a7474", "#abe6d2"],
  journal: ["#392c42", "#775064", "#f7c5a5"],
  story: ["#30284c", "#745178", "#f7caab"],
  timeline: ["#342934", "#895044", "#ffc9a1"],
} as const;
type Scene = keyof typeof palette;

/** Обложки в духе пейзажа на Обзоре. Рисунок зарезервирован справа и не перекрывает текст. */
export function SectionCover({ scene, label, title, caption, children }: {
  scene: Scene;
  label: string;
  title: string;
  caption?: string;
  children?: ReactNode;
}) {
  const [ink, sky, light] = palette[scene];
  return (
    <section data-cover={scene} className="relative isolate overflow-hidden rounded-[1.375rem] p-4 text-white sm:rounded-3xl sm:px-6 sm:py-5"
      style={{ background: `linear-gradient(112deg,${ink} 32%,${sky})` }}>
      <svg viewBox="0 0 174 132" className="pointer-events-none absolute -right-1 top-1 -z-10 w-[29%] max-w-40 sm:w-40" aria-hidden="true" focusable="false">
        <circle cx="107" cy="64" r="52" fill={light} opacity=".14" />
        <circle cx="128" cy="37" r="21" fill={light} opacity=".72" />
        <path fill={ink} opacity=".34" d="M12 101 68 64l28 15 37-21 49 17v44H0Z" />
        <path fill={ink} opacity=".5" d="M13 109 88 86l32 8 61-16v44H0Z" />
        <path fill={ink} opacity=".45" d="M0 119q90-26 180-15v28H0Z" />
        {scene === "stay" && (
          <g>
            <path fill="#cd7856" d="M48 62h59v52H48z" />
            <path fill={ink} d="M107 62h27v52h-27zM40 64l38-29 37 29z" />
            <path fill="#e69b68" d="M78 35h34l29 29h-26z" />
            <path d="M70 114V95a8 8 0 0116 0v19" fill={ink} />
            <path fill={light} d="M56 70h10v13H56zm17 0h10v13H73zm17 0h10v13H90zM56 94h8v11h-8zm36 0h8v11h-8zm23-24h8v13h-8zm0 24h8v11h-8z" />
            <path d="M29 110v-9m114 9V85" stroke={ink} strokeWidth="4" />
            <path fill="#254749" d="M15 101l14-43 14 43zm113-7 15-52 15 52z" />
          </g>
        )}
        {scene === "food" && (
          <g>
            <path d="M41 78q10 40 49 40t50-40" fill="#ec8b51"/>
            <ellipse cx="90" cy="76" rx="50" ry="12" fill="#ffdfa1" />
            <ellipse cx="90" cy="76" rx="43" ry="8" fill="#8f422e" />
            <ellipse cx="71" cy="72" rx="14" ry="8" fill="#fff3cd"/>
            <ellipse cx="71" cy="72" rx="7" ry="5" fill="#f3a133" />
            <path d="m88 74 9-9 5 9 10-13 9 14z" fill="#7fa58b" />
            <path d="m96 75 55-42m-48 43 53-32" stroke="#432528" strokeWidth="4" strokeLinecap="round" />
            <path d="M51 92q40 16 79 0" fill="none" stroke="#ffe6bf" strokeWidth="5" />
            <path d="M65 57c-10-12 8-11 0-23m16 20c-11-14 9-14-1-29" fill="none" stroke={light} strokeWidth="3" strokeLinecap="round" />
          </g>
        )}
        {scene === "phrases" && (
          <g>
            <path d="M47 29h51a15 15 0 0115 15v20a15 15 0 01-15 15H66L47 94V79a15 15 0 01-15-15V44a15 15 0 0115-15" fill="#e6ffec" />
            <path d="M52 47h38M52 60h23" stroke={ink} strokeWidth="5" strokeLinecap="round" />
            <path d="M98 61h39q13 0 13 13v13q0 13-13 13v14l-17-14H98q-13 0-13-13V74q0-13 13-13" fill="#efa26e" />
            {[104, 117, 130].map(x => <circle key={x} cx={x} cy="81" r="3" fill={ink} />)}
          </g>
        )}
        {scene === "journal" && (
          <g transform="rotate(-10 94 71)">
            <path d="M38 40h106v66H38z" fill="#aa5e49" />
            <path d="M42 35q23-9 48 5 25-14 49-5v62q-24-6-49 5-24-11-48-5z" fill="#ffedcd" />
            <path d="M90 41v61" stroke="#cd9b72" strokeWidth="3" />
            <path d="M50 49h26m-26 9h30m-30 9h22m-22 9h25m26-24h28m-28 9h22m-22 9h26" stroke="#c18b67" strokeWidth="3" strokeLinecap="round"/>
            <path d="m95 41 8-4v37l-4-4-4 4z" fill="#ba594b" />
            <path d="m110 89 47-49" stroke={ink} strokeWidth="7" strokeLinecap="round"/>
            <path d="m109 86-5 10 10-5" fill="#f1ae60" />
          </g>
        )}
        {scene === "story" && (
          <g transform="rotate(-12 90 76)">
            <rect x="48" y="46" width="91" height="58" rx="4" fill="#ffefdb" />
            <path d="M50 101V84L76 59l29 29 13-12 20 24Z" fill="#ca806c" />
            <path d="M49 101l19-20 12 9 23-19 35 30Z" fill="#765776" />
            <circle cx="115" cy="61" r="8" fill="#f3b266" />
            <path d="m23 72 30-7M28 82l15-3M35 91l8-2" stroke={light} strokeWidth="3" strokeLinecap="round" />
          </g>
        )}
        {scene === "timeline" && (
          <g>
            <path d="M39 100C159 116 38 60 124 69" fill="none" stroke="#fff1d2" strokeDasharray="5 6" strokeWidth="3" />
            <circle cx="38" cy="100" r="6" fill={light} />
            <path d="M124 68q-19-20-19-32a19 19 0 1138 0q0 12-19 32" fill="#ea8357" />
            <circle cx="124" cy="36" r="7" fill="#fff0d6" />
          </g>
        )}
      </svg>
      <div className="min-h-16 sm:min-h-20 [overflow-wrap:anywhere]">
        <p className="pr-[27%] text-xs font-medium text-white/90 sm:pr-40">{label}</p>
        <h1 className="mt-1 pr-[27%] text-[clamp(1.25rem,5.6vw,1.5rem)] font-bold leading-tight tracking-tight text-balance sm:pr-40 sm:text-3xl">{title}</h1>
        {caption && <p className="mt-1.5 max-w-prose pr-[23%] text-[13px] leading-5 text-pretty text-white/95 sm:pr-36 sm:text-sm">{caption}</p>}
      </div>
      {children && <div className={cn(
        "mt-3 flex flex-wrap items-center gap-2 empty:hidden",
        (scene === "food" || scene === "phrases") && "max-sm:gap-1.5 max-sm:[&>button]:min-w-0 max-sm:[&>button]:flex-1 max-sm:[&>button]:flex-col max-sm:[&>button]:gap-1 max-sm:[&>button]:px-0.5 max-sm:[&>button]:text-xs",
      )}>{children}</div>}
    </section>
  );
}

export const coverAction = cn("inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-transparent bg-white px-3.5 py-2 text-sm font-semibold text-stone-900 hover:bg-orange-50 active:bg-orange-100");
export const coverSecondary = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/30 bg-black/25 px-3.5 py-2 text-sm font-semibold text-white hover:bg-black/35";
