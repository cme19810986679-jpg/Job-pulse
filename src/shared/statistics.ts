import { JOB_STATUSES, type JobRecord, type JobStatistics } from "./types.js";

const statusIndex = {
  offer: 5,
  rejected: 6,
  lost: 7
} as const;

const monthKeyFromDate = (value: string | null): string | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value.slice(0, 7);
};

const increment = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

export const buildJobStatistics = (jobs: JobRecord[]): JobStatistics => {
  const statusCounts = Object.fromEntries(JOB_STATUSES.map((status) => [status, 0])) as Record<
    JobRecord["status"],
    number
  >;
  const monthlyCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();

  for (const job of jobs) {
    statusCounts[job.status] += 1;

    const monthKey = monthKeyFromDate(job.applicationDate);
    if (monthKey) increment(monthlyCounts, monthKey);

    const type = job.type?.trim() || "未填写";
    increment(typeCounts, type);
  }

  const offerJobs = statusCounts[JOB_STATUSES[statusIndex.offer]];
  const rejectedJobs = statusCounts[JOB_STATUSES[statusIndex.rejected]];
  const lostJobs = statusCounts[JOB_STATUSES[statusIndex.lost]];
  const inactiveJobs = offerJobs + rejectedJobs + lostJobs;
  const totalJobs = jobs.length;
  const offerRate = totalJobs === 0 ? 0 : Math.round((offerJobs / totalJobs) * 100);

  return {
    totalJobs,
    activeJobs: totalJobs - inactiveJobs,
    offerJobs,
    rejectedJobs,
    lostJobs,
    offerRate,
    statusCounts,
    monthlyApplications: [...monthlyCounts.entries()]
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([month, count]) => ({ month, count })),
    typeCounts: [...typeCounts.entries()]
      .sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0]))
      .map(([type, count]) => ({ type, count }))
  };
};
