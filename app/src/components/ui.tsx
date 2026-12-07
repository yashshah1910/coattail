"use client";

import { motion } from "motion/react";
import { useId } from "react";

import { SNAPSHOT } from "@/lib/snapshot";
import { explorerTxUrl } from "@/lib/tx";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet" | "danger";
  size?: "md" | "lg";
  busy?: boolean;
};

export function Button({ variant = "primary", size = "md", busy, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-md font-medium transition-[background-color,border-color,color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50",
        size === "lg" ? "h-12 px-5 text-base" : "h-10 px-4 text-sm",
        variant === "primary" && "bg-accent-fill text-on-accent hover:bg-accent-fill-hover",
        variant === "secondary" && "border border-line-strong text-ink hover:border-ink-2",
        variant === "quiet" && "text-ink-2 hover:text-ink",
        variant === "danger" && "border border-loss/40 bg-surface text-loss hover:bg-loss-soft",
        className,
      )}
    >
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <span
      aria-hidden
      className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
    />
  );
}

export function Panel({
  title,
  description,
  action,
  children,
  className,
  as: Tag = "section",
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  as?: "section" | "div" | "aside";
}) {
  return (
    <Tag className={cx("rounded-lg border border-line bg-surface", className)}>
      {title ? (
        <header className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-6">
          <div>
            <h2 className="text-base font-semibold text-ink">{title}</h2>
            {description ? <p className="mt-1 text-sm leading-relaxed text-ink-2">{description}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className="px-5 pb-5 pt-4 sm:px-6">{children}</div>
    </Tag>
  );
}

export function Chip({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "accent" }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium tabular",
        tone === "neutral" ? "border-line-strong text-ink-2" : "border-transparent bg-accent-soft text-accent-strong",
      )}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: "Active" | "WindingDown" | "Closed" }) {
  const active = status === "Active";
  if (status === "Closed")
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-sunken px-1.5 py-0.5 text-xs font-medium text-ink-2">
        <span aria-hidden className="size-1.5 rounded-full bg-ink-3" />
        Closed
      </span>
    );
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium",
        active ? "text-gain" : "bg-caution-soft text-caution",
      )}
    >
      <span aria-hidden className={cx("size-1.5 rounded-full", active ? "bg-gain" : "bg-caution animate-pulse")} />
      {active ? "Active" : "Winding down"}
    </span>
  );
}

export function Stat({
  label,
  value,
  hint,
  size = "md",
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  size?: "md" | "lg";
}) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className={cx("tabular mt-0.5 font-semibold text-ink", size === "lg" ? "text-2xl sm:text-3xl" : "text-lg")}>
        {value}
      </dd>
      {hint ? <dd className="mt-0.5 text-xs text-ink-2">{hint}</dd> : null}
    </div>
  );
}

export function Meter({ value, label, tone = "accent" }: { value: number; label: string; tone?: "accent" | "caution" }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className="h-1.5 w-full overflow-hidden rounded-sm bg-line"
    >
      <motion.div
        className={cx("h-full rounded-sm", tone === "accent" ? "bg-ink-2" : "bg-caution")}
        initial={false}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  suffix,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  suffix?: React.ReactNode;
  children: (id: string, describedBy: string | undefined) => React.ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative mt-1.5">
        {children(id, hint || error ? hintId : undefined)}
        {suffix ? (
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-2">
            {suffix}
          </span>
        ) : null}
      </div>
      {error ? (
        <p id={hintId} className="mt-1.5 text-sm text-loss">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1.5 text-sm text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const inputClass =
  "tabular block h-11 w-full rounded-md border border-line-strong bg-sunken px-3 text-base text-ink placeholder:text-ink-3 transition-colors hover:border-ink-3 focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60";

export type TxState =
  | { kind: "idle" }
  | { kind: "pending"; message: string }
  | { kind: "done"; message: string; signature?: string }
  | { kind: "error"; message: string };

export function TxNotice({ state }: { state: TxState }) {
  if (state.kind === "idle") return null;
  return (
    <motion.div
      key={state.kind + state.message}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      role={state.kind === "error" ? "alert" : "status"}
      className={cx(
        "mt-3 rounded-md border px-3 py-2 text-sm leading-relaxed",
        state.kind === "error" && "border-loss/30 bg-loss-soft text-loss",
        state.kind === "done" && "border-gain/30 bg-gain-soft text-gain",
        state.kind === "pending" && "border-line bg-sunken text-ink-2",
      )}
    >
      {state.message}
      {state.kind === "done" && state.signature && !SNAPSHOT ? (
        <>
          {" "}
          <a className="underline underline-offset-2" href={explorerTxUrl(state.signature)} target="_blank" rel="noreferrer">
            View transaction
          </a>
        </>
      ) : null}
    </motion.div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid auto-cols-fr grid-flow-col rounded-md border border-line bg-sunken p-0.5"
      onKeyDown={(e) => {
        // Arrow keys move between options, as in a native radio group.
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const enabled = options.filter((o) => !o.disabled);
        const at = enabled.findIndex((o) => o.value === value);
        const next = enabled[(at + step + enabled.length) % enabled.length];
        if (!next) return;
        onChange(next.value);
        const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>("button[role=radio]");
        buttons[options.indexOf(next)]?.focus();
      }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.label}
            tabIndex={on ? 0 : -1}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              "relative h-9 rounded text-sm font-medium transition-colors disabled:opacity-40",
              on ? "text-ink" : "text-ink-2 hover:text-ink",
            )}
          >
            {on ? (
              <motion.span
                aria-hidden
                layoutId={`seg-${label}`}
                className="absolute inset-0 rounded border border-line-strong bg-raised"
                transition={{ type: "spring", visualDuration: 0.25, bounce: 0 }}
              />
            ) : null}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Address({ value, className }: { value: string; className?: string }) {
  return (
    <span className={cx("chain break-all text-ink", className)} title={value}>
      {value}
    </span>
  );
}
