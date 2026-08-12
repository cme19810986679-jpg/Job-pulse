import { describe, expect, it } from "vitest";
import { buildJobReminders } from "../src/shared/reminders";
import { JOB_STATUSES, type JobRecord } from "../src/shared/types";

const createJob = (patch: Partial<JobRecord>): JobRecord => ({
  id: patch.id ?? "job-1",
  company: patch.company ?? "提醒公司",
  title: patch.title ?? "前端工程师",
  unit: null,
  url: null,
  location: null,
  type: null,
  status: JOB_STATUSES[0],
  jdRaw: null,
  applicationDate: null,
  assessmentTime: null,
  interviewTime: null,
  deadlineTime: null,
  feedback: null,
  tags: [],
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
  ...patch
});

describe("buildJobReminders", () => {
  it("builds overdue, today, and upcoming reminders from job timeline fields", () => {
    const now = new Date(2026, 7, 11, 10, 0);
    const reminders = buildJobReminders(
      [
        createJob({
          id: "job-1",
          assessmentTime: "2026-08-10",
          interviewTime: "2026-08-11T18:00",
          deadlineTime: "2026-08-20T23:59"
        })
      ],
      now
    );

    expect(reminders).toHaveLength(3);
    expect(reminders.map((reminder) => reminder.type)).toEqual([
      "assessment",
      "interview",
      "deadline"
    ]);
    expect(reminders.map((reminder) => reminder.urgency)).toEqual([
      "overdue",
      "today",
      "upcoming"
    ]);
    expect(reminders.map((reminder) => reminder.daysUntil)).toEqual([-1, 0, 9]);
    expect(reminders[0]).toMatchObject({ label: "测评日期" });
  });

  it("ignores invalid or far-future timeline values", () => {
    const now = new Date(2026, 7, 11, 10, 0);
    const reminders = buildJobReminders(
      [
        createJob({
          id: "job-1",
          assessmentTime: "2026/08/11" as never,
          interviewTime: "2026-09-10T10:00",
          deadlineTime: null
        })
      ],
      now,
      { horizonDays: 14 }
    );

    expect(reminders).toHaveLength(0);
  });
});
