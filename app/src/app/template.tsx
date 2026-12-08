"use client";

import { motion } from "motion/react";

import { EASE_OUT } from "@/lib/motion";

/**
 * Each page arrives with a short fade, so a route change reads as one step. Opacity only: a
 * transform here would turn the vault page's fixed mobile deposit bar into a scrolling one.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25, ease: EASE_OUT }}>
      {children}
    </motion.div>
  );
}
