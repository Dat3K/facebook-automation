export type AutomationMode = "real" | "mock";

export type CampaignStatus =
  | "draft"
  | "running"
  | "paused"
  | "completed"
  | "stopped"
  | "cancelled";

export type GroupPostStatus = "queued" | "live" | "pending" | "failed" | "skipped";

export interface GroupDto {
  id: number;
  url: string;
  name: string;
  notes: string;
  enabled: boolean;
  createdAt: string;
  lastPostStatus: GroupPostStatus | null;
  lastPostAt: string | null;
}

export interface BulkAddGroupsResponse {
  added: GroupDto[];
  skipped: { input: string; reason: string }[];
}

export type GroupImportField = "name" | "notes" | "enabled";

export interface GroupImportGroupEntry {
  line: number;
  url: string;
  name: string;
  notes: string;
  enabled: boolean;
  changedFields: GroupImportField[];
  clusters: string[];
}

export interface GroupImportClusterEntry {
  name: string;
  isNew: boolean;
  addedMembers: number;
  totalMembers: number;
}

export interface GroupImportIssue {
  line: number;
  input: string;
  reason: string;
}

export interface GroupImportPreviewDto {
  rowsRead: number;
  add: GroupImportGroupEntry[];
  update: GroupImportGroupEntry[];
  unchanged: number;
  clusters: GroupImportClusterEntry[];
  issues: GroupImportIssue[];
}

export interface GroupImportResultDto {
  addedGroups: number;
  updatedGroups: number;
  unchangedGroups: number;
  createdClusters: number;
  updatedClusters: number;
  addedClusterMembers: number;
  issues: GroupImportIssue[];
}

export interface ClusterDto {
  id: number;
  name: string;
  groupIds: number[];
  createdAt: string;
}

export interface VariantInput {
  text: string;
  link?: string | null;
}

export interface VariantDto {
  id: number;
  campaignId: number;
  position: number;
  text: string;
  link: string;
}

export interface StatusCounts {
  queued: number;
  live: number;
  pending: number;
  failed: number;
  skipped: number;
}

export interface CampaignSummaryDto {
  id: number;
  canonicalBody: string;
  link: string;
  images: string[];
  status: CampaignStatus;
  warnings: string[];
  stopReason: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  counts: StatusCounts;
}

export interface GroupPostDto {
  id: number;
  campaignId: number;
  groupId: number | null;
  groupUrl: string;
  groupName: string;
  variantId: number;
  variantIndex: number;
  variantText: string;
  variantLink: string;
  position: number;
  status: GroupPostStatus;
  error: string | null;
  screenshotUrl: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface CampaignRuntimeDto {
  nextAt: string | null;
  currentPosition: number | null;
  paused: boolean;
}

export interface CampaignDetailDto extends CampaignSummaryDto {
  variants: VariantDto[];
  posts: GroupPostDto[];
  runtime: CampaignRuntimeDto | null;
}

export interface PreviewAssignmentDto {
  groupId: number;
  groupName: string;
  groupUrl: string;
  variantId: number;
  variantIndex: number;
  textPreview: string;
  link: string;
}

export interface PreviewResponseDto {
  assignments: PreviewAssignmentDto[];
  warnings: string[];
}

export interface SessionStatusDto {
  browserOpen: boolean;
  loggedIn: boolean;
  mode: AutomationMode;
}

export interface UploadedFileDto {
  filename: string;
  url: string;
}

export interface ImageAssetDto {
  filename: string;
  url: string;
  size: number;
  uploadedAt: string;
}

export interface ApiErrorBody {
  error: string;
}

export type UpdateStatus =
  | "disabled"
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error";

export interface UpdateProgress {
  receivedBytes: number;
  totalBytes: number;
}

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  configured: boolean;
  canInstall: boolean;
  installDisabledReason: string | null;
  latestVersion: string | null;
  notes: string | null;
  publishedAt: string | null;
  progress: UpdateProgress | null;
  downloadedBytes: number | null;
  downloadMode: "full" | "patch" | null;
  signatureVerified: boolean;
  error: string | null;
  checkedAt: number | null;
}

export interface UpdateStateDto extends UpdateState {
  campaignBusy: boolean;
}
