"use client";

import type { ReactNode } from "react";

export const fieldClass =
  "rounded-xl border border-white/10 bg-transparent px-3 py-2.5 text-base text-[#eef2fa] [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-[#72a9ed]";

export const quietButtonClass =
  "text-sm font-medium text-[#a9b5ca] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white";

export function Screen({
  eyebrow,
  title,
  onBack,
  children,
}: {
  eyebrow: string;
  title: string;
  onBack?: () => void;
  children: ReactNode;
}) {
  return (
    <main className="min-h-[100svh] bg-[#080f1d] px-6 py-6 text-[#eef2fa]">
      <div className="mx-auto flex w-full max-w-md flex-col">
        <div className="flex h-6 items-center justify-between gap-4">
          {onBack ? (
            <button type="button" onClick={onBack} className={quietButtonClass}>
              Back
            </button>
          ) : (
            <span />
          )}
          <p className="text-xs font-medium tracking-[0.2em] text-[#8492a9] uppercase">
            {eyebrow}
          </p>
        </div>
        <h1
          key={title}
          className="mt-10 mb-8 text-balance text-2xl font-semibold leading-snug tracking-tight sm:text-3xl"
        >
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}

export function PrimaryButton({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="mt-8 flex h-11 items-center justify-center self-end rounded-full bg-[#eef2fa] px-7 text-sm font-medium text-[#10182a] transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-30"
    >
      {children}
    </button>
  );
}

export function Choices({
  options,
  selected,
  onToggle,
}: {
  options: { value: string; label: string }[] | string[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {options.map((option) => {
        const { value, label } =
          typeof option === "string"
            ? { value: option, label: option }
            : option;
        const active = selected.includes(value);
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => onToggle(value)}
            className={`rounded-xl border px-4 py-2.5 text-left text-[15px] break-words transition focus-visible:outline-2 focus-visible:outline-[#72a9ed] ${
              active
                ? "border-[#d49a53]/70 bg-[#d49a53]/10"
                : "border-white/10 text-[#c5cde0] hover:border-white/25"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
