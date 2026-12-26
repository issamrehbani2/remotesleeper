export type Profile = {
  preferredSleepStart: string; // HH:MM
  preferredSleepEnd: string; // HH:MM
  maxShiftHours: number; // Default: 2
  minimumSleepHours: number; // Default: 6
};
