"use client";

import type { CalendarPageStatus } from "../lib/useGoogleCalendar";

type LoginScreenProps = {
  canSignIn: boolean;
  busy: boolean;
  message: string;
  status: CalendarPageStatus;
  onSignIn: () => void;
};

const timelineMarks = [
  { label: "8 PM", position: "0%", transform: "translateX(0)" },
  { label: "11 PM", position: "21.4286%", transform: "translateX(-50%)" },
  { label: "3 AM", position: "50%", transform: "translateX(-50%)" },
  { label: "7 AM", position: "78.5714%", transform: "translateX(-50%)" },
  { label: "10 AM", position: "100%", transform: "translateX(-100%)" },
];

function StatusNotice({
  status,
  message,
}: Pick<LoginScreenProps, "status" | "message">) {
  if (!message && status !== "loading-script") {
    return null;
  }

  return (
    <p
      role={status === "error" ? "alert" : "status"}
      aria-live="polite"
      className={`mt-4 text-sm leading-6 ${
        status === "error"
          ? "text-[#e6a49b]"
          : status === "popup-closed"
            ? "text-[#d2b88e]"
            : "text-[#a2b0a8]"
      }`}
    >
      {message ||
        (status === "loading-script" ? "Preparing Google sign-in…" : "")}
    </p>
  );
}

export default function LoginScreen({
  canSignIn,
  busy,
  message,
  status,
  onSignIn,
}: LoginScreenProps) {
  return (
    <main className="min-h-[100svh] bg-[#080f1d] text-[#eef2fa]">
      <div className="mx-auto flex min-h-[100svh] w-full max-w-5xl flex-col items-center px-6 py-6 sm:px-10 sm:py-6">
        <header>
          <p className="text-xs font-medium tracking-[0.28em] text-[#a9b5ca] uppercase sm:text-sm">
            Remote Sleeper
          </p>
        </header>

        <section className="flex w-full flex-1 flex-col items-center justify-center py-5 text-center sm:py-6">
          <h1 className="max-w-3xl text-balance text-4xl font-semibold leading-[1.08] tracking-[-0.04em] sm:text-6xl">
            Take calls anywhere.
            <br className="hidden sm:block" />
            <span className="sm:ml-[0.22em]">Still sleep tonight.</span>
          </h1>

          <div
            role="img"
            aria-label="Night timeline from 8 PM to 10 AM. Sleep from 11 PM to 7 AM shifts to 12:30 AM to 8:30 AM after a client call from 11 PM to 11:30 PM."
            className="mt-8 w-full max-w-2xl"
          >
            <div className="relative h-5 text-[10px] font-medium tracking-wide text-[#8492a9] sm:text-xs">
              {timelineMarks.map((mark) => (
                <span
                  key={mark.label}
                  className="absolute top-0 whitespace-nowrap"
                  style={{
                    left: mark.position,
                    transform: mark.transform,
                  }}
                >
                  {mark.label}
                </span>
              ))}
            </div>

            <div className="relative mt-2 h-20 border-y border-white/10">
              {timelineMarks.map((mark) => (
                <span
                  key={`${mark.label}-line`}
                  aria-hidden="true"
                  className="absolute inset-y-0 w-px bg-white/[0.07]"
                  style={{ left: mark.position }}
                />
              ))}
              <div className="sleep-timeline-block absolute top-3 flex h-8 items-center rounded-full bg-[#d49a53] px-4 text-xs font-semibold text-[#24190e] sm:text-sm">
                Sleep
              </div>
              <div className="client-call-block absolute bottom-3 h-6 rounded-[5px] bg-[#72a9ed]" />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-[#b3bdd0] sm:text-sm">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-[#d49a53]"
                />
                Sleep · 11 PM–7 AM, shifting to 12:30–8:30 AM
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-sm bg-[#72a9ed]"
                />
                Client call · 11–11:30 PM
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignIn}
            disabled={!canSignIn || busy}
            className="mt-7 flex h-14 w-full max-w-sm items-center justify-center gap-3 rounded-full bg-white px-6 text-base font-semibold text-[#202124] shadow-[0_10px_30px_rgba(0,0,0,0.2)] transition hover:bg-[#f1f3f4] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-55"
          >
            <svg
              aria-hidden="true"
              className="h-5 w-5 shrink-0"
              viewBox="0 0 48 48"
              fill="none"
            >
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.27 5.48-4.78 7.18l7.73 6C44.4 37.93 46.98 31.7 46.98 24.55z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.75-4.59l-7.98-6.19A23.91 23.91 0 0 0 0 24c0 3.88.93 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.14 1.44-4.89 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.97 6.19C6.51 42.62 14.62 48 24 48z"
              />
            </svg>
            Continue with Google
          </button>

          <p className="mt-3 max-w-sm text-xs leading-5 text-[#8997ac] sm:text-sm">
            We read your calendar and only add suggestions when you ask.
          </p>
          <StatusNotice status={status} message={message} />
        </section>

        <footer className="pt-2 text-sm font-medium tracking-[0.08em] text-[#a9b5ca]">
          Book. Rest.
        </footer>
      </div>
    </main>
  );
}
