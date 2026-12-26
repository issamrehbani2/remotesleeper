"use client";

import { useState } from "react";
import {
  DEFAULT_ANSWERS,
  SOMEWHERE_ELSE,
  analyzeCalendar,
  cityName,
  formatTime,
  type Intake,
  type Question,
  type QuestionId,
  type Step1Answers,
  type Step2Answers,
} from "../../lib/intake";
import type useGoogleCalendar from "../../lib/useGoogleCalendar";
import LoginScreen from "../LoginScreen";
import Step1Screen, { STEP1_QUESTIONS } from "./Step1Screen";
import {
  Choices,
  PrimaryButton,
  Screen,
  fieldClass,
  quietButtonClass,
} from "./ui";

type Stage =
  | { name: "welcome" }
  | { name: "step1"; index: number; editing?: boolean }
  | { name: "connect" }
  | { name: "step2"; id: QuestionId; editing?: boolean }
  | { name: "summary" };

export default function IntakeFlow({
  calendar,
  initial,
  onDone,
}: {
  calendar: ReturnType<typeof useGoogleCalendar>;
  /** Earlier answers, when someone comes back to edit them. */
  initial?: Intake;
  onDone: (intake: Intake) => void;
}) {
  const [stage, setStage] = useState<Stage>({
    ...(initial ? { name: "summary" } : { name: "welcome" }),
  });
  const [step1, setStep1] = useState<Step1Answers>(
    initial?.step1 ?? DEFAULT_ANSWERS,
  );
  const [step2, setStep2] = useState<Step2Answers>(initial?.step2 ?? {});
  /** False until they move on from "what we learned". */
  const [seenFindings, setSeenFindings] = useState(Boolean(initial));

  if (stage.name === "welcome") {
    return (
      <LoginScreen
        canSignIn={calendar.canSignIn}
        busy={calendar.busy}
        message={calendar.message}
        status={calendar.status}
        onSignIn={calendar.signIn}
        onStart={() => setStage({ name: "step1", index: 0 })}
      />
    );
  }

  if (stage.name === "step1") {
    const { index, editing } = stage;
    const last = index === STEP1_QUESTIONS.length - 1;
    return (
      <Step1Screen
        index={index}
        answers={step1}
        onChange={(changes) =>
          setStep1((current) => ({ ...current, ...changes }))
        }
        onBack={() =>
          setStage(
            editing
              ? { name: "summary" }
              : index === 0
                ? { name: "welcome" }
                : { name: "step1", index: index - 1 },
          )
        }
        onNext={() =>
          setStage(
            editing
              ? { name: "summary" }
              : last
                ? { name: "connect" }
                : { name: "step1", index: index + 1 },
          )
        }
        nextLabel={editing ? "Save" : "Next"}
      />
    );
  }

  const data = calendar.data;

  if (!data) {
    return (
      <Screen
        eyebrow="Your calendar"
        title="Connect your Google Calendar"
        onBack={() =>
          setStage({ name: "step1", index: STEP1_QUESTIONS.length - 1 })
        }
      >
        <p className="leading-7 text-[#a9b5ca]">
          We&apos;ll look at your last 4 weeks and next 7 days of meetings.
          Clients never see your meeting details.
        </p>
        <PrimaryButton
          onClick={calendar.signIn}
          disabled={!calendar.canSignIn || calendar.busy}
        >
          Continue with Google
        </PrimaryButton>
        {calendar.message && (
          <p
            role={calendar.status === "error" ? "alert" : "status"}
            className={`mt-4 text-sm leading-6 ${
              calendar.status === "error" ? "text-[#e6a49b]" : "text-[#a9b5ca]"
            }`}
          >
            {calendar.message}
          </p>
        )}
      </Screen>
    );
  }

  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const analyze = (answers: Step2Answers) =>
    analyzeCalendar({
      events: data.events,
      calendarZone: data.timeZone,
      deviceZone,
      now: data.fetchedAt,
      step1,
      step2: answers,
    });
  const { meetingCount, lateCount, questions } = analyze(step2);

  const isAnswered = (question: Question, answers: Step2Answers) =>
    answers[question.id] !== undefined;
  const nextUnanswered = (list: Question[], answers: Step2Answers): Stage => {
    const next = list.find((question) => !isAnswered(question, answers));
    return next ? { name: "step2", id: next.id } : { name: "summary" };
  };

  if (stage.name === "connect" && !seenFindings) {
    return (
      <Screen
        eyebrow="Your calendar"
        title={`You had ${meetingCount} ${meetingCount === 1 ? "meeting" : "meetings"} in the last 4 weeks. ${lateCount} ended after ${formatTime(step1.asleep)}.`}
        onBack={() =>
          setStage({ name: "step1", index: STEP1_QUESTIONS.length - 1 })
        }
      >
        <PrimaryButton
          onClick={() => {
            setSeenFindings(true);
            setStage(nextUnanswered(questions, step2));
          }}
        >
          Continue
        </PrimaryButton>
      </Screen>
    );
  }

  const question =
    stage.name === "step2"
      ? questions.find((item) => item.id === stage.id)
      : undefined;

  if (stage.name === "step2" && question) {
    const position = questions.indexOf(question);
    const selected = step2[question.id] ?? [];
    const elsewhere =
      question.id === "timeZone" &&
      selected.length > 0 &&
      !question.options.some(
        (item) => item.value === selected[0] && item.value !== SOMEWHERE_ELSE,
      );

    return (
      <Screen
        eyebrow={`What your calendar tells us · ${position + 1} of ${questions.length}`}
        title={question.text}
        onBack={() =>
          setStage(
            stage.editing || position === 0
              ? { name: "summary" }
              : { name: "step2", id: questions[position - 1].id },
          )
        }
      >
        <Choices
          options={question.options}
          selected={elsewhere ? [SOMEWHERE_ELSE] : selected}
          onToggle={(value) =>
            setStep2((current) => {
              const before = current[question.id] ?? [];
              return {
                ...current,
                [question.id]: !question.multiple
                  ? [value]
                  : before.includes(value)
                    ? before.filter((item) => item !== value)
                    : [...before, value],
              };
            })
          }
        />
        {elsewhere && (
          <label className="mt-4 flex flex-col gap-2 text-sm text-[#a9b5ca]">
            Which time zone?
            <select
              value={selected[0]}
              onChange={(event) =>
                setStep2((current) => ({
                  ...current,
                  timeZone: [event.target.value],
                }))
              }
              className={fieldClass}
            >
              <option value={SOMEWHERE_ELSE}>Choose one</option>
              {Intl.supportedValuesOf("timeZone").map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
        )}
        <PrimaryButton
          disabled={
            !question.multiple &&
            (selected.length === 0 || selected[0] === SOMEWHERE_ELSE)
          }
          onClick={() => {
            const answers = { ...step2, [question.id]: selected };
            setStep2(answers);
            // A new time zone can change which questions apply.
            setStage(
              stage.editing
                ? { name: "summary" }
                : nextUnanswered(analyze(answers).questions, answers),
            );
          }}
        >
          {stage.editing ? "Save" : "Next"}
        </PrimaryButton>
      </Screen>
    );
  }

  const time = formatTime;
  const step1Summary = [
    `You usually sleep from ${time(step1.asleep)} to ${time(step1.awake)}. ${step1.consistency}.`,
    `Without work, you'd choose: ${step1.preference.join(", ")}.`,
    step1.sleepHours === null
      ? "You're not sure how long you sleep when nothing wakes you."
      : `Left alone, you sleep about ${step1.sleepHours} hours.`,
    step1.commitment === "Nothing fixed"
      ? "Nothing outside work has a fixed time."
      : `${step1.commitment}: ${time(step1.commitmentTime)} on ${step1.commitmentDays.join(", ")}.`,
    `Late-night meetings: ${step1.lateMeetings}.`,
    `A normal call should end by ${time(step1.latestCallEnd)}.`,
    `What gets in the way most: ${step1.disruptor}.`,
  ];

  const describe = ({ id, text, options }: Question) => {
    const values = step2[id];
    if (!values) return `${text} Not answered yet.`;
    const labels = values.map(
      (value) =>
        options.find((item) => item.value === value)?.label ?? cityName(value),
    );
    switch (id) {
      case "timeZone":
        return `You're sleeping in ${labels[0]} this week.`;
      case "people":
        return labels.length
          ? `Important people: ${labels.join(", ")}.`
          : "You didn't pick anyone as important.";
      case "quietWeek":
        return values[0] === "Yes"
          ? "Your week really is quiet."
          : "Your work is on another calendar.";
      case "repeatingCall": {
        const call = text.slice("Your ".length, text.indexOf(". Can it move?"));
        const canMove = { Yes: "It can move", No: "It can't move" }[values[0]];
        return `Your ${call}. ${canMove ?? "You're not sure it can move"}.`;
      }
      case "bedtime":
        return values[0] === "After the calls"
          ? "You usually fall asleep after your late calls."
          : values[0] === "It changes every week"
            ? "Your bedtime changes every week."
            : `${values[0]} is your more normal bedtime.`;
      default:
        return values[0] === "Help me move them"
          ? "You want help moving your late calls."
          : "Keep your late calls, and limit new ones.";
    }
  };

  const rows = [
    ...step1Summary.map((text, index) => ({
      text,
      edit: { name: "step1", index, editing: true } as Stage,
    })),
    ...questions.map((item) => ({
      text: describe(item),
      edit: { name: "step2", id: item.id, editing: true } as Stage,
    })),
  ];

  return (
    <Screen eyebrow="Before your plan" title="Here's what we understood">
      <ul className="divide-y divide-white/10 border-y border-white/10">
        {rows.map((row, index) => (
          <li
            key={index}
            className="flex items-start justify-between gap-4 py-3.5"
          >
            <span className="min-w-0 leading-6 break-words">{row.text}</span>
            <button
              type="button"
              aria-label={`Edit: ${row.text}`}
              onClick={() => setStage(row.edit)}
              className={quietButtonClass}
            >
              Edit
            </button>
          </li>
        ))}
      </ul>
      <PrimaryButton
        onClick={() => {
          const next = nextUnanswered(questions, step2);
          if (next.name !== "summary") {
            setStage(next);
            return;
          }
          onDone({ step1, step2 });
        }}
      >
        Looks right
      </PrimaryButton>
    </Screen>
  );
}
