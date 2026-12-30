import type { SessionStatusDto } from "../../shared/types.ts";

export interface PostGroupTarget {
  campaignId: number;
  groupPostId: number;
  groupId: number | null;
  groupUrl: string;
  groupName: string;
  variantText: string;
  variantLink: string;
  imagePaths: string[];
  screenshotDir: string;
}

export interface PostResult {
  status: "live" | "pending";
}

export interface GroupPoster {
  readonly mode: "real" | "mock";
  ensureLoggedIn(): Promise<boolean>;
  openLogin(): Promise<void>;
  getSessionStatus(): Promise<SessionStatusDto>;
  postToGroup(target: PostGroupTarget): Promise<PostResult>;
  close(): Promise<void>;
}
