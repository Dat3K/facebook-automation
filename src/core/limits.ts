import { displayGroupName } from "./urls.ts";

export const DAILY_SOFT_LIMIT = 30;
export const GROUP_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface SoftLimitGroup {
  id: number;
  name: string;
  url: string;
}

export interface SoftLimitInput {
  groups: SoftLimitGroup[];
  existingTodayCount: number;
  lastPostByGroup: Map<number, string | null>;
  now?: Date;
}

export function startOfLocalDayIso(now: Date): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return start.toISOString();
}

export function computeSoftLimitWarnings(input: SoftLimitInput): string[] {
  const now = input.now ?? new Date();
  const warnings: string[] = [];

  const projectedTotal = input.existingTodayCount + input.groups.length;
  if (projectedTotal > DAILY_SOFT_LIMIT) {
    warnings.push(
      `Vượt ngưỡng mềm ${DAILY_SOFT_LIMIT} Group Post/ngày: hôm nay đã có ${input.existingTodayCount}, campaign này thêm ${input.groups.length} (tổng ${projectedTotal}).`,
    );
  }

  const nowMs = now.getTime();
  for (const group of input.groups) {
    const last = input.lastPostByGroup.get(group.id);
    if (!last) continue;
    const lastMs = new Date(last).getTime();
    if (!Number.isFinite(lastMs)) continue;
    if (nowMs - lastMs < GROUP_COOLDOWN_MS) {
      warnings.push(
        `Group "${displayGroupName(group)}" đã có bài trong 24h qua (${new Date(lastMs).toLocaleString("vi-VN", { hour12: false })}).`,
      );
    }
  }

  return warnings;
}
