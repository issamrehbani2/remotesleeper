import { CONSISTENCY, type Step1Answers } from "./intake";

export type SleepNote = {
  tone: "warning" | "info";
  text: string;
  source?: { label: string; url: string };
};

// Keep the wording as careful as the sources: they report links, not causes.
const DURATION = {
  label: "AASM and Sleep Research Society, 2015",
  url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4434546/",
};
const REGULARITY = {
  label: "National Sleep Foundation, 2023",
  url: "https://pubmed.ncbi.nlm.nih.gov/37684151/",
};
const HABITS = {
  label: "US National Heart, Lung, and Blood Institute",
  url: "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
};

const DAY = 24 * 60;

/** Minutes from one HH:MM forward to the next. */
function minutesBetween(from: string, to: string) {
  const [a, b] = [from, to].map((time) => {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
  });
  return (b - a + DAY) % DAY;
}

function formatHours(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [
    hours || !rest ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "",
    rest ? `${rest} minutes` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function durationNotes(minutes: number): SleepNote[] {
  const amount = formatHours(minutes);
  if (minutes < 5 * 60) {
    return [
      {
        tone: "warning",
        text: `${amount} is far below the 7 or more hours a night that sleep experts recommend for adults. Regularly sleeping under 7 is linked to high blood pressure, heart disease, diabetes, depression and more accidents. If this is most nights, consider talking to a doctor.`,
        source: DURATION,
      },
    ];
  }
  if (minutes < 7 * 60) {
    return [
      {
        tone: "warning",
        text: `${amount} is under the 7 or more hours a night that sleep experts recommend for adults. Regularly sleeping less is linked to health problems, weaker performance and more accidents.`,
        source: DURATION,
      },
    ];
  }
  if (minutes > 9 * 60) {
    return [
      {
        tone: "info",
        text: `Regularly sleeping more than 9 hours can be right for young adults, or if you're ill or catching up on sleep. For others, experts aren't sure whether it carries a health risk.`,
        source: DURATION,
      },
    ];
  }
  return [];
}

/** Notes for one Step 1 screen, based on what has been answered so far. */
export function sleepNotes(index: number, answers: Step1Answers): SleepNote[] {
  const asleepFor = minutesBetween(answers.asleep, answers.awake);

  if (index === 0) {
    const notes: SleepNote[] =
      asleepFor === 0 || asleepFor > 14 * 60
        ? [
            {
              tone: "warning",
              text:
                asleepFor === 0
                  ? "Those two times are the same. Please check them."
                  : `That's ${formatHours(asleepFor)} of sleep. Please check AM and PM.`,
            },
          ]
        : durationNotes(asleepFor);
    if (answers.consistency && answers.consistency !== CONSISTENCY[0]) {
      notes.push({
        tone: "info",
        text: "Falling asleep and waking at consistent times matters for health, safety and performance, according to an expert panel.",
        source: REGULARITY,
      });
    }
    return notes;
  }

  if (index === 2 && answers.sleepHours !== null) {
    return durationNotes(answers.sleepHours * 60);
  }

  if (index === 5) {
    const beforeBed = minutesBetween(answers.latestCallEnd, answers.asleep);
    const duringSleep =
      minutesBetween(answers.asleep, answers.latestCallEnd) < asleepFor;
    if (duringSleep || beforeBed < 60) {
      return [
        {
          tone: "info",
          text: `${
            duringSleep && beforeBed !== 0
              ? "That's after you usually fall asleep."
              : "That's less than an hour before you usually fall asleep."
          } Health guidance suggests keeping the hour before bed for quiet time, away from bright screens.`,
          source: HABITS,
        },
      ];
    }
  }

  return [];
}
