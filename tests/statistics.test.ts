import { describe, expect, it } from "vitest";
import { buildJobStatistics } from "../src/shared/statistics";
import { JOB_STATUSES, type JobRecord } from "../src/shared/types";

const createJob = (patch: Partial<JobRecord>): JobRecord => ({
  id: patch.id ?? "job-1",
  company: patch.company ?? "统计公司",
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

describe("buildJobStatistics", () => {
  it("builds status, rate, month, and type statistics", () => {
    const stats = buildJobStatistics([
      createJob({ id: "job-1", status: JOB_STATUSES[0], applicationDate: "2026-08-01", type: "实习" }),
      createJob({ id: "job-2", status: JOB_STATUSES[5], applicationDate: "2026-08-10", type: "实习" }),
      createJob({ id: "job-3", status: JOB_STATUSES[6], applicationDate: "2026-09-02", type: "校招" }),
      createJob({ id: "job-4", status: JOB_STATUSES[7], applicationDate: "bad-date", type: "" })
    ]);

    expect(stats).toMatchObject({
      totalJobs: 4,
      activeJobs: 1,
      offerJobs: 1,
      rejectedJobs: 1,
      lostJobs: 1,
      offerRate: 25
    });
    expect(stats.statusCounts[JOB_STATUSES[0]]).toBe(1);
    expect(stats.statusCounts[JOB_STATUSES[5]]).toBe(1);
    expect(stats.monthlyApplications).toEqual([
      { month: "2026-08", count: 2 },
      { month: "2026-09", count: 1 }
    ]);
    expect(stats.typeCounts[0]).toEqual({ type: "实习", count: 2 });
    expect(stats.typeCounts).toEqual(
      expect.arrayContaining([
        { type: "校招", count: 1 },
        { type: "未填写", count: 1 }
      ])
    );
  });

  it("returns empty statistics for an empty job list", () => {
    const stats = buildJobStatistics([]);

    expect(stats.totalJobs).toBe(0);
    expect(stats.activeJobs).toBe(0);
    expect(stats.offerRate).toBe(0);
    expect(stats.monthlyApplications).toEqual([]);
    expect(stats.typeCounts).toEqual([]);
    expect(Object.values(stats.statusCounts).every((count) => count === 0)).toBe(true);
  });
});
