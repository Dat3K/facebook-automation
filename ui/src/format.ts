import type { CampaignStatus, GroupPostStatus } from "../../shared/types";

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  draft: "Nháp",
  running: "Đang chạy",
  paused: "Tạm dừng",
  completed: "Hoàn tất",
  stopped: "Đã dừng",
  cancelled: "Đã hủy",
};

export const POST_STATUS_LABEL: Record<GroupPostStatus, string> = {
  queued: "Chờ đăng",
  live: "Đã đăng",
  pending: "Chờ duyệt",
  failed: "Lỗi",
  skipped: "Bỏ qua",
};

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("vi-VN", { hour12: false });
}

export function formatClock(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("vi-VN", { hour12: false });
}

export function displayName(group: { name: string; url: string }): string {
  return group.name.trim() || group.url;
}
