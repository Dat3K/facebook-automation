import path from "node:path";
import type { CampaignRuntimeDto, VariantDto } from "../shared/types.ts";
import { AccountBlockedError, ConflictError, PostFailureError } from "./errors.ts";
import type { RunTarget, Store } from "./store.ts";
import type { GroupPoster } from "./poster/types.ts";

export const DEFAULT_DELAY_MIN_MS = 30_000;
export const DEFAULT_DELAY_MAX_MS = 60_000;

export interface EngineOptions {
  delayMinMs?: number;
  delayMaxMs?: number;
  imagesDir: string;
  screenshotsDir: string;
  rng?: () => number;
  now?: () => Date;
}

interface ActiveRuntime {
  campaignId: number;
  paused: boolean;
  cancelRequested: boolean;
  nextAt: string | null;
  currentPosition: number | null;
  waiters: (() => void)[];
  loopPromise: Promise<void> | null;
}

export interface StartCampaignParams {
  campaignId: number;
  targets: RunTarget[];
  warnings: string[];
}

export class CampaignEngine {
  private active: ActiveRuntime | null = null;
  private lastLoop: Promise<void> = Promise.resolve();
  private readonly delayMinMs: number;
  private readonly delayMaxMs: number;
  private readonly rng: () => number;
  private readonly now: () => Date;

  constructor(
    private readonly store: Store,
    private readonly poster: GroupPoster,
    private readonly options: EngineOptions,
  ) {
    this.delayMinMs = options.delayMinMs ?? DEFAULT_DELAY_MIN_MS;
    this.delayMaxMs = options.delayMaxMs ?? DEFAULT_DELAY_MAX_MS;
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? (() => new Date());
  }

  isBusy(): boolean {
    return this.active !== null;
  }

  getActiveCampaignId(): number | null {
    return this.active?.campaignId ?? null;
  }

  getRuntime(campaignId: number): CampaignRuntimeDto | null {
    const runtime = this.active;
    if (!runtime || runtime.campaignId !== campaignId) return null;
    return {
      nextAt: runtime.nextAt,
      currentPosition: runtime.currentPosition,
      paused: runtime.paused,
    };
  }

  startCampaign(params: StartCampaignParams): void {
    if (this.active) {
      throw new ConflictError("Có campaign đang chạy hoặc tạm dừng. Hãy hoàn tất hoặc hủy trước.");
    }

    const detail = this.store.getCampaignDetail(params.campaignId);
    const runtime: ActiveRuntime = {
      campaignId: params.campaignId,
      paused: false,
      cancelRequested: false,
      nextAt: null,
      currentPosition: null,
      waiters: [],
      loopPromise: null,
    };
    this.active = runtime;

    let postIds: number[];
    try {
      postIds = this.store.createCampaignRun(
        params.campaignId,
        params.targets,
        params.warnings,
        this.now().toISOString(),
      );
    } catch (error) {
      if (this.active === runtime) this.active = null;
      throw error;
    }

    const loop = this.runLoop(
      runtime,
      params.campaignId,
      params.targets,
      postIds,
      detail.variants,
      detail.images,
    ).finally(() => {
      if (this.active === runtime) this.active = null;
    });
    runtime.loopPromise = loop;
    this.lastLoop = loop;
  }

  async waitForIdle(): Promise<void> {
    await this.lastLoop;
  }

  async pause(campaignId: number): Promise<void> {
    const runtime = this.requireActive(campaignId);
    if (runtime.paused) return;
    runtime.paused = true;
    this.store.setCampaignPaused(campaignId, true);
  }

  async resume(campaignId: number): Promise<void> {
    const runtime = this.requireActive(campaignId);
    if (!runtime.paused) return;
    runtime.paused = false;
    this.store.setCampaignPaused(campaignId, false);
    this.wakeWaiters(runtime);
  }

  async cancel(campaignId: number): Promise<void> {
    const runtime = this.requireActive(campaignId);
    runtime.cancelRequested = true;
    if (runtime.paused) {
      runtime.paused = false;
      this.store.setCampaignPaused(campaignId, false);
      this.wakeWaiters(runtime);
    }
  }

  async shutdown(): Promise<void> {
    const runtime = this.active;
    if (!runtime) return;
    runtime.cancelRequested = true;
    runtime.paused = false;
    this.wakeWaiters(runtime);
    if (runtime.loopPromise) {
      await Promise.race([runtime.loopPromise.catch(() => undefined), Bun.sleep(2000)]);
    }
  }

  private requireActive(campaignId: number): ActiveRuntime {
    if (!this.active || this.active.campaignId !== campaignId) {
      throw new ConflictError("Campaign không đang chạy hoặc tạm dừng");
    }
    return this.active;
  }

  private wakeWaiters(runtime: ActiveRuntime): void {
    const waiters = runtime.waiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  private waitWhilePaused(runtime: ActiveRuntime): Promise<void> {
    if (!runtime.paused || runtime.cancelRequested) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    runtime.waiters.push(resolve);
    return promise;
  }

  private randomDelayMs(): number {
    const min = Math.min(this.delayMinMs, this.delayMaxMs);
    const max = Math.max(this.delayMinMs, this.delayMaxMs);
    const raw = Math.floor(this.rng() * (max - min + 1));
    return Math.min(Math.max(min + raw, min), max);
  }

  private async delayWithControl(runtime: ActiveRuntime, totalMs: number): Promise<boolean> {
    let remaining = totalMs;
    while (remaining > 0) {
      if (runtime.cancelRequested) return false;
      if (runtime.paused) {
        runtime.nextAt = null;
        await this.waitWhilePaused(runtime);
        continue;
      }
      const slice = Math.min(remaining, 250);
      runtime.nextAt = new Date(this.now().getTime() + remaining).toISOString();
      await Bun.sleep(slice);
      if (!runtime.paused) remaining -= slice;
    }
    runtime.nextAt = null;
    return !runtime.cancelRequested;
  }

  private async runLoop(
    runtime: ActiveRuntime,
    campaignId: number,
    targets: RunTarget[],
    postIds: number[],
    variants: VariantDto[],
    imageFiles: string[],
  ): Promise<void> {
    const variantById = new Map(variants.map((variant) => [variant.id, variant]));
    const imagePaths = imageFiles.map((filename) =>
      path.join(this.options.imagesDir, filename),
    );
    let consecutiveFailures = 0;
    let finalStatus: "completed" | "stopped" | "cancelled" = "completed";
    let stopReason: string | null = null;

    for (let index = 0; index < targets.length; index++) {
      const target = targets[index];
      const postId = postIds[index];
      if (runtime.cancelRequested) {
        finalStatus = "cancelled";
        break;
      }
      if (runtime.paused) {
        await this.waitWhilePaused(runtime);
        if (runtime.cancelRequested) {
          finalStatus = "cancelled";
          break;
        }
      }

      runtime.currentPosition = index;
      runtime.nextAt = null;
      const variant = variantById.get(target.variantId);
      const startedAt = this.now().toISOString();

      if (!variant) {
        this.store.updateGroupPost(postId, {
          status: "failed",
          error: "Không tìm thấy Variant của bài viết",
          startedAt,
          finishedAt: this.now().toISOString(),
        });
        consecutiveFailures += 1;
        if (consecutiveFailures >= 2) {
          finalStatus = "stopped";
          stopReason = "Dừng sau 2 lỗi liên tiếp";
          break;
        }
      } else {
        this.store.updateGroupPost(postId, { startedAt });
        try {
          const result = await this.poster.postToGroup({
            campaignId,
            groupPostId: postId,
            groupId: target.groupId,
            groupUrl: target.groupUrl,
            groupName: target.groupName,
            variantText: variant.text,
            variantLink: variant.link,
            imagePaths,
            screenshotDir: this.options.screenshotsDir,
          });
          this.store.updateGroupPost(postId, {
            status: result.status,
            error: null,
            finishedAt: this.now().toISOString(),
          });
          consecutiveFailures = 0;
        } catch (error) {
          if (error instanceof AccountBlockedError) {
            this.store.updateGroupPost(postId, {
              status: "failed",
              error: error.message,
              screenshotPath: error.screenshotPath ?? null,
              finishedAt: this.now().toISOString(),
            });
            finalStatus = "stopped";
            stopReason = `Phát hiện checkpoint/khóa tài khoản: ${error.message}`;
            break;
          }
          if (error instanceof PostFailureError) {
            this.store.updateGroupPost(postId, {
              status: "failed",
              error: error.message,
              screenshotPath: error.screenshotPath ?? null,
              finishedAt: this.now().toISOString(),
            });
            consecutiveFailures += 1;
            if (consecutiveFailures >= 2) {
              finalStatus = "stopped";
              stopReason = `Dừng sau 2 lỗi liên tiếp (lỗi cuối: ${error.message})`;
              break;
            }
          } else {
            const message = error instanceof Error ? error.message : String(error);
            this.store.updateGroupPost(postId, {
              status: "failed",
              error: message,
              finishedAt: this.now().toISOString(),
            });
            consecutiveFailures += 1;
            if (consecutiveFailures >= 2) {
              finalStatus = "stopped";
              stopReason = `Dừng sau 2 lỗi liên tiếp (lỗi cuối: ${message})`;
              break;
            }
          }
        }
      }

      runtime.currentPosition = null;
      if (index < targets.length - 1) {
        const delayMs = this.randomDelayMs();
        const completedDelay = await this.delayWithControl(runtime, delayMs);
        runtime.nextAt = null;
        if (!completedDelay) {
          finalStatus = "cancelled";
          break;
        }
        if (runtime.cancelRequested) {
          finalStatus = "cancelled";
          break;
        }
      }
    }

    runtime.currentPosition = null;
    runtime.nextAt = null;
    this.store.finishCampaign(campaignId, finalStatus, stopReason, this.now().toISOString());
  }
}
