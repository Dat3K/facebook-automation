import { describe, expect, test } from "bun:test";
import path from "node:path";
import os from "node:os";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createApp } from "../src/server.ts";
import type { CreateAppOptions, AppInstance } from "../src/server.ts";
import { MockPoster } from "../src/poster/mockPoster.ts";
import type { MockPosterOptions } from "../src/poster/mockPoster.ts";
import type {
  BulkAddGroupsResponse,
  CampaignDetailDto,
  CampaignSummaryDto,
  ClusterDto,
  GroupDto,
  GroupImportPreviewDto,
  GroupImportResultDto,
  ImageAssetDto,
  PreviewResponseDto,
  SessionStatusDto,
} from "../shared/types.ts";

interface TestApp {
  app: AppInstance;
  baseUrl: string;
  dataDir: string;
}

async function withApp<T>(
  fn: (ctx: TestApp) => Promise<T>,
  options: CreateAppOptions & { posterOptions?: MockPosterOptions } = {},
): Promise<T> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "fgp-api-"));
  const poster = options.poster ?? new MockPoster({ delayMs: 0, ...options.posterOptions });
  const app = await createApp({
    dataDir,
    poster,
    delayMinMs: 1,
    delayMaxMs: 2,
    port: 0,
    ...options,
  });
  const baseUrl = `http://127.0.0.1:${app.server.port}`;
  try {
    return await fn({ app, baseUrl, dataDir });
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

async function apiJson<T>(
  baseUrl: string,
  pathname: string,
  method = "GET",
  payload?: unknown,
): Promise<{ status: number; data: T }> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: payload !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  const text = await response.text();
  const data = (text ? JSON.parse(text) : null) as T;
  return { status: response.status, data };
}

function waitForSocketOpen(socket: WebSocket): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  socket.addEventListener("open", () => resolve(), { once: true });
  socket.addEventListener("error", () => reject(new Error("WebSocket error")), { once: true });
  return promise;
}

async function waitForServerDown(baseUrl: string, timeoutMs = 2000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`${baseUrl}/api/groups`);
    } catch {
      return true;
    }
    await Bun.sleep(20);
  }
  return false;
}

async function waitForCampaign(
  baseUrl: string,
  id: number,
  timeoutMs = 3000,
): Promise<CampaignDetailDto> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await apiJson<CampaignDetailDto>(baseUrl, `/api/campaigns/${id}`);
    if (["completed", "stopped", "cancelled"].includes(data.status)) return data;
    await Bun.sleep(20);
  }
  throw new Error("campaign did not finish in time");
}

describe("API", () => {
  test("groups CRUD and bulk add normalize and skip invalid URLs", async () => {
    await withApp(async ({ baseUrl }) => {
      const added = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
        text: [
          "https://www.facebook.com/groups/111/",
          "not a url",
          "https://www.facebook.com/groups/222/posts/1",
          "https://www.facebook.com/groups/111/",
        ].join("\n"),
      });
      expect(added.status).toBe(201);
      expect(added.data.added.map((group) => group.url)).toEqual([
        "https://www.facebook.com/groups/111/",
        "https://www.facebook.com/groups/222/",
      ]);
      expect(added.data.skipped).toHaveLength(2);

      const list = await apiJson<GroupDto[]>(baseUrl, "/api/groups");
      expect(list.data).toHaveLength(2);

      const group = list.data.find((item) => item.url.includes("/222/"));
      expect(group).toBeDefined();
      const patched = await apiJson<GroupDto>(
        baseUrl,
        `/api/groups/${group?.id}`,
        "PATCH",
        { name: "Nhóm 222", notes: "Duyệt bài", enabled: false },
      );
      expect(patched.status).toBe(200);
      expect(patched.data.name).toBe("Nhóm 222");
      expect(patched.data.enabled).toBe(false);

      const deleted = await apiJson<{ ok: boolean }>(
        baseUrl,
        `/api/groups/${group?.id}`,
        "DELETE",
      );
      expect(deleted.status).toBe(200);
      const remaining = await apiJson<GroupDto[]>(baseUrl, "/api/groups");
      expect(remaining.data).toHaveLength(1);
    });
  });

  test("uploads, campaign draft, preview, start, soft limit warning and completion", async () => {
    await withApp(async ({ baseUrl, dataDir }) => {
      const form = new FormData();
      form.append("files", new File(["fake-image-bytes"], "photo.png", { type: "image/png" }));
      const uploadResponse = await fetch(`${baseUrl}/api/uploads`, {
        method: "POST",
        body: form,
      });
      expect(uploadResponse.status).toBe(201);
      const uploaded = (await uploadResponse.json()) as {
        files: { filename: string; url: string }[];
      };
      expect(uploaded.files).toHaveLength(1);
      const filename = uploaded.files[0].filename;
      expect(filename.endsWith(".png")).toBe(true);
      expect(existsSync(path.join(dataDir, "images", filename))).toBe(true);

      const imageResponse = await fetch(`${baseUrl}/api/images/${filename}`);
      expect(imageResponse.status).toBe(200);
      expect(await imageResponse.text()).toBe("fake-image-bytes");

      const badForm = new FormData();
      badForm.append("files", new File(["hello"], "note.txt", { type: "text/plain" }));
      const badUpload = await fetch(`${baseUrl}/api/uploads`, {
        method: "POST",
        body: badForm,
      });
      expect(badUpload.status).toBe(400);

      const groupsResponse = await apiJson<BulkAddGroupsResponse>(
        baseUrl,
        "/api/groups",
        "POST",
        {
          urls: [
            "https://www.facebook.com/groups/alpha/",
            "https://www.facebook.com/groups/beta/",
            "https://www.facebook.com/groups/gamma/",
          ],
        },
      );
      const groups = groupsResponse.data.added;
      expect(groups).toHaveLength(3);

      const created = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
        body: "Nội dung gốc",
        link: "https://example.com",
        images: [filename],
        variants: [
          { text: "Bản 1" },
          { text: "Bản 2", link: "" },
        ],
      });
      expect(created.status).toBe(201);
      expect(created.data.status).toBe("draft");
      expect(created.data.variants).toHaveLength(2);
      expect(created.data.images).toEqual([filename]);

      const groupIds = groups.map((group) => group.id);
      const preview = await apiJson<PreviewResponseDto>(
        baseUrl,
        `/api/campaigns/${created.data.id}/preview`,
        "POST",
        { groupIds },
      );
      expect(preview.status).toBe(200);
      expect(preview.data.assignments).toHaveLength(3);
      expect(preview.data.warnings).toEqual([]);
      expect(preview.data.assignments[0].variantIndex).not.toBe(
        preview.data.assignments[1].variantIndex,
      );
      expect(preview.data.assignments[1].variantIndex).not.toBe(
        preview.data.assignments[2].variantIndex,
      );

      await apiJson<GroupDto>(baseUrl, `/api/groups/${groups[0].id}`, "PATCH", {
        enabled: false,
      });
      const disabledPreview = await apiJson<{ error: string }>(
        baseUrl,
        `/api/campaigns/${created.data.id}/preview`,
        "POST",
        { groupIds },
      );
      expect(disabledPreview.status).toBe(400);
      await apiJson<GroupDto>(baseUrl, `/api/groups/${groups[0].id}`, "PATCH", {
        enabled: true,
      });

      const start = await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${created.data.id}/start`,
        "POST",
        { groupIds: [groups[0].id, groups[1].id] },
      );
      expect(start.status).toBe(200);
      expect(start.data.status).toBe("running");
      expect(start.data.posts).toHaveLength(2);

      const finished = await waitForCampaign(baseUrl, created.data.id);
      expect(finished.status).toBe("completed");
      expect(finished.counts.live).toBe(2);
      expect(finished.posts[0].variantIndex).not.toBe(finished.posts[1].variantIndex);

      const secondDraft = await apiJson<CampaignDetailDto>(
        baseUrl,
        "/api/campaigns",
        "POST",
        {
          body: "Nội dung khác",
          variants: [{ text: "Nội dung khác" }],
        },
      );
      const secondPreview = await apiJson<PreviewResponseDto>(
        baseUrl,
        `/api/campaigns/${secondDraft.data.id}/preview`,
        "POST",
        { groupIds: [groups[0].id, groups[1].id] },
      );
      expect(secondPreview.data.warnings.some((warning) => warning.includes("24h"))).toBe(true);
    });
  });

  test("allows campaigns with more than 30 Groups", async () => {
    await withApp(async ({ baseUrl }) => {
      const urls = Array.from(
        { length: 35 },
        (_, index) => `https://www.facebook.com/groups/bulk-${index + 1}/`,
      );
      const added = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
        urls,
      });
      expect(added.status).toBe(201);
      const groupIds = added.data.added.map((group) => group.id);
      expect(groupIds).toHaveLength(35);

      const draft = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
        body: "Nội dung nhiều Group",
        variants: [{ text: "Nội dung nhiều Group" }],
      });
      const preview = await apiJson<PreviewResponseDto>(
        baseUrl,
        `/api/campaigns/${draft.data.id}/preview`,
        "POST",
        { groupIds },
      );
      expect(preview.status).toBe(200);
      expect(preview.data.assignments).toHaveLength(35);
      expect(
        preview.data.warnings.some((warning) => warning.includes("30 Group Post/ngày")),
      ).toBe(true);

      const start = await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${draft.data.id}/start`,
        "POST",
        { groupIds },
      );
      expect(start.status).toBe(200);
      expect(start.data.posts).toHaveLength(35);
      const finished = await waitForCampaign(baseUrl, draft.data.id);
      expect(finished.status).toBe("completed");
      expect(finished.counts.live).toBe(35);
    });
  });

  test("start requires login; session open unlocks it", async () => {
    await withApp(
      async ({ baseUrl }) => {
        const groups = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
          urls: ["https://www.facebook.com/groups/login-test/"],
        });
        const draft = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
          body: "Xin chào",
        });

        const statusBefore = await apiJson<SessionStatusDto>(baseUrl, "/api/session/status");
        expect(statusBefore.data.loggedIn).toBe(false);

        const rejected = await apiJson<{ error: string }>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/start`,
          "POST",
          { groupIds: [groups.data.added[0].id] },
        );
        expect(rejected.status).toBe(400);
        expect(rejected.data.error).toContain("Chưa đăng nhập Facebook");

        const opened = await apiJson<SessionStatusDto>(baseUrl, "/api/session/open", "POST");
        expect(opened.data.loggedIn).toBe(true);

        const started = await apiJson<CampaignDetailDto>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/start`,
          "POST",
          { groupIds: [groups.data.added[0].id] },
        );
        expect(started.status).toBe(200);
        const finished = await waitForCampaign(baseUrl, draft.data.id);
        expect(finished.status).toBe("completed");
      },
      { posterOptions: { delayMs: 0, loggedIn: false } },
    );
  });

  test("pause and resume endpoints work on active campaign", async () => {
    await withApp(
      async ({ baseUrl }) => {
        const groups = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
          urls: [
            "https://www.facebook.com/groups/pause-a/",
            "https://www.facebook.com/groups/pause-b/",
          ],
        });
        const draft = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
          body: "Pause test",
        });
        await apiJson<CampaignDetailDto>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/start`,
          "POST",
          { groupIds: groups.data.added.map((group) => group.id) },
        );

        const deadline = Date.now() + 2000;
        let firstLive = false;
        while (Date.now() < deadline) {
          const current = await apiJson<CampaignDetailDto>(
            baseUrl,
            `/api/campaigns/${draft.data.id}`,
          );
          if (current.data.posts[0]?.status === "live") {
            firstLive = true;
            break;
          }
          await Bun.sleep(20);
        }
        expect(firstLive).toBe(true);

        const paused = await apiJson<CampaignDetailDto>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/pause`,
          "POST",
        );
        expect(paused.status).toBe(200);
        expect(paused.data.status).toBe("paused");

        const resumed = await apiJson<CampaignDetailDto>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/resume`,
          "POST",
        );
        expect(resumed.data.status).toBe("running");

        const finished = await waitForCampaign(baseUrl, draft.data.id);
        expect(finished.status).toBe("completed");
        expect(finished.counts.live).toBe(2);
      },
      { delayMinMs: 400, delayMaxMs: 400 },
    );
  });

  test("retry-failed creates a new campaign with only failed groups", async () => {
    let failGroup = true;
    const poster = new MockPoster({
      delayMs: 0,
      handler: (target) => {
        if (failGroup && /\[fail\]/.test(target.groupName)) {
          throw new Error("force fail");
        }
        return { status: "live" };
      },
    });
    await withApp(
      async ({ baseUrl }) => {
        const groups = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
          urls: [
            "https://www.facebook.com/groups/fail-one/",
            "https://www.facebook.com/groups/ok-two/",
          ],
        });
        const [failGroupEntity, okGroupEntity] = groups.data.added;
        await apiJson<GroupDto>(baseUrl, `/api/groups/${failGroupEntity.id}`, "PATCH", {
          name: "Nhóm [fail]",
        });
        await apiJson<GroupDto>(baseUrl, `/api/groups/${okGroupEntity.id}`, "PATCH", {
          name: "Nhóm OK",
        });

        const draft = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
          body: "Retry test",
        });
        await apiJson<CampaignDetailDto>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/start`,
          "POST",
          { groupIds: [failGroupEntity.id, okGroupEntity.id] },
        );
        const finished = await waitForCampaign(baseUrl, draft.data.id);
        expect(finished.status).toBe("completed");
        expect(finished.counts.failed).toBe(1);
        expect(finished.counts.live).toBe(1);

        failGroup = false;
        const retried = await apiJson<CampaignDetailDto>(
          baseUrl,
          `/api/campaigns/${draft.data.id}/retry-failed`,
          "POST",
        );
        expect(retried.status).toBe(200);
        expect(retried.data.id).not.toBe(draft.data.id);
        expect(retried.data.posts).toHaveLength(1);
        expect(retried.data.posts[0].groupId).toBe(failGroupEntity.id);

        const retriedFinished = await waitForCampaign(baseUrl, retried.data.id);
        expect(retriedFinished.status).toBe("completed");
        expect(retriedFinished.counts.live).toBe(1);

        const list = await apiJson<CampaignSummaryDto[]>(baseUrl, "/api/campaigns");
        expect(list.data).toHaveLength(2);
      },
      { poster },
    );
  });

  test("reuse creates a new draft with the same content, variants and images", async () => {
    await withApp(async ({ baseUrl }) => {
      const uploadForm = new FormData();
      uploadForm.append("files", new File(["image-bytes"], "reuse.png", { type: "image/png" }));
      const uploadResponse = await fetch(`${baseUrl}/api/uploads`, {
        method: "POST",
        body: uploadForm,
      });
      const uploaded = (await uploadResponse.json()) as { files: { filename: string }[] };
      const filename = uploaded.files[0].filename;

      const groups = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
        urls: ["https://www.facebook.com/groups/reuse-one/"],
      });
      const source = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
        body: "Nội dung cũ",
        link: "https://example.com/cu",
        images: [filename],
        variants: [
          { text: "Bản cũ 1", link: "https://example.com/1" },
          { text: "Bản cũ 2", link: "" },
        ],
      });
      await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${source.data.id}/start`,
        "POST",
        { groupIds: [groups.data.added[0].id] },
      );
      const finished = await waitForCampaign(baseUrl, source.data.id);
      expect(finished.status).toBe("completed");

      const reused = await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${source.data.id}/reuse`,
        "POST",
      );
      expect(reused.status).toBe(201);
      expect(reused.data.id).not.toBe(source.data.id);
      expect(reused.data.status).toBe("draft");
      expect(reused.data.canonicalBody).toBe("Nội dung cũ");
      expect(reused.data.link).toBe("https://example.com/cu");
      expect(reused.data.images).toEqual([filename]);
      expect(reused.data.variants.map((variant) => ({ text: variant.text, link: variant.link }))).toEqual([
        { text: "Bản cũ 1", link: "https://example.com/1" },
        { text: "Bản cũ 2", link: "" },
      ]);
      expect(reused.data.posts).toHaveLength(0);

      const sourceAfter = await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${source.data.id}`,
      );
      expect(sourceAfter.data.status).toBe("completed");
      expect(sourceAfter.data.posts).toHaveLength(1);

      const startedReused = await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${reused.data.id}/start`,
        "POST",
        { groupIds: [groups.data.added[0].id] },
      );
      expect(startedReused.status).toBe(200);
      const reusedFinished = await waitForCampaign(baseUrl, reused.data.id);
      expect(reusedFinished.status).toBe("completed");
      expect(reusedFinished.counts.live).toBe(1);
    });
  });

  test("lists uploaded images for the image library", async () => {
    await withApp(async ({ baseUrl, dataDir }) => {
      const empty = await apiJson<ImageAssetDto[]>(baseUrl, "/api/images");
      expect(empty.status).toBe(200);
      expect(empty.data).toEqual([]);

      const uploadForm = new FormData();
      uploadForm.append("files", new File(["png-bytes"], "one.png", { type: "image/png" }));
      uploadForm.append("files", new File(["jpeg-bytes"], "two.jpg", { type: "image/jpeg" }));
      const uploadResponse = await fetch(`${baseUrl}/api/uploads`, {
        method: "POST",
        body: uploadForm,
      });
      expect(uploadResponse.status).toBe(201);
      const uploaded = (await uploadResponse.json()) as { files: { filename: string }[] };

      writeFileSync(path.join(dataDir, "images", "ignore.txt"), "not an image");
      const listed = await apiJson<ImageAssetDto[]>(baseUrl, "/api/images");
      expect(listed.status).toBe(200);
      expect(listed.data.map((item) => item.filename).sort()).toEqual(
        uploaded.files.map((file) => file.filename).sort(),
      );
      for (const asset of listed.data) {
        expect(asset.url).toBe(`/api/images/${encodeURIComponent(asset.filename)}`);
        expect(asset.size).toBeGreaterThan(0);
        expect(Number.isNaN(Date.parse(asset.uploadedAt))).toBe(false);
      }
    });
  });

  test("clusters CRUD, membership validation and cascade on group delete", async () => {
    await withApp(async ({ baseUrl }) => {
      const groupsResponse = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
        urls: [
          "https://www.facebook.com/groups/cluster-a/",
          "https://www.facebook.com/groups/cluster-b/",
          "https://www.facebook.com/groups/cluster-c/",
        ],
      });
      const [groupA, groupB, groupC] = groupsResponse.data.added;
      expect(groupA && groupB && groupC).toBeTruthy();

      const empty = await apiJson<ClusterDto[]>(baseUrl, "/api/clusters");
      expect(empty.status).toBe(200);
      expect(empty.data).toEqual([]);

      const created = await apiJson<ClusterDto>(baseUrl, "/api/clusters", "POST", {
        name: "  Cụm Hà Nội  ",
        groupIds: [groupA.id, groupB.id, groupB.id],
      });
      expect(created.status).toBe(201);
      expect(created.data.name).toBe("Cụm Hà Nội");
      expect(created.data.groupIds).toEqual(
        [groupA.id, groupB.id].sort((a, b) => a - b),
      );
      expect(Number.isNaN(Date.parse(created.data.createdAt))).toBe(false);

      const duplicate = await apiJson<{ error: string }>(baseUrl, "/api/clusters", "POST", {
        name: "cụm hà nội",
      });
      expect(duplicate.status).toBe(409);
      expect(duplicate.data.error).toContain("đã tồn tại");

      const invalidName = await apiJson<{ error: string }>(baseUrl, "/api/clusters", "POST", {
        name: "   ",
      });
      expect(invalidName.status).toBe(400);

      const unknownGroup = await apiJson<{ error: string }>(baseUrl, "/api/clusters", "POST", {
        name: "Cụm lỗi",
        groupIds: [999999],
      });
      expect(unknownGroup.status).toBe(400);
      expect(unknownGroup.data.error).toContain("không tồn tại");

      const emptyCluster = await apiJson<ClusterDto>(baseUrl, "/api/clusters", "POST", {
        name: "Cụm rỗng",
      });
      expect(emptyCluster.status).toBe(201);
      expect(emptyCluster.data.groupIds).toEqual([]);

      const patched = await apiJson<ClusterDto>(
        baseUrl,
        `/api/clusters/${created.data.id}`,
        "PATCH",
        { name: "Cụm Sài Gòn", groupIds: [groupB.id, groupC.id] },
      );
      expect(patched.status).toBe(200);
      expect(patched.data.name).toBe("Cụm Sài Gòn");
      expect(patched.data.groupIds).toEqual(
        [groupB.id, groupC.id].sort((a, b) => a - b),
      );

      const renameOnly = await apiJson<ClusterDto>(
        baseUrl,
        `/api/clusters/${emptyCluster.data.id}`,
        "PATCH",
        { name: "Cụm đổi tên" },
      );
      expect(renameOnly.status).toBe(200);
      expect(renameOnly.data.name).toBe("Cụm đổi tên");
      expect(renameOnly.data.groupIds).toEqual([]);

      const badPatch = await apiJson<{ error: string }>(
        baseUrl,
        `/api/clusters/${created.data.id}`,
        "PATCH",
        { groupIds: [groupA.id, 123456] },
      );
      expect(badPatch.status).toBe(400);

      const duplicateRename = await apiJson<{ error: string }>(
        baseUrl,
        `/api/clusters/${emptyCluster.data.id}`,
        "PATCH",
        { name: "CỤM SÀI GÒN" },
      );
      expect(duplicateRename.status).toBe(409);

      const missingPatch = await apiJson<{ error: string }>(
        baseUrl,
        "/api/clusters/999999",
        "PATCH",
        { name: "Không có" },
      );
      expect(missingPatch.status).toBe(404);

      const deleteGroup = await apiJson<{ ok: boolean }>(
        baseUrl,
        `/api/groups/${groupC.id}`,
        "DELETE",
      );
      expect(deleteGroup.status).toBe(200);
      const afterGroupDelete = await apiJson<ClusterDto[]>(baseUrl, "/api/clusters");
      expect(afterGroupDelete.data).toHaveLength(2);
      const clusterAfter = afterGroupDelete.data.find((item) => item.id === created.data.id);
      expect(clusterAfter?.groupIds).toEqual([groupB.id]);

      const deleted = await apiJson<{ ok: boolean }>(
        baseUrl,
        `/api/clusters/${created.data.id}`,
        "DELETE",
      );
      expect(deleted.status).toBe(200);
      const missingDelete = await apiJson<{ error: string }>(
        baseUrl,
        `/api/clusters/${created.data.id}`,
        "DELETE",
      );
      expect(missingDelete.status).toBe(404);
      const groupsStillThere = await apiJson<GroupDto[]>(baseUrl, "/api/groups");
      expect(
        groupsStillThere.data.map((group) => group.id).sort((a, b) => a - b),
      ).toEqual([groupA.id, groupB.id].sort((a, b) => a - b));
    });
  });

  test("campaign targets enabled groups from a cluster plus individual groups", async () => {
    await withApp(async ({ baseUrl }) => {
      const added = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
        urls: [
          "https://www.facebook.com/groups/target-a/",
          "https://www.facebook.com/groups/target-b/",
          "https://www.facebook.com/groups/target-off/",
          "https://www.facebook.com/groups/target-solo/",
        ],
      });
      const [groupA, groupB, groupOff, groupSolo] = added.data.added;
      await apiJson<GroupDto>(baseUrl, `/api/groups/${groupA.id}`, "PATCH", { name: "Nhóm A" });
      await apiJson<GroupDto>(baseUrl, `/api/groups/${groupB.id}`, "PATCH", { name: "Nhóm B" });
      await apiJson<GroupDto>(baseUrl, `/api/groups/${groupOff.id}`, "PATCH", {
        name: "Nhóm tắt",
        enabled: false,
      });
      await apiJson<GroupDto>(baseUrl, `/api/groups/${groupSolo.id}`, "PATCH", {
        name: "Nhóm lẻ",
      });

      const cluster = await apiJson<ClusterDto>(baseUrl, "/api/clusters", "POST", {
        name: "Cụm chạy",
        groupIds: [groupA.id, groupB.id, groupOff.id],
      });
      expect(cluster.status).toBe(201);

      const [groupsNow, clustersNow] = await Promise.all([
        apiJson<GroupDto[]>(baseUrl, "/api/groups"),
        apiJson<ClusterDto[]>(baseUrl, "/api/clusters"),
      ]);
      const enabledIds = new Set(
        groupsNow.data.filter((group) => group.enabled).map((group) => group.id),
      );
      const clusterIds = clustersNow.data[0].groupIds.filter((id) => enabledIds.has(id));
      expect(clusterIds).toEqual([groupA.id, groupB.id].sort((a, b) => a - b));
      const selectedIds = [...new Set([...clusterIds, groupSolo.id])];

      const draft = await apiJson<CampaignDetailDto>(baseUrl, "/api/campaigns", "POST", {
        body: "Đăng theo cụm",
        variants: [{ text: "Bản 1" }, { text: "Bản 2" }],
      });
      const preview = await apiJson<PreviewResponseDto>(
        baseUrl,
        `/api/campaigns/${draft.data.id}/preview`,
        "POST",
        { groupIds: selectedIds },
      );
      expect(preview.status).toBe(200);
      expect(preview.data.assignments.map((item) => item.groupId).sort((a, b) => a - b)).toEqual(
        selectedIds.slice().sort((a, b) => a - b),
      );

      const started = await apiJson<CampaignDetailDto>(
        baseUrl,
        `/api/campaigns/${draft.data.id}/start`,
        "POST",
        { groupIds: selectedIds },
      );
      expect(started.status).toBe(200);
      const finished = await waitForCampaign(baseUrl, draft.data.id);
      expect(finished.status).toBe("completed");
      expect(finished.counts.live).toBe(3);
      expect(finished.posts.some((post) => post.groupId === groupOff.id)).toBe(false);
    });
  });

  test("exports groups and clusters as UTF-8 BOM semicolon CSV", async () => {
    await withApp(
      async ({ baseUrl }) => {
        const emptyExport = await fetch(`${baseUrl}/api/groups/export`);
        expect(emptyExport.status).toBe(200);
        expect(emptyExport.headers.get("content-type")).toContain("text/csv");
        expect(emptyExport.headers.get("content-disposition")).toContain(
          'attachment; filename="groups-2026-12-21.csv"',
        );
        const emptyBytes = new Uint8Array(await emptyExport.arrayBuffer());
        expect([...emptyBytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
        expect(new TextDecoder().decode(emptyBytes)).toBe("url;name;notes;enabled;clusters\r\n");

        const added = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
          urls: [
            "https://www.facebook.com/groups/111/",
            "https://www.facebook.com/groups/222/",
          ],
        });
        const [groupA, groupB] = added.data.added;
        await apiJson<GroupDto>(baseUrl, `/api/groups/${groupA.id}`, "PATCH", {
          name: "Nhóm A",
          notes: "Ghi chú; có chấm phẩy",
        });
        await apiJson<GroupDto>(baseUrl, `/api/groups/${groupB.id}`, "PATCH", {
          name: "Nhóm B",
          enabled: false,
        });
        await apiJson<ClusterDto>(baseUrl, "/api/clusters", "POST", {
          name: "Cụm 1",
          groupIds: [groupA.id, groupB.id],
        });

        const response = await fetch(`${baseUrl}/api/groups/export`);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-disposition")).toContain(
          'attachment; filename="groups-2026-12-21.csv"',
        );
        const bytes = new Uint8Array(await response.arrayBuffer());
        expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
        expect(new TextDecoder().decode(bytes)).toBe(
          [
            "url;name;notes;enabled;clusters",
            'https://www.facebook.com/groups/111/;Nhóm A;"Ghi chú; có chấm phẩy";1;Cụm 1',
            "https://www.facebook.com/groups/222/;Nhóm B;;0;Cụm 1",
            "",
          ].join("\r\n"),
        );
      },
      { now: () => new Date(2026, 11, 21, 10, 0, 0) },
    );
  });

  test("previews and imports CSV merging groups and unioning clusters without deleting", async () => {
    await withApp(async ({ baseUrl }) => {
      const added = await apiJson<BulkAddGroupsResponse>(baseUrl, "/api/groups", "POST", {
        urls: [
          "https://www.facebook.com/groups/keep/",
          "https://www.facebook.com/groups/update/",
        ],
      });
      const [keepGroup, updateGroup] = added.data.added;
      await apiJson<GroupDto>(baseUrl, `/api/groups/${updateGroup.id}`, "PATCH", {
        name: "Tên cũ",
        notes: "Ghi chú cũ",
        enabled: false,
      });
      const existingCluster = await apiJson<ClusterDto>(baseUrl, "/api/clusters", "POST", {
        name: "Cụm Bắc",
        groupIds: [keepGroup.id, updateGroup.id],
      });

      const csv = [
        "url;name;notes;enabled;clusters",
        "https://www.facebook.com/groups/keep/;;;1;",
        "https://www.facebook.com/groups/update/;Tên mới;;1;Cụm Bắc|Cụm Mới",
        'https://facebook.com/groups/bbb;"Nhóm B; 2";ghi chú B;tắt;Cụm Bắc|Cụm Mới',
        "333;;;có;Cụm Mới",
        "khong-phai-url;Lỗi;;1;Cụm Mới",
      ].join("\n");

      const preview = await apiJson<GroupImportPreviewDto>(
        baseUrl,
        "/api/groups/import/preview",
        "POST",
        { csv },
      );
      expect(preview.status).toBe(200);
      expect(preview.data.rowsRead).toBe(5);
      expect(preview.data.add).toHaveLength(2);
      expect(preview.data.update).toHaveLength(1);
      expect(preview.data.unchanged).toBe(1);
      expect(preview.data.issues).toHaveLength(1);
      expect(preview.data.issues[0].line).toBe(6);
      expect(preview.data.issues[0].reason).toContain("Không phải URL Facebook");
      const updateEntry = preview.data.update[0];
      expect(updateEntry.url).toBe("https://www.facebook.com/groups/update/");
      expect(updateEntry.changedFields).toEqual(["name", "notes", "enabled"]);

      const previewClusters = new Map(
        preview.data.clusters.map((cluster) => [cluster.name, cluster]),
      );
      expect(previewClusters.get("Cụm Bắc")).toEqual({
        name: "Cụm Bắc",
        isNew: false,
        addedMembers: 1,
        totalMembers: 3,
      });
      expect(previewClusters.get("Cụm Mới")).toEqual({
        name: "Cụm Mới",
        isNew: true,
        addedMembers: 3,
        totalMembers: 3,
      });

      const groupsBefore = await apiJson<GroupDto[]>(baseUrl, "/api/groups");
      expect(groupsBefore.data).toHaveLength(2);
      expect(groupsBefore.data.some((group) => group.name === "Tên cũ")).toBe(true);

      const applied = await apiJson<GroupImportResultDto>(
        baseUrl,
        "/api/groups/import",
        "POST",
        { csv },
      );
      expect(applied.status).toBe(200);
      expect(applied.data).toMatchObject({
        addedGroups: 2,
        updatedGroups: 1,
        unchangedGroups: 1,
        createdClusters: 1,
        updatedClusters: 1,
        addedClusterMembers: 4,
      });
      expect(applied.data.issues).toHaveLength(1);

      const groups = await apiJson<GroupDto[]>(baseUrl, "/api/groups");
      const byUrl = new Map(groups.data.map((group) => [group.url, group]));
      expect(byUrl.size).toBe(4);
      expect(byUrl.get("https://www.facebook.com/groups/update/")).toMatchObject({
        name: "Tên mới",
        notes: "",
        enabled: true,
      });
      const bGroup = byUrl.get("https://www.facebook.com/groups/bbb/");
      expect(bGroup).toMatchObject({
        name: "Nhóm B; 2",
        notes: "ghi chú B",
        enabled: false,
      });
      const numericGroup = byUrl.get("https://www.facebook.com/groups/333/");
      expect(numericGroup).toMatchObject({ name: "", notes: "", enabled: true });

      const clusters = await apiJson<ClusterDto[]>(baseUrl, "/api/clusters");
      const byClusterName = new Map(clusters.data.map((cluster) => [cluster.name, cluster]));
      expect(byClusterName.get("Cụm Bắc")?.id).toBe(existingCluster.data.id);
      expect(byClusterName.get("Cụm Bắc")?.groupIds.slice().sort((a, b) => a - b)).toEqual(
        [keepGroup.id, updateGroup.id, bGroup!.id].sort((a, b) => a - b),
      );
      expect(byClusterName.get("Cụm Mới")?.groupIds.slice().sort((a, b) => a - b)).toEqual(
        [updateGroup.id, bGroup!.id, numericGroup!.id].sort((a, b) => a - b),
      );

      const missingUrl = await apiJson<{ error: string }>(
        baseUrl,
        "/api/groups/import/preview",
        "POST",
        { csv: "name;notes\nA;B" },
      );
      expect(missingUrl.status).toBe(400);
      expect(missingUrl.data.error).toContain("url");
      const empty = await apiJson<{ error: string }>(baseUrl, "/api/groups/import", "POST", {
        csv: "",
      });
      expect(empty.status).toBe(400);
    });
  });

  test("shuts down after the last UI tab closes and tolerates reload reconnects", async () => {
    await withApp(
      async ({ baseUrl }) => {
        expect((await fetch(`${baseUrl}/api/groups`)).status).toBe(200);
        const socketUrl = `${baseUrl.replace(/^http/, "ws")}/api/ui-socket`;

        const firstTab = new WebSocket(socketUrl);
        await waitForSocketOpen(firstTab);
        firstTab.close();

        const reloadedTab = new WebSocket(socketUrl);
        await waitForSocketOpen(reloadedTab);
        // Real clock delay is intentional: native WebSocket close events and the
        // server's disconnect timer cannot be driven by fake timers; this waits
        // past the grace period to prove the old close timer was cancelled.
        await Bun.sleep(250);
        expect((await fetch(`${baseUrl}/api/groups`)).status).toBe(200);

        reloadedTab.close();
        expect(await waitForServerDown(baseUrl)).toBe(true);
      },
      { uiCloseGraceMs: 120 },
    );
  });

  test("serves built UI and returns JSON errors", async () => {
    await withApp(async ({ baseUrl }) => {
      const index = await fetch(`${baseUrl}/`);
      expect(index.status).toBe(200);
      expect(index.headers.get("content-type")).toContain("text/html");
      expect(await index.text()).toContain('<div id="root"></div>');

      const missing = await apiJson<{ error: string }>(baseUrl, "/api/unknown");
      expect(missing.status).toBe(404);
      expect(missing.data.error).toContain("Không tìm thấy API");
    });
  });
});
