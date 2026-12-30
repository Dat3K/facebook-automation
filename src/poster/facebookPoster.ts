import path from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import type { Page } from "puppeteer-core";
import { AccountBlockedError, PostFailureError } from "../errors.ts";
import type { SessionStatusDto } from "../../shared/types.ts";
import { BrowserSession } from "./browserSession.ts";
import { publishToGroupOnPage } from "./pageAutomation.ts";
import type { GroupPoster, PostGroupTarget, PostResult } from "./types.ts";

export class FacebookPoster implements GroupPoster {
  readonly mode = "real" as const;
  private readonly session: BrowserSession;

  constructor(options: { chromeProfileDir: string }) {
    this.session = new BrowserSession(options.chromeProfileDir);
  }

  async ensureLoggedIn(): Promise<boolean> {
    return this.session.ensureLoggedIn();
  }

  async openLogin(): Promise<void> {
    await this.session.openLogin();
  }

  async getSessionStatus(): Promise<SessionStatusDto> {
    return this.session.getSessionStatus();
  }

  async postToGroup(target: PostGroupTarget): Promise<PostResult> {
    const page = await this.session.ensurePage();
    try {
      const status = await publishToGroupOnPage(page, target);
      return { status };
    } catch (error) {
      const screenshotPath = await saveFailureScreenshot(
        page,
        target.screenshotDir,
        target.groupPostId,
      );
      if (error instanceof AccountBlockedError) {
        if (!error.screenshotPath) error.screenshotPath = screenshotPath;
        throw error;
      }
      if (error instanceof PostFailureError) {
        if (!error.screenshotPath) error.screenshotPath = screenshotPath;
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new PostFailureError(message, screenshotPath);
    }
  }

  async close(): Promise<void> {
    await this.session.close();
  }
}

async function saveFailureScreenshot(
  page: Page,
  screenshotDir: string,
  groupPostId: number,
): Promise<string | null> {
  try {
    if (!existsSync(screenshotDir)) mkdirSync(screenshotDir, { recursive: true });
    const filename = `${Date.now()}-post-${groupPostId}.png`;
    const filePath = path.join(screenshotDir, filename);
    await page.screenshot({ path: filePath as `${string}.png`, fullPage: false });
    return filename;
  } catch {
    return null;
  }
}
