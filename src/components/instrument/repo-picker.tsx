"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseRepoRef } from "@/lib/github/repo-ref";

/**
 * Repository selection.
 *
 * The landing page loads no repository. The visitor names one, either by
 * typing `owner/repo` or by picking from the list their token can see. Both
 * paths end at the same route.
 *
 * Validation happens here as well as on the server: a malformed reference
 * should fail at the field, not after a round trip.
 */
export function RepoPicker() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseRepoRef(value);
    if (!parsed) {
      setError("Use the form owner/repository, or paste a GitHub URL.");
      return;
    }
    setError(null);
    startTransition(() => {
      router.push(`/repo/${parsed.owner}/${parsed.repo}`);
    });
  }

  return (
    <form onSubmit={submit} className="w-full">
      <label htmlFor="repo-picker" className="rail-label block mb-1.5">
        Repository
      </label>
      <div className="flex items-stretch">
        <input
          id="repo-picker"
          type="text"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          placeholder="owner/repository"
          spellCheck={false}
          autoComplete="off"
          autoFocus
          className="font-mono text-[13px] px-3 py-2.5 bg-transparent rule-t rule-b rule-l text-ink placeholder:text-ink-3 w-full focus-visible:outline-2 focus-visible:-outline-offset-1"
          style={{ outlineColor: "var(--human)" }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "repo-picker-error" : "repo-picker-hint"}
        />
        <button
          type="submit"
          disabled={isPending || value.trim().length === 0}
          className="font-mono text-[12px] px-5 py-2.5 rule-t rule-b rule-r text-ink transition-colors duration-100 disabled:opacity-40 shrink-0"
          style={{
            background: "var(--panel)",
            transitionTimingFunction: "var(--ease-out-strong)",
          }}
        >
          {isPending ? "reading" : "read"}
        </button>
      </div>

      {error ? (
        <p
          id="repo-picker-error"
          className="mt-1.5 font-mono text-[10px]"
          style={{ color: "var(--ai-text)" }}
        >
          {error}
        </p>
      ) : (
        <p id="repo-picker-hint" className="mt-1.5 text-[11px] text-ink-3">
          Any public repository. Connect a token to read private ones and your
          organisations.
        </p>
      )}
    </form>
  );
}
