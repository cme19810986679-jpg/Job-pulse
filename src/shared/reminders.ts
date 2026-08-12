import type { JobRecord, JobReminder, ReminderType } from "./types.js";

interface ReminderField {
  key: "assessmentTime" | "interviewTime" | "deadlineTime";
  type: ReminderType;
  label: string;
}

interface BuildReminderOptions {
  horizonDays?: number;
}

const reminderFields: ReminderField[] = [
  { key: "assessmentTime", type: "assessment", label: "测评日期" },
  { key: "interviewTime", type: "interview", label: "面试时间" },
  { key: "deadlineTime", type: "deadline", label: "截止时间" }
];

const dayStart = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const daysBetween = (from: Date, to: Date): number => {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / msPerDay);
};

const parseLocalDateTime = (value: string): Date | null => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!match) return null;
  const [, year, month, day, hour = "00", minute = "00"] = match;
  const parsed = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const buildJobReminders = (
  jobs: JobRecord[],
  now: Date = new Date(),
  options: BuildReminderOptions = {}
): JobReminder[] => {
  const horizonDays = options.horizonDays ?? 14;
  const reminders: JobReminder[] = [];

  for (const job of jobs) {
    for (const field of reminderFields) {
      const value = job[field.key];
      if (!value) continue;

      const due = parseLocalDateTime(value);
      if (!due) continue;

      const daysUntil = daysBetween(now, due);
      if (daysUntil > horizonDays) continue;

      const urgency: JobReminder["urgency"] =
        daysUntil < 0 ? "overdue" : daysUntil === 0 ? "today" : "upcoming";

      reminders.push({
        id: `${job.id}:${field.type}`,
        jobId: job.id,
        company: job.company,
        title: job.title,
        type: field.type,
        label: field.label,
        dueAt: due.toISOString(),
        urgency,
        daysUntil
      });
    }
  }

  return reminders.sort((first, second) => {
    const urgencyOrder = { overdue: 0, today: 1, upcoming: 2 };
    const urgencyDelta = urgencyOrder[first.urgency] - urgencyOrder[second.urgency];
    if (urgencyDelta !== 0) return urgencyDelta;
    return new Date(first.dueAt).getTime() - new Date(second.dueAt).getTime();
  });
};
