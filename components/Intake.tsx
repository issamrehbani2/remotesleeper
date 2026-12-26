"use client";

import { useState } from "react";
import { brandFonts } from "../app/fonts";
import {
  applyFollowUp,
  clockLabel,
  describeHistory,
  followUps,
  parseClock,
  type CalendarData,
  type FollowUp,
  type Settings,
  type Source,
} from "../lib/sleepPlanner";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const COMMITMENTS = [
  ["wake", "A set wake-up time"],
  ["family", "Family or childcare"],
  ["exercise", "Exercise or routines"],
  ["other", "Something else"],
] as const;

const CHOICES = {
  consistency: [
    ["consistent", "Fairly consistent"],
    ["varies", "It varies depending on work"],
    ["unpredictable", "Very unpredictable"],
  ],
  preference: [
    ["early", "Early nights and early mornings"],
    ["middle", "Somewhere in between"],
    ["late", "Late nights and late mornings"],
    ["flexible", "I'm flexible or not sure"],
  ],
  lateMeetings: [
    ["avoid", "I'd rather avoid them"],
    ["important", "Only when they're important"],
    ["some", "A few nights a week is fine"],
  ],
  obstacle: [
    ["calls", "Late calls"],
    ["starts", "Early starts"],
    ["changing", "A changing schedule"],
    ["mind", "A busy mind"],
    ["other", "Something else"],
  ],
} as const;

const QUESTIONS = [
  "What time do you usually fall asleep and wake up?",
  "If work wasn't a factor, when would you prefer to sleep?",
  "When nothing wakes you up, how many hours do you sleep?",
  "What do you have to be up for that isn't on your work calendar?",
  "How do you feel about late-night meetings?",
  "What's the latest a normal call should end?",
  "What gets in the way of your sleep most?",
];

// The landing page's look: maroon, gold, rounded buttons and white fields.
const heading = "font-[family-name:var(--font-outfit)] font-extrabold tracking-[-0.02em] text-balance";
const focus = "focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#FFC44D]";
const inputStyle = `min-h-12 rounded-[10px] border-2 border-white bg-white px-3 text-[19px] font-bold text-[#340C14] [color-scheme:light] ${focus}`;
const primary = `min-h-[52px] cursor-pointer rounded-full border-2 border-[#FFC44D] bg-[#FFC44D] px-8 font-bold text-[#1D060B] hover:border-white disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;
const secondary = `min-h-[52px] cursor-pointer rounded-full border-2 border-[#A9707C] px-7 font-bold hover:border-white ${focus}`;

function Option({
  type,
  name,
  checked,
  label,
  onChange,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <label
      className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-[26px] border-2 px-5 py-2 leading-tight font-bold has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-[#FFC44D] ${
        checked ? "border-[#FFC44D] bg-[#FFC44D] text-[#1D060B]" : "border-[#8A5560] bg-[#1D060B] hover:border-white"
      }`}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} className="h-5 w-5 shrink-0 accent-[#340C14] outline-none" />
      {label}
    </label>
  );
}

type IntakeProps = {
  source: Source;
  initial: Settings;
  /** Called after every answer, so a refresh doesn't lose progress. */
  onSave: (settings: Settings) => void;
  onDone: (settings: Settings) => void;
};

type Stage = "questions" | "connect" | "follow" | "summary";

export default function Intake({ source, initial, onSave, onDone }: IntakeProps) {
  const [settings, setSettings] = useState(initial);
  const [stage, setStage] = useState<Stage>("questions");
  const [step, setStep] = useState(0);
  const [returnToSummary, setReturnToSummary] = useState(false);
  const [data, setData] = useState<CalendarData | null>(null);
  const [asked, setAsked] = useState<FollowUp[]>([]);
  const [follow, setFollow] = useState(0);
  const [answer, setAnswer] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function update(changes: Partial<Settings>) {
    const next = { ...settings, ...changes };
    setSettings(next);
    onSave(next);
  }

  function next() {
    if (returnToSummary) {
      setReturnToSummary(false);
      setStage("summary");
    } else if (step < QUESTIONS.length - 1) {
      setStep(step + 1);
    } else {
      setStage("connect");
    }
  }

  async function readCalendar() {
    setLoading(true);
    setError("");
    try {
      const loaded = await source.load({ history: true });
      const questions = followUps({
        history: loaded.history,
        upcoming: loaded.events,
        settings,
        calendarZone: loaded.zone,
        deviceZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        now: loaded.now,
      });
      setData(loaded);
      setAsked(questions);
      setFollow(0);
      setAnswer([]);
      setStage(questions.length ? "follow" : "summary");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't read your calendar. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function answerFollowUp(skip: boolean) {
    const question = asked[follow];
    if (!skip) {
      const updated = applyFollowUp(settings, question, question.kind === "many" ? answer : answer[0]);
      setSettings(updated);
      onSave(updated);
    }
    setAnswer([]);
    if (follow < asked.length - 1) setFollow(follow + 1);
    else setStage("summary");
  }

  function toggleCommitment(type: string) {
    const list = settings.commitments;
    update({
      commitments: list.some((item) => item.type === type)
        ? list.filter((item) => item.type !== type)
        : [...list, { type, time: "08:00", days: [1, 2, 3, 4, 5] }],
    });
  }

  const changeCommitment = (type: string, changes: { time?: string; days?: number[] }) =>
    update({ commitments: settings.commitments.map((item) => (item.type === type ? { ...item, ...changes } : item)) });

  const radios = <K extends keyof typeof CHOICES>(key: K) => (
    <div className="flex flex-col gap-2">
      {CHOICES[key].map(([value, label]) => (
        <Option
          key={value}
          type="radio"
          name={key}
          label={label}
          checked={settings[key] === value}
          onChange={() => update({ [key]: value } as Partial<Settings>)}
        />
      ))}
    </div>
  );

  const time = (label: string, key: "usualStart" | "usualEnd" | "cutoff") => (
    <label className="flex flex-col gap-2 font-bold">
      {label}
      <input
        type="time"
        value={settings[key]}
        onChange={(event) => event.target.value && update({ [key]: event.target.value })}
        className={inputStyle}
      />
    </label>
  );

  const body = [
    <div key="usual" className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-4">
        {time("Asleep at", "usualStart")}
        {time("Awake at", "usualEnd")}
      </div>
      <p className="text-[22px] font-bold">How consistent is that?</p>
      {radios("consistency")}
    </div>,
    <div key="preference">{radios("preference")}</div>,
    <div key="hours" className="flex flex-col gap-3">
      <label className="flex flex-col gap-2 font-bold">
        Hours
        <select
          value={settings.sleepHours ?? ""}
          onChange={(event) => update({ sleepHours: event.target.value ? Number(event.target.value) : null })}
          className={inputStyle}
        >
          <option value="">Not sure</option>
          {Array.from({ length: 13 }, (_, index) => 5 + index / 2).map((hours) => (
            <option key={hours} value={hours}>
              {hours}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[17px] text-[#EBD9DC]">We&apos;ll always plan for at least 7.</p>
    </div>,
    <div key="commitments" className="flex flex-col gap-2">
      {COMMITMENTS.map(([type, label]) => {
        const item = settings.commitments.find((commitment) => commitment.type === type);
        return (
          <div key={type} className="flex flex-col gap-2">
            <Option type="checkbox" name={type} label={label} checked={!!item} onChange={() => toggleCommitment(type)} />
            {item && (
              <div className="ml-4 flex flex-wrap items-center gap-2 pb-2">
                <input
                  type="time"
                  aria-label={`${label}: what time`}
                  value={item.time}
                  onChange={(event) => event.target.value && changeCommitment(type, { time: event.target.value })}
                  className={inputStyle}
                />
                {DAYS.map((day, index) => (
                  <label
                    key={day}
                    className={`flex min-h-11 cursor-pointer items-center rounded-full border-2 px-3 text-base font-bold has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-[#FFC44D] ${
                      item.days.includes(index)
                        ? "border-[#FFC44D] bg-[#FFC44D] text-[#1D060B]"
                        : "border-[#8A5560] bg-[#1D060B] hover:border-white"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={item.days.includes(index)}
                      onChange={() =>
                        changeCommitment(type, {
                          days: item.days.includes(index)
                            ? item.days.filter((value) => value !== index)
                            : [...item.days, index],
                        })
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <Option
        type="checkbox"
        name="nothing"
        label="Nothing fixed"
        checked={settings.commitments.length === 0}
        onChange={() => update({ commitments: [] })}
      />
    </div>,
    <div key="late">{radios("lateMeetings")}</div>,
    <div key="cutoff">{time("Calls end by", "cutoff")}</div>,
    <div key="obstacle">{radios("obstacle")}</div>,
  ];

  const choiceLabel = (key: keyof typeof CHOICES) =>
    CHOICES[key].find(([value]) => value === settings[key])?.[1] ?? "";
  // "Late calls" reads as "late calls" mid-sentence, but "I'm" keeps its capital.
  const midSentence = (key: keyof typeof CHOICES) =>
    choiceLabel(key).replace(/^(?!I\b)./, (letter) => letter.toLowerCase());
  const clock = (value: string) => clockLabel(parseClock(value));
  const summary = [
    `You usually sleep ${clock(settings.usualStart)} to ${clock(settings.usualEnd)}. ${choiceLabel("consistency")}.`,
    `Preference: ${midSentence("preference")}.`,
    settings.sleepHours
      ? `You sleep ${settings.sleepHours} hours when nothing wakes you. We plan ${Math.max(7, settings.sleepHours)}.`
      : "Not sure how long you sleep, so we plan 7 hours.",
    settings.commitments.length
      ? settings.commitments
          .map(
            (item) =>
              `${COMMITMENTS.find(([type]) => type === item.type)?.[1]} at ${clock(item.time)} (${
                item.days.length ? [...item.days].sort().map((day) => DAYS[day]).join(", ") : "no days picked"
              })`,
          )
          .join("; ")
      : "Nothing fixed outside work.",
    `Late meetings: ${midSentence("lateMeetings")}.`,
    `Normal calls end by ${clock(settings.cutoff)}.`,
    `In the way most: ${midSentence("obstacle")}.`,
  ];

  const question = asked[follow];

  return (
    <main
      className={`${brandFonts} min-h-[100svh] bg-[#340C14] px-5 py-8 font-[family-name:var(--font-source-sans)] text-[19px] leading-snug text-white sm:py-12`}
    >
      <div className="mx-auto flex w-full max-w-xl flex-col gap-8">
        <p className={`${heading} flex items-center gap-2.5 text-[26px]`}>
          <i
            aria-hidden="true"
            className="h-[22px] w-[22px] rounded-full bg-[linear-gradient(115deg,#FFC44D_50%,#70404A_50%)]"
          />
          Remote Sleeper
        </p>

        {stage === "questions" && (
          <form
            className="flex flex-col gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              next();
            }}
          >
            <progress
              aria-label={`Question ${step + 1} of ${QUESTIONS.length}`}
              value={step + 1}
              max={QUESTIONS.length}
              className="h-2 w-full appearance-none overflow-hidden rounded-full bg-[#6A3742] [&::-moz-progress-bar]:bg-[#FFC44D] [&::-webkit-progress-bar]:bg-[#6A3742] [&::-webkit-progress-value]:bg-[#FFC44D]"
            />
            <h1 className={`${heading} text-4xl leading-none sm:text-5xl`}>{QUESTIONS[step]}</h1>
            {body[step]}
            <div className="flex gap-3">
              {step > 0 && !returnToSummary && (
                <button type="button" onClick={() => setStep(step - 1)} className={secondary}>
                  Back
                </button>
              )}
              <button type="submit" className={primary}>
                {returnToSummary ? "Save" : "Next"}
              </button>
            </div>
          </form>
        )}

        {stage === "connect" && (
          <section className="flex flex-col items-start gap-4">
            <h1 className={`${heading} text-4xl leading-none sm:text-5xl`}>Now your calendar</h1>
            <p className="text-[#EBD9DC]">
              We&apos;ll look at your last 4 weeks and next 7 days of meetings. It stays in your browser.
            </p>
            <button type="button" onClick={readCalendar} disabled={loading} className={primary}>
              {loading ? "Reading…" : "Read my calendar"}
            </button>
          </section>
        )}

        {stage === "follow" && question && data && (
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              answerFollowUp(false);
            }}
          >
            <p className="text-[17px] text-[#EBD9DC]">{describeHistory(data.history, settings)}</p>
            <h1 className={`${heading} text-4xl leading-none sm:text-5xl`}>{question.text}</h1>
            {question.hint && <p className="text-[17px] text-[#EBD9DC]">{question.hint}</p>}
            <div className="flex flex-col gap-2">
              {question.options.map((option) => (
                <Option
                  key={option.value}
                  type={question.kind === "many" ? "checkbox" : "radio"}
                  name={question.id}
                  label={option.label}
                  checked={answer.includes(option.value)}
                  onChange={() =>
                    setAnswer(
                      question.kind === "one"
                        ? [option.value]
                        : answer.includes(option.value)
                          ? answer.filter((value) => value !== option.value)
                          : [...answer, option.value],
                    )
                  }
                />
              ))}
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => answerFollowUp(true)} className={secondary}>
                Skip
              </button>
              <button type="submit" disabled={answer.length === 0} className={primary}>
                Next
              </button>
            </div>
          </form>
        )}

        {stage === "summary" && (
          <section className="flex flex-col gap-4">
            <h1 className={`${heading} text-4xl leading-none sm:text-5xl`}>Here&apos;s what we understood</h1>
            <ul className="divide-y divide-[#6A3742] border-y border-[#6A3742]">
              {summary.map((line, index) => (
                <li key={line} className="flex items-center justify-between gap-3 py-2">
                  <span>{line}</span>
                  <button
                    type="button"
                    aria-label={`Edit: ${QUESTIONS[index]}`}
                    onClick={() => {
                      setStep(index);
                      setReturnToSummary(true);
                      setStage("questions");
                    }}
                    className={`min-h-11 cursor-pointer font-bold text-[#FFC44D] underline underline-offset-4 ${focus}`}
                  >
                    Edit
                  </button>
                </li>
              ))}
            </ul>
            {settings.otherCalendar && (
              <p className="text-[17px] text-[#FFC44D]">
                We only read your main Google Calendar, so meetings on another one aren&apos;t planned around yet.
              </p>
            )}
            <button type="button" onClick={() => onDone(settings)} className={primary}>
              Show my week
            </button>
          </section>
        )}

        {error && (
          <p role="alert" className="text-[17px] font-bold text-[#FF8A65]">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
