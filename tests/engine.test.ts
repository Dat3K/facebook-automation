import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import os from "node:os";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { Store } from "../src/store.ts";
import type { RunTarget } from "../src/store.ts";
import { CampaignEngine } from "../src/engine.ts";
import { MockPoster } from "../src/poster/mockPoster.ts";
import type { MockPosterOptions } from "../src/poster/mockPoster.ts";
import { assignVariants } from "../src/core/variants.ts";

const tempDirs: string[] = [];
const openStores: Store[] = [];

function createEnv(options: {
  poster?: MockPosterOptions;
  delayMinMs?: number;
  delayMaxMs?: number;
} = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fgp-engine-"));
  tempDirs.push(dir);
  const imagesDir = path.join(dir, "images");
  const screenshotsDir = path.join(dir, "screenshots");
  mkdirSync(imagesDir, { recursive: true });
  mkdirSync(screenshotsDir, { recursive: true });
  const store = new Store(path.join(dir, "app.db"));
  openStores.push(store);
  const poster = new MockPoster({ delayMs: 0, ...options.poster });
  const engine = new CampaignEngine(store, poster, {
    delayMinMs: options.delayMinMs ?? 1,
    delayMaxMs: options.delayMaxMs ?? 2,
    imagesDir,
    screenshotsDir,
  });
  return { dir, store, poster, engine };
}

afterEach(() => {
  while (openStores.length > 0) {
    openStores.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function addNamedGroup(store: Store, index: number, name: string) {
  const { group } = store.addGroup(`https://www.facebook.com/groups/group-${index}/`);
  return store.updateGroup(group.id, { name });
}

function makeDraft(store: Store, variants?: { text: string; link: string }[]) {
  return store.createDraft({
    canonicalBody: "Nội dung gốc",
    link: "https://example.com",
    images: [],
    variants: variants ?? [{ text: "Nội dung gốc", link: "https://example.com" }],
  });
}

function targetsFor(store: Store, draftId: number, groups: { id: number; url: string; name: string }[]): RunTarget[] {
  const detail = store.getCampaignDetail(draftId);
  const variantIds = detail.variants.map((variant) => variant.id);
  const chosen = assignVariants(variantIds, groups.map((group) => group.id));
  return groups.map((group, index) => ({
    groupId: group.id,
    groupUrl: group.url,
    groupName: group.name || group.url,
    variantId: chosen[index],
  }));
}

async function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await Bun.sleep(10);
  }
  throw new Error("waitUntil timeout");
}

describe("CampaignEngine", () => {
  test("publishes to all groups, preserves variant adjacency and records statuses", async () => {
    const { store, engine } = createEnv({
      poster: {
        handler: (target) =>
          target.groupName.includes("[pending]")
            ? { status: "pending" }
            : { status: "live" },
      },
    });
    const groups = [
      addNamedGroup(store, 1, "Group A [pending]"),
      addNamedGroup(store, 2, "Group B"),
      addNamedGroup(store, 3, "Group C"),
    ];
    const draft = makeDraft(store, [
      { text: "Bản 1", link: "https://example.com/1" },
      { text: "Bản 2", link: "https://example.com/2" },
    ]);
    engine.startCampaign({
      campaignId: draft.id,
      targets: targetsFor(store, draft.id, groups),
      warnings: [],
    });
    await engine.waitForIdle();

    const detail = store.getCampaignDetail(draft.id);
    expect(detail.status).toBe("completed");
    expect(detail.counts.live).toBe(2);
    expect(detail.counts.pending).toBe(1);
    expect(detail.posts.map((post) => post.status)).toEqual(["pending", "live", "live"]);
    expect(detail.posts[0].variantIndex).not.toBe(detail.posts[1].variantIndex);
    expect(detail.posts[1].variantIndex).not.toBe(detail.posts[2].variantIndex);
    expect(engine.isBusy()).toBe(false);
  });

  test("stops after two consecutive failures and skips remaining groups", async () => {
    const { store, engine } = createEnv();
    const groups = [
      addNamedGroup(store, 1, "Group 1 [fail]"),
      addNamedGroup(store, 2, "Group 2 [fail]"),
      addNamedGroup(store, 3, "Group 3"),
    ];
    const draft = makeDraft(store);
    engine.startCampaign({
      campaignId: draft.id,
      targets: targetsFor(store, draft.id, groups),
      warnings: [],
    });
    await engine.waitForIdle();

    const detail = store.getCampaignDetail(draft.id);
    expect(detail.status).toBe("stopped");
    expect(detail.stopReason).toContain("2 lỗi liên tiếp");
    expect(detail.posts.map((post) => post.status)).toEqual(["failed", "failed", "skipped"]);
    expect(detail.posts[0].error).toContain("Mock failure");
  });

  test("stops immediately on account checkpoint/block", async () => {
    const { store, engine } = createEnv();
    const groups = [
      addNamedGroup(store, 1, "Group [blocked]"),
      addNamedGroup(store, 2, "Group 2"),
    ];
    const draft = makeDraft(store);
    engine.startCampaign({
      campaignId: draft.id,
      targets: targetsFor(store, draft.id, groups),
      warnings: [],
    });
    await engine.waitForIdle();

    const detail = store.getCampaignDetail(draft.id);
    expect(detail.status).toBe("stopped");
    expect(detail.stopReason).toContain("checkpoint");
    expect(detail.posts.map((post) => post.status)).toEqual(["failed", "skipped"]);
  });

  test("pause takes effect before next group and resume completes campaign", async () => {
    const { store, engine } = createEnv({ delayMinMs: 400, delayMaxMs: 400 });
    const groups = [addNamedGroup(store, 1, "Group 1"), addNamedGroup(store, 2, "Group 2")];
    const draft = makeDraft(store);
    engine.startCampaign({
      campaignId: draft.id,
      targets: targetsFor(store, draft.id, groups),
      warnings: [],
    });

    await waitUntil(() => store.getPosts(draft.id)[0]?.status === "live");
    await engine.pause(draft.id);
    expect(store.getCampaignDetail(draft.id).status).toBe("paused");
    const pausedDetail = store.getCampaignDetail(draft.id);
    expect(pausedDetail.posts[1].status).toBe("queued");

    await Bun.sleep(60);
    expect(store.getPosts(draft.id)[1].status).toBe("queued");

    await engine.resume(draft.id);
    await engine.waitForIdle();
    const finalDetail = store.getCampaignDetail(draft.id);
    expect(finalDetail.status).toBe("completed");
    expect(finalDetail.posts.map((post) => post.status)).toEqual(["live", "live"]);
  });

  test("cancel waits for current group then skips the rest", async () => {
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const { store, engine } = createEnv({
      poster: {
        handler: async () => {
          started.resolve();
          await gate.promise;
          return { status: "live" };
        },
      },
    });
    const groups = [
      addNamedGroup(store, 1, "Group 1"),
      addNamedGroup(store, 2, "Group 2"),
    ];
    const draft = makeDraft(store);
    engine.startCampaign({
      campaignId: draft.id,
      targets: targetsFor(store, draft.id, groups),
      warnings: [],
    });

    await started.promise;
    await engine.cancel(draft.id);
    gate.resolve();
    await engine.waitForIdle();

    const detail = store.getCampaignDetail(draft.id);
    expect(detail.status).toBe("cancelled");
    expect(detail.posts.map((post) => post.status)).toEqual(["live", "skipped"]);
    expect(detail.posts[1].error).toContain("Đã hủy");
  });
});
