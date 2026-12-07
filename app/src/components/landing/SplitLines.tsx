"use client";

import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";

const SPREAD = [-96, -64, -32, 0, 32, 64, 96];

/**
 * One order line splitting into many, drawn when it scrolls into view. Small pulses then travel
 * from the order out to each holder: the same fill reaching everyone at once.
 */
export function SplitLines({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  // Pulses start only once the lines have been drawn.
  const [drawn, setDrawn] = useState(false);
  const branch = (dy: number) => `M220 120c120 0 150 ${dy} 380 ${dy}`;
  return (
    <svg aria-hidden viewBox="0 0 600 240" preserveAspectRatio="none" className={className}>
      <motion.path
        d="M0 120h220"
        stroke="var(--accent)"
        strokeWidth="3"
        fill="none"
        initial={{ pathLength: reduce ? 1 : 0 }}
        whileInView={{ pathLength: 1 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        onAnimationComplete={() => setDrawn(true)}
      />
      {SPREAD.map((dy) => (
        <motion.path
          key={dy}
          d={branch(dy)}
          stroke="var(--accent)"
          strokeWidth={dy === 0 ? 3 : 1.5}
          strokeOpacity={dy === 0 ? 1 : 0.7}
          fill="none"
          initial={{ pathLength: reduce ? 1 : 0 }}
          whileInView={{ pathLength: 1 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.7, delay: 0.5 + Math.abs(dy) / 400, ease: [0.22, 1, 0.36, 1] }}
        />
      ))}
      {reduce || !drawn
        ? null
        : SPREAD.map((dy, i) => (
            <circle key={dy} r={dy === 0 ? 3.5 : 2.5} fill="var(--accent-strong)">
              <animateMotion dur="3.2s" begin={`${0.9 + i * 0.04}s`} repeatCount="indefinite" path={`M0 120h220${branch(dy).slice(8)}`} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.2 1" />
            </circle>
          ))}
    </svg>
  );
}
