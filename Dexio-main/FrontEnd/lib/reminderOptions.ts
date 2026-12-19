export type ReminderCadence = "once" | "daily" | "every2" | "every3";

export type LeadDayOption = {
  label: string;
  value: number;
};

export const LEAD_DAY_OPTIONS: LeadDayOption[] = [
  { label: "Same day", value: 0 },
  { label: "1 day", value: 1 },
  { label: "3 days", value: 3 },
  { label: "1 week (7d)", value: 7 },
  { label: "2 weeks (14d)", value: 14 },
  { label: "3 weeks (21d)", value: 21 },
  { label: "4 weeks (28d)", value: 28 },
];

export type CadenceOption = {
  label: string;
  value: ReminderCadence;
};

export const CADENCE_OPTIONS: CadenceOption[] = [
  { label: "Once", value: "once" },
  { label: "Daily", value: "daily" },
  { label: "Every 2 days", value: "every2" },
  { label: "Every 3 days", value: "every3" },
];

export const NO_REMINDER_OPTION = { label: "No reminder", value: null } as const;

export function labelForLeadDays(value: number | null | undefined): string {
  if (value === null) return NO_REMINDER_OPTION.label;
  const found = LEAD_DAY_OPTIONS.find((option) => option.value === value);
  return found ? found.label : "Select timing";
}

export function labelForCadence(value: ReminderCadence | undefined): string {
  const found = CADENCE_OPTIONS.find((option) => option.value === value);
  return found ? found.label : "Select cadence";
}
