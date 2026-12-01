"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

interface AnalysisOptionsProps {
  /** Automation commits found, for the label. */
  botCount: number;
  /** Template files found, for the label. */
  templateCount: number;
  /** Total files examined, for context. */
  fileCount: number;
}

/**
 * Analysis options.
 *
 * Three options. The first two change what is counted, not how it is scored:
 *
 *   Include automation — off by default. Dependabot and CI commits are not
 *   authorship, and including them adds lines nobody wrote.
 *
 *   Exclude templates — off by default. A Unity project is mostly engine
 *   scaffolding and a Next.js project is mostly create-next-app output.
 *   Excluding it gives a truer picture of the code someone actually wrote,
 *   but the detector can be wrong, so it is opt-in and reports what it
 *   removed.
 *
 * State lives in the URL, so a reading can be linked and shared exactly as
 * it was seen.
 */
export function AnalysisOptions({
  botCount,
  templateCount,
  fileCount,
}: AnalysisOptionsProps) {
  const router = useRouter();
  const params = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const includeBots = params.get("bots") === "1";
  const excludeTemplates = params.get("templates") === "1";
  const wantFiles = params.get("files") === "1";
  const wantTimeline = params.get("timeline") === "1";

  function set(key: string, on: boolean) {
    const next = new URLSearchParams(params.toString());
    if (on) next.set(key, "1");
    else next.delete(key);
    startTransition(() => {
      router.replace(`?${next.toString()}`, { scroll: false });
    });
  }

  return (
    <div className="w-full">
      <div className="rail-label mb-2">Analysis options</div>

      <div className="space-y-2.5">
        <Toggle
          id="opt-bots"
          label="Include automation"
          hint={
            botCount > 0
              ? `${botCount} Dependabot, CI and release-bot commit${botCount === 1 ? "" : "s"} found. Off by default: they are not authorship.`
              : "No automation commits found in this window."
          }
          checked={includeBots}
          disabled={botCount === 0 || isPending}
          onChange={(v) => set("bots", v)}
        />

        <Toggle
          id="opt-templates"
          label="Exclude template and boilerplate"
          hint={
            templateCount > 0
              ? `${templateCount} of ${fileCount.toLocaleString("en-US")} files look like scaffold, build output or lockfiles. Off by default: the detector can be wrong.`
              : "No template files detected in the tree."
          }
          checked={excludeTemplates}
          disabled={templateCount === 0 || isPending}
          onChange={(v) => set("templates", v)}
        />

        <Toggle
          id="opt-files"
          label="Per-file attribution"
          hint="Names which files are machine-written, not just the repository total. Costs about eight seconds: it reads the file list of every commit."
          checked={wantFiles}
          disabled={isPending}
          onChange={(v) => set("files", v)}
        />

        <Toggle
          id="opt-timeline"
          label="Timeline"
          hint="Authorship across the whole history, not one window. Samples six periods across the repository's life and scores each. Costs about six requests."
          checked={wantTimeline}
          disabled={isPending}
          onChange={(v) => set("timeline", v)}
        />
      </div>

      {isPending && (
        <p className="mt-2 font-mono text-[10px] text-ink-3">recomputing…</p>
      )}
    </div>
  );
}

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div style={{ opacity: disabled ? 0.45 : 1 }}>
      <div className="flex items-start gap-2">
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-describedby={`${id}-hint`}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className="shrink-0 mt-0.5 transition-colors duration-100 disabled:cursor-not-allowed"
          style={{
            width: 26,
            height: 14,
            borderRadius: 7,
            border: "1px solid var(--rule-strong)",
            background: checked ? "var(--human)" : "var(--panel)",
            position: "relative",
            transitionTimingFunction: "var(--ease-out-strong)",
          }}
        >
          <span
            aria-hidden
            style={{
              position: "absolute",
              top: 1,
              left: checked ? 13 : 1,
              width: 10,
              height: 10,
              borderRadius: 5,
              background: checked ? "var(--paper)" : "var(--ink-3)",
              transition: "left 140ms var(--ease-out-strong)",
            }}
          />
        </button>
        <label
          htmlFor={id}
          className="text-[12px] leading-snug text-ink cursor-pointer select-none"
          style={{ cursor: disabled ? "not-allowed" : "pointer" }}
        >
          {label}
        </label>
      </div>
      <p
        id={`${id}-hint`}
        className="mt-1 ml-[34px] text-[10.5px] leading-relaxed text-ink-3"
      >
        {hint}
      </p>
    </div>
  );
}
