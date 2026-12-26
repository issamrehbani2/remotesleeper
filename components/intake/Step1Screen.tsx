"use client";

import {
  CONSISTENCY,
  COMMITMENTS,
  DAYS,
  DISRUPTORS,
  LATE_MEETINGS,
  PREFERENCE,
  togglePreference,
  type Step1Answers,
} from "../../lib/intake";
import { sleepNotes } from "../../lib/sleepNotes";
import TimeField from "./TimeField";
import { Choices, PrimaryButton, Screen } from "./ui";

export const STEP1_QUESTIONS = [
  "What time do you usually fall asleep and wake up?",
  "If work wasn't a factor, when would you prefer to sleep?",
  "When nothing wakes you up, how many hours do you sleep?",
  "What do you have to be up for that isn't on your work calendar?",
  "How do you feel about late-night meetings?",
  "What's the latest a normal call should end?",
  "What gets in the way of your sleep most?",
];

function isComplete(index: number, answers: Step1Answers) {
  switch (index) {
    case 0:
      return Boolean(answers.asleep && answers.awake && answers.consistency);
    case 1:
      return answers.preference.length > 0;
    case 3:
      return (
        answers.commitment === "Nothing fixed" ||
        Boolean(
          answers.commitment &&
            answers.commitmentTime &&
            answers.commitmentDays.length,
        )
      );
    case 4:
      return Boolean(answers.lateMeetings);
    case 5:
      return Boolean(answers.latestCallEnd);
    case 6:
      return Boolean(answers.disruptor);
    default:
      return true;
  }
}

export default function Step1Screen({
  index,
  answers,
  onChange,
  onBack,
  onNext,
  nextLabel,
}: {
  index: number;
  answers: Step1Answers;
  onChange: (changes: Partial<Step1Answers>) => void;
  onBack: () => void;
  onNext: () => void;
  nextLabel: string;
}) {
  const single = (
    options: string[],
    key: "consistency" | "lateMeetings" | "disruptor",
  ) => (
    <Choices
      options={options}
      selected={[answers[key]]}
      onToggle={(value) => onChange({ [key]: value })}
    />
  );

  const timeInput = (
    label: string,
    key: "asleep" | "awake" | "latestCallEnd" | "commitmentTime",
  ) => (
    <TimeField
      key={key}
      label={label}
      value={answers[key]}
      onChange={(value) => onChange({ [key]: value })}
    />
  );

  const notes = sleepNotes(index, answers);

  return (
    <Screen
      eyebrow={`Tell us about you · ${index + 1} of ${STEP1_QUESTIONS.length}`}
      title={STEP1_QUESTIONS[index]}
      onBack={onBack}
    >
      {index === 0 && (
        <>
          <div className="flex gap-3">
            {timeInput("Asleep at", "asleep")}
            {timeInput("Awake at", "awake")}
          </div>
          <p className="mt-6 mb-3 text-[#a9b5ca]">How consistent is that?</p>
          {single(CONSISTENCY, "consistency")}
        </>
      )}
      {index === 1 && (
        <Choices
          options={PREFERENCE}
          selected={answers.preference}
          onToggle={(value) =>
            onChange({
              preference: togglePreference(answers.preference, value),
            })
          }
        />
      )}
      {index === 2 && (
        <>
          <p className="text-4xl font-semibold text-[#d49a53]">
            {answers.sleepHours === null
              ? "Not sure"
              : `${answers.sleepHours} hours`}
          </p>
          <input
            type="range"
            aria-label="Hours of sleep"
            min={3}
            max={11}
            step={0.5}
            value={answers.sleepHours ?? 8}
            onChange={(event) =>
              onChange({ sleepHours: Number(event.target.value) })
            }
            className="mt-6 w-full accent-[#d49a53]"
          />
          <div className="mt-1 mb-6 flex justify-between text-xs text-[#8492a9]">
            <span>3</span>
            <span>11</span>
          </div>
          <Choices
            options={["Not sure"]}
            selected={answers.sleepHours === null ? ["Not sure"] : []}
            onToggle={() =>
              onChange({
                sleepHours: answers.sleepHours === null ? 8 : null,
              })
            }
          />
          <p className="mt-4 text-sm text-[#8492a9]">
            We&apos;ll always plan for at least 7.
          </p>
        </>
      )}
      {index === 3 && (
        <>
          <Choices
            options={COMMITMENTS}
            selected={[answers.commitment]}
            onToggle={(commitment) => onChange({ commitment })}
          />
          {answers.commitment && answers.commitment !== "Nothing fixed" && (
            <fieldset className="mt-6">
              <legend className="mb-3 text-[#a9b5ca]">
                What time, and which days?
              </legend>
              <div className="flex">{timeInput("Time", "commitmentTime")}</div>
              <div className="mt-3 flex flex-wrap gap-2">
                {DAYS.map((day) => {
                  const active = answers.commitmentDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onChange({
                          commitmentDays: DAYS.filter((other) =>
                            other === day
                              ? !active
                              : answers.commitmentDays.includes(other),
                          ),
                        })
                      }
                      className={`rounded-full border px-3.5 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[#72a9ed] ${
                        active
                          ? "border-[#d49a53] bg-[#d49a53]/15"
                          : "border-white/15"
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
        </>
      )}
      {index === 4 && single(LATE_MEETINGS, "lateMeetings")}
      {index === 5 && (
        <div className="flex">
          {timeInput("Latest end time", "latestCallEnd")}
        </div>
      )}
      {index === 6 && single(DISRUPTORS, "disruptor")}

      <div aria-live="polite">
        {notes.map((note) => (
          <div
            key={note.text}
            className={`mt-5 border-l-2 pl-4 text-sm leading-6 text-[#c5cde0] ${
              note.tone === "warning" ? "border-[#e6a49b]" : "border-[#72a9ed]"
            }`}
          >
            <p>{note.text}</p>
            {note.source && (
              <p className="mt-1 text-xs text-[#8492a9]">
                <a
                  href={note.source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 hover:text-[#eef2fa]"
                >
                  {note.source.label}
                </a>
                {" · General guidance, not medical advice"}
              </p>
            )}
          </div>
        ))}
      </div>

      <PrimaryButton onClick={onNext} disabled={!isComplete(index, answers)}>
        {nextLabel}
      </PrimaryButton>
    </Screen>
  );
}
