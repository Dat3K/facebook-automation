import { AccountBlockedError, PostFailureError } from "../errors.ts";
import type { SessionStatusDto } from "../../shared/types.ts";
import type { GroupPoster, PostGroupTarget, PostResult } from "./types.ts";

export interface MockPosterOptions {
  delayMs?: number;
  loggedIn?: boolean;
  handler?: (target: PostGroupTarget) => PostResult | Promise<PostResult>;
}

export class MockPoster implements GroupPoster {
  readonly mode = "mock" as const;
  private loggedIn: boolean;

  constructor(private readonly options: MockPosterOptions = {}) {
    this.loggedIn = options.loggedIn ?? true;
  }

  setLoggedIn(value: boolean): void {
    this.loggedIn = value;
  }

  async ensureLoggedIn(): Promise<boolean> {
    return this.loggedIn;
  }

  async openLogin(): Promise<void> {
    this.loggedIn = true;
  }

  async getSessionStatus(): Promise<SessionStatusDto> {
    return { browserOpen: true, loggedIn: this.loggedIn, mode: this.mode };
  }

  async postToGroup(target: PostGroupTarget): Promise<PostResult> {
    if (!this.loggedIn) {
      throw new AccountBlockedError("Phiên đăng nhập đã hết (mock)");
    }
    const delay = this.options.delayMs ?? 50;
    if (delay > 0) await Bun.sleep(delay);
    if (this.options.handler) return this.options.handler(target);
    if (/\[fail\]/i.test(target.groupName)) {
      throw new PostFailureError("Mock failure: Group từ chối bài đăng");
    }
    if (/\[blocked\]/i.test(target.groupName)) {
      throw new AccountBlockedError("Mock checkpoint: tài khoản đang bị kiểm tra");
    }
    if (/\[pending\]/i.test(target.groupName)) {
      return { status: "pending" };
    }
    return { status: "live" };
  }

  async close(): Promise<void> {
    // no browser to close
  }
}
