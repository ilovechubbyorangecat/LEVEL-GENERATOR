import type { ReactNode } from "react";

/** Geometry-Dash-style difficulty faces drawn in SVG. tier: 0 (easy) … 7 (extreme demon) */
export function Face({ tier, color, size = 52 }: { tier: number; color: string; size?: number }) {
  const demon = tier >= 5;
  const angry = tier >= 3;
  const crazy = tier >= 4;
  const horn = tier === 7 ? "#5a0014" : tier === 6 ? "#9b1111" : "#5a2a99";
  const eyeCol = tier === 7 ? "#ff1744" : "#ffffff";

  let mouth: ReactNode;
  if (tier <= 1) mouth = <path d="M21 41 Q32 53 43 41" fill="none" stroke="#000" strokeWidth="3.2" strokeLinecap="round" />;
  else if (tier === 2) mouth = <path d="M23 44 Q32 49 41 44" fill="none" stroke="#000" strokeWidth="3.2" strokeLinecap="round" />;
  else if (tier === 3) mouth = <path d="M23 45 L41 45" fill="none" stroke="#000" strokeWidth="3.2" strokeLinecap="round" />;
  else
    mouth = (
      <g>
        <path d="M18 41 Q32 62 46 41 Z" fill="#1a0008" stroke="#000" strokeWidth="2.6" strokeLinejoin="round" />
        <path d="M22 42 L25 47 L28 42 M29 42 L32 49 L35 42 M36 42 L39 47 L42 42" fill="#fff" stroke="none" />
        {tier >= 7 && (
          <>
            <path d="M22 41 L24.5 50 L27 41 Z" fill="#fff" />
            <path d="M37 41 L39.5 50 L42 41 Z" fill="#fff" />
          </>
        )}
      </g>
    );

  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ filter: demon ? `drop-shadow(0 0 6px ${color}aa)` : undefined }}>
      {demon && (
        <g fill={horn} stroke="#000" strokeWidth="2.4" strokeLinejoin="round">
          <path d="M13 24 L8 3 L29 13 Z" />
          <path d="M51 24 L56 3 L35 13 Z" />
        </g>
      )}
      <circle cx="32" cy="35" r="23" fill={color} stroke="#000" strokeWidth="3.2" />
      <ellipse cx="25" cy="26" rx="9" ry="5" fill="#fff" opacity="0.22" />
      {/* eyes */}
      <g stroke="#000" strokeWidth="2.4">
        <ellipse cx="23.5" cy="31" rx={crazy ? 5.6 : 5} ry={crazy ? 6.4 : 5.6} fill={eyeCol} />
        <ellipse cx="40.5" cy="31" rx={crazy ? 5.6 : 5} ry={crazy ? 5.2 : 5.6} fill={eyeCol} />
      </g>
      <circle cx={crazy ? 25.5 : 24.5} cy="32" r="2.4" fill="#000" />
      <circle cx={crazy ? 38.5 : 39.5} cy="32" r="2.4" fill="#000" />
      {angry && (
        <g stroke="#000" strokeWidth="3.6" strokeLinecap="round">
          <path d={tier >= 6 ? "M16 21 L29 27" : "M17 23 L28 26"} />
          <path d={tier >= 6 ? "M48 21 L35 27" : "M47 23 L36 26"} />
        </g>
      )}
      {mouth}
    </svg>
  );
}
