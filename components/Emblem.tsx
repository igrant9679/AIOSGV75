"use client";

import { useId } from "react";

/**
 * Mission Control's emblem: a gradient ring with a counter-rotating orbit carrying satellites (the fleet)
 * around a pulsing core (the deck). One drawing for every place the logo appears (the Deck header, the
 * Studio sidebar, the Hub), sized by `size` in pixels.
 */
export default function Emblem({ size = 28, glow = false }: { size?: number; glow?: boolean }) {
  const id = `mc-emblem-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }} aria-hidden>
      {glow && (
        <span
          className="absolute inset-0 rounded-full"
          style={{ background: "conic-gradient(from 180deg, var(--ac-cyan), var(--ac-magenta), var(--ac-violet), var(--ac-cyan))", filter: `blur(${Math.round(size / 4.5)}px)`, opacity: 0.5 }}
        />
      )}
      <svg viewBox="0 0 40 40" className="relative" style={{ width: size, height: size }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: "var(--ac-cyan)" }} />
            <stop offset="50%" style={{ stopColor: "var(--ac-violet)" }} />
            <stop offset="100%" style={{ stopColor: "var(--ac-magenta)" }} />
          </linearGradient>
        </defs>
        <g className="logo-orbit">
          <circle cx="20" cy="20" r="17" fill="none" stroke={`url(#${id})`} strokeWidth="1.6" strokeLinecap="round" strokeDasharray="80 27" />
          <circle cx="20" cy="3" r="2" style={{ fill: "var(--ac-cyan)" }} />
        </g>
        <g className="logo-orbit-rev">
          <circle cx="20" cy="20" r="12" fill="none" strokeWidth="1" strokeDasharray="3 5" opacity="0.7" style={{ stroke: "var(--ac-violet)" }} />
          <circle cx="32" cy="20" r="1.6" style={{ fill: "var(--ac-magenta)" }} />
          <circle cx="8" cy="20" r="1.2" style={{ fill: "var(--ac-lime)" }} />
        </g>
        <circle cx="20" cy="20" r="7.5" fill="none" strokeWidth="0.8" opacity="0.5" style={{ stroke: "var(--ac-cyan)" }} />
        <circle cx="20" cy="20" r="4.5" fill={`url(#${id})`} className="logo-core" />
      </svg>
    </span>
  );
}
