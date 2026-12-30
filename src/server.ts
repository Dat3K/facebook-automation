import path from "node:path";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { Server } from "bun";
import { APP_NAME, APP_VERSION, UPDATE_MANIFEST_URL, UPDATE_PUBLIC_KEY } from "./appConfig.ts";
import { CampaignEngine } from "./engine.ts";
import { AppError, ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import { ensureDataDirs, isBunRuntime, resolveDataDir, resolveUiDir } from "./paths.ts";
import type { DataDirs } from "./paths.ts";
import { MockPoster } from "./poster/mockPoster.ts";
import { FacebookPoster } from "./poster/facebookPoster.ts";
import type { GroupPoster } from "./poster/types.ts";
import { assignVariants } from "./core/variants.ts";
import { computeSoftLimitWarnings, startOfLocalDayIso } from "./core/limits.ts";
import { composeFinalText } from "./core/text.ts";
import { formatGroupsCsv, parseGroupsCsv } from "./core/groupCsv.ts";
import { displayGroupName, normalizeGroupUrl } from "./core/urls.ts";
import { Store } from "./store.ts";
import type { ClusterPatch, DraftInput, GroupPatch, RunTarget } from "./store.ts";
import { UpdateManager, type UpdateManagerInput } from "./update.ts";
import type {
  AutomationMode,
  BulkAddGroupsResponse,
  CampaignDetailDto,
  CampaignStatus,
  ClusterDto,
  GroupDto,
  ImageAssetDto,
  PreviewAssignmentDto,
  PreviewResponseDto,
  UpdateState,
  UpdateStateDto,
  UploadedFileDto,
} from "../shared/types.ts";

export interface CreateAppOptions {
  dataDir?: string;
  automationMode?: AutomationMode;
  poster?: GroupPoster;
  delayMinMs?: number;
  delayMaxMs?: number;
  mockDelayMs?: number;
  port?: number;
  uiDir?: string;
  exitProcessOnShutdown?: boolean;
  uiCloseGraceMs?: number;
  rng?: () => number;
  now?: () => Date;
  update?: UpdateManagerInput;
}

export interface AppInstance {
  server: Server<undefined>;
  store: Store;
  engine: CampaignEngine;
  poster: GroupPoster;
  update: UpdateManager;
  dataDir: string;
  dirs: DataDirs;
  close: () => Promise<void>;
}

interface AppContext {
  store: Store;
  engine: CampaignEngine;
  poster: GroupPoster;
  update: UpdateManager;
  dirs: DataDirs;
  uiDir: string;
  startLock: boolean;
  close: () => Promise<void>;
  exitProcessOnShutdown: boolean;
  now?: () => Date;
}

const CAMPAIGN_STATUSES: CampaignStatus[] = [
  "draft",
  "running",
  "paused",
  "completed",
  "stopped",
  "cancelled",
];

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function contentTypeFor(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function localDateStamp(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toRecord(value: object): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) record[key] = entryValue;
  return record;
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError("Dữ liệu JSON không hợp lệ");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ValidationError("Dữ liệu gửi lên phải là object JSON");
  }
  return toRecord(parsed);
}

function parseIdSegment(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError("ID không hợp lệ");
  return id;
}

function parseGroupIds(value: unknown): number[] {
  if (!Array.isArray(value)) throw new ValidationError("Thiếu danh sách Group");
  const ids: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item) || item <= 0) {
      throw new ValidationError("ID Group không hợp lệ");
    }
    if (!ids.includes(item)) ids.push(item);
  }
  if (ids.length < 1) throw new ValidationError("Hãy chọn ít nhất 1 Group");
  return ids;
}

function parseClusterName(value: unknown): string {
  if (typeof value !== "string") throw new ValidationError("Tên cụm phải là chuỗi");
  const name = value.trim();
  if (name.length === 0) throw new ValidationError("Tên cụm không được để trống");
  if (name.length > 80) throw new ValidationError("Tên cụm tối đa 80 ký tự");
  return name;
}

function parseClusterGroupIds(value: unknown): number[] {
  if (!Array.isArray(value)) throw new ValidationError("Danh sách Group của cụm không hợp lệ");
  const ids: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item) || item <= 0) {
      throw new ValidationError("ID Group không hợp lệ");
    }
    if (!ids.includes(item)) ids.push(item);
  }
  return ids;
}

function validateClusterGroupIds(store: Store, groupIds: number[]): void {
  if (groupIds.length === 0) return;
  if (store.getGroupsByIds(groupIds).length !== groupIds.length) {
    throw new ValidationError("Có Group không tồn tại trong danh sách");
  }
}

function parseDraftInput(record: Record<string, unknown>, dirs: DataDirs): DraftInput {
  if (typeof record.body !== "string") {
    throw new ValidationError("Thiếu nội dung gốc (body)");
  }
  const canonicalBody = record.body.trim();
  const link = typeof record.link === "string" ? record.link.trim() : "";

  const images: string[] = [];
  if (record.images !== undefined) {
    if (!Array.isArray(record.images)) throw new ValidationError("Danh sách ảnh không hợp lệ");
    for (const item of record.images) {
      if (typeof item !== "string") throw new ValidationError("Tên file ảnh không hợp lệ");
      const name = item.trim();
      if (!/^[A-Za-z0-9._-]+$/.test(name)) {
        throw new ValidationError(`Tên file ảnh không hợp lệ: ${item}`);
      }
      if (!existsSync(path.join(dirs.imagesDir, name))) {
        throw new ValidationError(`Ảnh không tồn tại: ${name}`);
      }
      if (!images.includes(name)) images.push(name);
    }
  }

  const variants: { text: string; link: string }[] = [];
  if (record.variants !== undefined) {
    if (!Array.isArray(record.variants)) {
      throw new ValidationError("Danh sách Variant không hợp lệ");
    }
    for (const item of record.variants) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        throw new ValidationError("Variant không hợp lệ");
      }
      const variantRecord = toRecord(item);
      if (typeof variantRecord.text !== "string") {
        throw new ValidationError("Nội dung Variant phải là chuỗi");
      }
      const variantText = variantRecord.text.trim();
      const variantLink =
        typeof variantRecord.link === "string"
          ? variantRecord.link.trim()
          : variantRecord.link === null || variantRecord.link === undefined
            ? link
            : "";
      variants.push({ text: variantText, link: variantLink });
    }
  }
  if (variants.length === 0) variants.push({ text: canonicalBody, link });
  if (variants.length > 20) throw new ValidationError("Tối đa 20 Variant mỗi campaign");

  const hasContent =
    variants.some((variant) => variant.text.length > 0 || variant.link.length > 0) ||
    images.length > 0;
  if (!hasContent) throw new ValidationError("Cần nhập nội dung hoặc chọn ít nhất 1 ảnh");

  return { canonicalBody, link, images, variants };
}

function resolveGroups(store: Store, groupIds: number[]): GroupDto[] {
  const groups = store.getGroupsByIds(groupIds);
  if (groups.length !== groupIds.length) {
    throw new ValidationError("Có Group không tồn tại trong danh sách");
  }
  for (const group of groups) {
    if (!group.enabled) {
      throw new ValidationError(`Group "${displayGroupName(group)}" đang tắt`);
    }
  }
  return groups;
}

function buildPlan(
  campaign: CampaignDetailDto,
  groups: GroupDto[],
  store: Store,
  now: Date,
): { assignments: PreviewAssignmentDto[]; warnings: string[]; targets: RunTarget[] } {
  const variantIds = campaign.variants.map((variant) => variant.id);
  const chosenIds = assignVariants(variantIds, groups.map((group) => group.id));
  const variantById = new Map(
    campaign.variants.map((variant, index) => [
      variant.id,
      { variant, index: index + 1 },
    ]),
  );

  const assignments: PreviewAssignmentDto[] = [];
  const targets: RunTarget[] = [];

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const chosen = variantById.get(chosenIds[i]);
    if (!chosen) throw new Error("Không gán được Variant cho Group");
    const finalText = composeFinalText(chosen.variant.text, chosen.variant.link);
    assignments.push({
      groupId: group.id,
      groupName: displayGroupName(group),
      groupUrl: group.url,
      variantId: chosen.variant.id,
      variantIndex: chosen.index,
      textPreview: finalText.replace(/\s+/g, " ").slice(0, 160),
      link: chosen.variant.link,
    });
    targets.push({
      groupId: group.id,
      groupUrl: group.url,
      groupName: displayGroupName(group),
      variantId: chosen.variant.id,
    });
  }

  const warnings = computeSoftLimitWarnings({
    groups: groups.map((group) => ({ id: group.id, name: group.name, url: group.url })),
    existingTodayCount: store.countAttemptedSince(startOfLocalDayIso(now)),
    lastPostByGroup: store.getLastAttemptByGroup(groups.map((group) => group.id)),
    now,
  });

  return { assignments, warnings, targets };
}

function campaignDetailResponse(ctx: AppContext, campaignId: number, status = 200): Response {
  const detail = ctx.store.getCampaignDetail(campaignId);
  const payload: CampaignDetailDto = {
    ...detail,
    runtime: ctx.engine.getRuntime(campaignId),
  };
  return Response.json(payload, { status });
}

async function withStartLock<T>(ctx: AppContext, action: () => Promise<T>): Promise<T> {
  if (ctx.startLock) {
    throw new ConflictError("Đang xử lý một yêu cầu bắt đầu campaign khác");
  }
  ctx.startLock = true;
  try {
    return await action();
  } finally {
    ctx.startLock = false;
  }
}

function ensureNoActiveCampaign(ctx: AppContext): void {
  if (ctx.engine.isBusy() || ctx.store.hasActiveCampaign()) {
    throw new ConflictError(
      "Có campaign đang chạy hoặc tạm dừng. Hãy hoàn tất hoặc hủy trước khi bắt đầu campaign mới.",
    );
  }
}

const IMAGE_FILE_EXTENSIONS: Record<string, true> = {
  ".jpg": true,
  ".jpeg": true,
  ".png": true,
  ".webp": true,
  ".gif": true,
};

function listImages(imagesDir: string): ImageAssetDto[] {
  const assets: ImageAssetDto[] = [];
  for (const entry of readdirSync(imagesDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const filename = entry.name;
    if (!/^[A-Za-z0-9._-]+$/.test(filename)) continue;
    if (!Object.hasOwn(IMAGE_FILE_EXTENSIONS, path.extname(filename).toLowerCase())) continue;
    try {
      const stat = statSync(path.join(imagesDir, filename));
      assets.push({
        filename,
        url: `/api/images/${encodeURIComponent(filename)}`,
        size: stat.size,
        uploadedAt: stat.mtime.toISOString(),
      });
    } catch {
      // File may disappear between readdir and stat; skip it.
    }
  }
  return assets.sort(
    (a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || b.filename.localeCompare(a.filename),
  );
}

function imageExtension(file: File): string | null {
  const type = file.type.toLowerCase();
  const byType: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
  };
  if (byType[type]) return byType[type];
  const ext = path.extname(file.name).toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)) {
    return ext === ".jpeg" ? ".jpg" : ext;
  }
  return null;
}

async function handleUpload(req: Request, ctx: AppContext): Promise<Response> {
  const form = await req.formData();
  const entries = [...form.getAll("files"), ...form.getAll("file")];
  const files: UploadedFileDto[] = [];

  for (const entry of entries) {
    if (!(entry instanceof File)) continue;
    const ext = imageExtension(entry);
    if (!ext) {
      throw new ValidationError(`File không phải ảnh hợp lệ: ${entry.name || "không tên"}`);
    }
    if (entry.size > 25 * 1024 * 1024) {
      throw new ValidationError(`Ảnh quá lớn (tối đa 25MB): ${entry.name || "không tên"}`);
    }
    const filename = `${randomUUID()}${ext}`;
    await Bun.write(path.join(ctx.dirs.imagesDir, filename), entry);
    files.push({ filename, url: `/api/images/${encodeURIComponent(filename)}` });
  }

  if (files.length === 0) throw new ValidationError("Chưa có file ảnh nào được gửi lên");
  return Response.json({ files }, { status: 201 });
}

function serveFile(directory: string, filename: string): Response {
  if (!/^[A-Za-z0-9._-]+$/.test(filename)) throw new NotFoundError("File không hợp lệ");
  const filePath = path.join(directory, filename);
  if (!existsSync(filePath)) throw new NotFoundError(`Không tìm thấy file: ${filename}`);
  return new Response(Bun.file(filePath), {
    headers: {
      "Content-Type": contentTypeFor(filePath),
      "Cache-Control": "private, max-age=3600",
    },
  });
}

function serveStatic(ctx: AppContext, pathname: string): Response {
  const indexFile = path.join(ctx.uiDir, "index.html");
  if (pathname === "/" || pathname === "/index.html") {
    if (!existsSync(indexFile)) {
      return new Response("UI chưa được build. Hãy chạy: bun run build:ui", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    return new Response(Bun.file(indexFile), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  if (pathname.startsWith("/assets/")) {
    const rawName = pathname.slice("/assets/".length);
    let name: string;
    try {
      name = decodeURIComponent(rawName);
    } catch {
      return new Response("Not Found", { status: 404 });
    }
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      return new Response("Not Found", { status: 404 });
    }
    const assetPath = path.join(ctx.uiDir, "assets", name);
    if (!existsSync(assetPath)) return new Response("Not Found", { status: 404 });
    return new Response(Bun.file(assetPath), {
      headers: { "Content-Type": contentTypeFor(assetPath) },
    });
  }

  if (existsSync(indexFile)) {
    return new Response(Bun.file(indexFile), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
  return new Response("Not Found", { status: 404 });
}

function toUpdateDto(update: UpdateManager, engine: CampaignEngine, state?: UpdateState): UpdateStateDto {
  return {
    ...(state ?? update.getState()),
    campaignBusy: engine.isBusy(),
  };
}

async function handleApi(req: Request, url: URL, ctx: AppContext): Promise<Response> {
  const method = req.method.toUpperCase();
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/health") {
    return Response.json({ ok: true, app: APP_NAME, version: APP_VERSION });
  }

  if (method === "GET" && pathname === "/api/update") {
    return Response.json(toUpdateDto(ctx.update, ctx.engine));
  }

  if (method === "POST" && pathname === "/api/update/check") {
    const state = await ctx.update.check();
    return Response.json(toUpdateDto(ctx.update, ctx.engine, state));
  }

  if (method === "POST" && pathname === "/api/update/download") {
    const state = ctx.update.startDownload();
    return Response.json(toUpdateDto(ctx.update, ctx.engine, state));
  }

  if (method === "POST" && pathname === "/api/update/install") {
    const record = await readJsonBody(req);
    if (record.confirmed !== true) throw new ValidationError("Cần xác nhận cập nhật.");
    if (ctx.engine.isBusy()) {
      throw new ConflictError(
        "Có campaign đang chạy hoặc tạm dừng. Hãy hoàn tất hoặc hủy campaign trước khi cập nhật.",
      );
    }
    const state = await ctx.update.startInstall();
    const response = Response.json(toUpdateDto(ctx.update, ctx.engine, state));
    setTimeout(() => {
      void ctx.close().finally(() => {
        if (ctx.exitProcessOnShutdown) process.exit(0);
      });
    }, 300);
    return response;
  }

  if (method === "GET" && pathname === "/api/groups") {
    return Response.json(ctx.store.listGroups());
  }

  if (method === "POST" && pathname === "/api/groups") {
    const record = await readJsonBody(req);
    const inputs: string[] = [];
    if (typeof record.text === "string") {
      for (const line of record.text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) inputs.push(trimmed);
      }
    }
    if (Array.isArray(record.urls)) {
      for (const item of record.urls) {
        if (typeof item === "string" && item.trim()) inputs.push(item.trim());
      }
    }
    if (inputs.length === 0) throw new ValidationError("Chưa nhập URL Group nào");
    if (inputs.length > 500) throw new ValidationError("Tối đa 500 URL mỗi lần");

    const added: GroupDto[] = [];
    const skipped: BulkAddGroupsResponse["skipped"] = [];
    for (const input of inputs) {
      try {
        const normalized = normalizeGroupUrl(input);
        const result = ctx.store.addGroup(normalized);
        if (result.inserted) added.push(result.group);
        else skipped.push({ input, reason: "URL đã có trong danh sách" });
      } catch (error) {
        if (error instanceof ValidationError) {
          skipped.push({ input, reason: error.message });
        } else {
          throw error;
        }
      }
    }
    const body: BulkAddGroupsResponse = { added, skipped };
    return Response.json(body, { status: 201 });
  }

  if (method === "GET" && pathname === "/api/groups/export") {
    const csv = formatGroupsCsv(ctx.store.listGroups(), ctx.store.listClusters());
    const now = ctx.now ? ctx.now() : new Date();
    const filename = `groups-${localDateStamp(now)}.csv`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (
    method === "POST" &&
    (pathname === "/api/groups/import/preview" || pathname === "/api/groups/import")
  ) {
    const record = await readJsonBody(req);
    if (typeof record.csv !== "string") throw new ValidationError("Thiếu nội dung CSV");
    const parsed = parseGroupsCsv(record.csv);
    if (pathname === "/api/groups/import/preview") {
      return Response.json(ctx.store.previewGroupImport(parsed));
    }
    return Response.json(ctx.store.applyGroupImport(parsed));
  }

  let match = pathname.match(/^\/api\/groups\/(\d+)$/);
  if (match) {
    const groupId = parseIdSegment(match[1]);
    if (method === "PATCH") {
      const record = await readJsonBody(req);
      const patch: GroupPatch = {};
      if ("name" in record) {
        if (typeof record.name !== "string") {
          throw new ValidationError("Tên Group phải là chuỗi");
        }
        patch.name = record.name.trim();
      }
      if ("notes" in record) {
        if (typeof record.notes !== "string") {
          throw new ValidationError("Ghi chú phải là chuỗi");
        }
        patch.notes = record.notes.trim();
      }
      if ("enabled" in record) {
        if (typeof record.enabled !== "boolean") {
          throw new ValidationError("Trạng thái bật/tắt phải là boolean");
        }
        patch.enabled = record.enabled;
      }
      return Response.json(ctx.store.updateGroup(groupId, patch));
    }
    if (method === "DELETE") {
      const deleted = ctx.store.deleteGroup(groupId);
      if (!deleted) throw new NotFoundError(`Không tìm thấy Group #${groupId}`);
      return Response.json({ ok: true });
    }
  }

  if (method === "GET" && pathname === "/api/clusters") {
    return Response.json(ctx.store.listClusters());
  }

  if (method === "POST" && pathname === "/api/clusters") {
    const record = await readJsonBody(req);
    const name = parseClusterName(record.name);
    const groupIds = "groupIds" in record ? parseClusterGroupIds(record.groupIds) : [];
    validateClusterGroupIds(ctx.store, groupIds);
    const cluster: ClusterDto = ctx.store.createCluster(name, groupIds);
    return Response.json(cluster, { status: 201 });
  }

  match = pathname.match(/^\/api\/clusters\/(\d+)$/);
  if (match) {
    const clusterId = parseIdSegment(match[1]);
    if (method === "PATCH") {
      const record = await readJsonBody(req);
      const patch: ClusterPatch = {};
      if ("name" in record) patch.name = parseClusterName(record.name);
      if ("groupIds" in record) {
        const groupIds = parseClusterGroupIds(record.groupIds);
        validateClusterGroupIds(ctx.store, groupIds);
        patch.groupIds = groupIds;
      }
      if (patch.name === undefined && patch.groupIds === undefined) {
        throw new ValidationError("Không có thông tin cụm để cập nhật");
      }
      return Response.json(ctx.store.updateCluster(clusterId, patch));
    }
    if (method === "DELETE") {
      const deleted = ctx.store.deleteCluster(clusterId);
      if (!deleted) throw new NotFoundError(`Không tìm thấy cụm #${clusterId}`);
      return Response.json({ ok: true });
    }
  }

  if (method === "POST" && pathname === "/api/uploads") {
    return handleUpload(req, ctx);
  }

  if (method === "GET" && pathname === "/api/images") {
    return Response.json(listImages(ctx.dirs.imagesDir));
  }

  match = pathname.match(/^\/api\/images\/([^/]+)$/);
  if (match && method === "GET") {
    return serveFile(ctx.dirs.imagesDir, decodeURIComponent(match[1]));
  }

  match = pathname.match(/^\/api\/screenshots\/([^/]+)$/);
  if (match && method === "GET") {
    return serveFile(ctx.dirs.screenshotsDir, decodeURIComponent(match[1]));
  }

  if (method === "POST" && pathname === "/api/campaigns") {
    const record = await readJsonBody(req);
    const input = parseDraftInput(record, ctx.dirs);
    const draft = ctx.store.createDraft(input);
    return Response.json(draft, { status: 201 });
  }

  if (method === "GET" && pathname === "/api/campaigns") {
    const statusParam = url.searchParams.get("status");
    if (statusParam) {
      if (!CAMPAIGN_STATUSES.includes(statusParam as CampaignStatus)) {
        throw new ValidationError("Trạng thái campaign không hợp lệ");
      }
      return Response.json(ctx.store.listCampaigns(statusParam as CampaignStatus));
    }
    return Response.json(ctx.store.listCampaigns());
  }

  match = pathname.match(/^\/api\/campaigns\/(\d+)$/);
  if (match) {
    const campaignId = parseIdSegment(match[1]);
    if (method === "GET") {
      return campaignDetailResponse(ctx, campaignId);
    }
    if (method === "PUT") {
      const record = await readJsonBody(req);
      const input = parseDraftInput(record, ctx.dirs);
      return Response.json(ctx.store.updateDraft(campaignId, input));
    }
  }

  match = pathname.match(/^\/api\/campaigns\/(\d+)\/preview$/);
  if (match && method === "POST") {
    const campaignId = parseIdSegment(match[1]);
    const record = await readJsonBody(req);
    const groupIds = parseGroupIds(record.groupIds);
    const campaign = ctx.store.getCampaignDetail(campaignId);
    if (campaign.status !== "draft") {
      throw new ConflictError("Chỉ xem trước được campaign đang ở trạng thái nháp");
    }
    const groups = resolveGroups(ctx.store, groupIds);
    const plan = buildPlan(campaign, groups, ctx.store, ctx.now ? ctx.now() : new Date());
    const response: PreviewResponseDto = {
      assignments: plan.assignments,
      warnings: plan.warnings,
    };
    return Response.json(response);
  }

  match = pathname.match(/^\/api\/campaigns\/(\d+)\/start$/);
  if (match && method === "POST") {
    const campaignId = parseIdSegment(match[1]);
    const record = await readJsonBody(req);
    const groupIds = parseGroupIds(record.groupIds);
    return withStartLock(ctx, async () => {
      ensureNoActiveCampaign(ctx);
      const campaign = ctx.store.getCampaignDetail(campaignId);
      if (campaign.status !== "draft") {
        throw new ConflictError("Campaign không còn ở trạng thái nháp");
      }
      const groups = resolveGroups(ctx.store, groupIds);
      const plan = buildPlan(campaign, groups, ctx.store, ctx.now ? ctx.now() : new Date());
      const loggedIn = await ctx.poster.ensureLoggedIn();
      if (!loggedIn) {
        throw new ValidationError(
          "Chưa đăng nhập Facebook. Hãy đăng nhập trong cửa sổ Chrome/Edge vừa mở rồi bấm Bắt đầu lại.",
        );
      }
      ensureNoActiveCampaign(ctx);
      ctx.engine.startCampaign({
        campaignId,
        targets: plan.targets,
        warnings: plan.warnings,
      });
      return campaignDetailResponse(ctx, campaignId);
    });
  }

  match = pathname.match(/^\/api\/campaigns\/(\d+)\/(pause|resume|cancel)$/);
  if (match && method === "POST") {
    const campaignId = parseIdSegment(match[1]);
    const action = match[2];
    if (action === "pause") await ctx.engine.pause(campaignId);
    else if (action === "resume") await ctx.engine.resume(campaignId);
    else await ctx.engine.cancel(campaignId);
    return campaignDetailResponse(ctx, campaignId);
  }

  match = pathname.match(/^\/api\/campaigns\/(\d+)\/retry-failed$/);
  if (match && method === "POST") {
    const sourceId = parseIdSegment(match[1]);
    return withStartLock(ctx, async () => {
      ensureNoActiveCampaign(ctx);
      const source = ctx.store.getCampaignDetail(sourceId);
      const failedPosts = source.posts.filter((post) => post.status === "failed");
      if (failedPosts.length === 0) {
        throw new ValidationError("Campaign không có Group Post nào bị lỗi để thử lại");
      }
      const loggedIn = await ctx.poster.ensureLoggedIn();
      if (!loggedIn) {
        throw new ValidationError(
          "Chưa đăng nhập Facebook. Hãy đăng nhập trong cửa sổ Chrome/Edge vừa mở rồi thử lại.",
        );
      }
      ensureNoActiveCampaign(ctx);

      const retryDraft = ctx.store.createDraft({
        canonicalBody: source.canonicalBody,
        link: source.link,
        images: source.images,
        variants: source.variants.map((variant) => ({
          text: variant.text,
          link: variant.link,
        })),
      });
      const variantIdMap = new Map<number, number>();
      source.variants.forEach((variant, index) => {
        const newVariant = retryDraft.variants[index];
        if (newVariant) variantIdMap.set(variant.id, newVariant.id);
      });
      const fallbackVariant = retryDraft.variants[0];
      if (!fallbackVariant) throw new Error("Không tạo được Variant cho campaign thử lại");

      const targets: RunTarget[] = failedPosts.map((post) => ({
        groupId: post.groupId,
        groupUrl: post.groupUrl,
        groupName: post.groupName,
        variantId: variantIdMap.get(post.variantId) ?? fallbackVariant.id,
      }));

      const now = ctx.now ? ctx.now() : new Date();
      const softGroups = failedPosts.map((post, index) => ({
        id: post.groupId ?? -(index + 1),
        name: post.groupName,
        url: post.groupUrl,
      }));
      const numericGroupIds = failedPosts
        .map((post) => post.groupId)
        .filter((value): value is number => value !== null);
      const warnings = computeSoftLimitWarnings({
        groups: softGroups,
        existingTodayCount: ctx.store.countAttemptedSince(startOfLocalDayIso(now)),
        lastPostByGroup: ctx.store.getLastAttemptByGroup(numericGroupIds),
        now,
      });

      ctx.engine.startCampaign({
        campaignId: retryDraft.id,
        targets,
        warnings,
      });
      return campaignDetailResponse(ctx, retryDraft.id);
    });
  }

  match = pathname.match(/^\/api\/campaigns\/(\d+)\/reuse$/);
  if (match && method === "POST") {
    const sourceId = parseIdSegment(match[1]);
    const source = ctx.store.getCampaignDetail(sourceId);
    const missingImage = source.images.find(
      (filename) => !existsSync(path.join(ctx.dirs.imagesDir, filename)),
    );
    if (missingImage) {
      throw new ValidationError(
        `Không thể dùng lại vì thiếu ảnh trong data/images: ${missingImage}`,
      );
    }
    const draft = ctx.store.createDraft({
      canonicalBody: source.canonicalBody,
      link: source.link,
      images: source.images,
      variants: source.variants.map((variant) => ({ text: variant.text, link: variant.link })),
    });
    return Response.json(draft, { status: 201 });
  }

  if (method === "GET" && pathname === "/api/session/status") {
    return Response.json(await ctx.poster.getSessionStatus());
  }

  if (method === "POST" && pathname === "/api/session/open") {
    await ctx.poster.openLogin();
    return Response.json(await ctx.poster.getSessionStatus());
  }

  if (method === "POST" && pathname === "/api/shutdown") {
    setTimeout(() => {
      void ctx.close().finally(() => {
        if (ctx.exitProcessOnShutdown) process.exit(0);
      });
    }, 80);
    return Response.json({ ok: true });
  }

  throw new NotFoundError(`Không tìm thấy API: ${method} ${pathname}`);
}

function errorToResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ValidationError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof NotFoundError) {
    return Response.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof ConflictError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  const message = error instanceof Error ? error.message : "Lỗi không xác định";
  console.error("[server error]", error);
  return Response.json({ error: message }, { status: 500 });
}

export async function createApp(options: CreateAppOptions = {}): Promise<AppInstance> {
  const dataDir = resolveDataDir(options.dataDir);
  const dirs = ensureDataDirs(dataDir);
  const store = new Store(path.join(dataDir, "app.db"));
  store.recoverStaleCampaigns(new Date().toISOString());

  const mode: AutomationMode =
    options.automationMode ?? (options.poster ? options.poster.mode : "real");
  const mockDelayMs = options.mockDelayMs ?? readEnvMs("FB_MOCK_DELAY_MS", 80);
  const poster =
    options.poster ??
    (mode === "mock"
      ? new MockPoster({ delayMs: mockDelayMs })
      : new FacebookPoster({ chromeProfileDir: dirs.chromeProfileDir }));

  const engine = new CampaignEngine(store, poster, {
    delayMinMs: options.delayMinMs ?? readEnvMs("FB_DELAY_MIN_MS", 30_000),
    delayMaxMs: options.delayMaxMs ?? readEnvMs("FB_DELAY_MAX_MS", 60_000),
    imagesDir: dirs.imagesDir,
    screenshotsDir: dirs.screenshotsDir,
    rng: options.rng,
    now: options.now,
  });

  const updateInput = options.update ?? {};
  const update = new UpdateManager({
    dataDir,
    currentVersion: updateInput.currentVersion ?? APP_VERSION,
    manifestUrl: updateInput.manifestUrl !== undefined ? updateInput.manifestUrl : UPDATE_MANIFEST_URL,
    publicKey: updateInput.publicKey !== undefined ? updateInput.publicKey : UPDATE_PUBLIC_KEY,
    exePath: updateInput.exePath,
    canInstall: updateInput.canInstall ?? (process.platform === "win32" && !isBunRuntime()),
    installDisabledReason: updateInput.installDisabledReason,
    listenPort: updateInput.listenPort,
    fetchImpl: updateInput.fetchImpl,
    now: updateInput.now ?? (options.now ? () => options.now!().getTime() : undefined),
    spawnApply: updateInput.spawnApply,
  });

  const uiDir = options.uiDir ?? resolveUiDir();
  const uiCloseGraceMs = options.uiCloseGraceMs ?? 3000;
  let closing = false;
  let uiConnections = 0;
  let uiCloseTimer: Timer | null = null;
  let server: Server<undefined>;

  const clearUiCloseTimer = () => {
    if (uiCloseTimer !== null) {
      clearTimeout(uiCloseTimer);
      uiCloseTimer = null;
    }
  };

  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    clearUiCloseTimer();
    await engine.shutdown();
    await poster.close();
    server.stop(true);
    store.close();
  };

  const scheduleUiCloseShutdown = () => {
    if (closing || uiCloseTimer !== null) return;
    uiCloseTimer = setTimeout(() => {
      uiCloseTimer = null;
      if (closing || uiConnections > 0) return;
      void close().finally(() => {
        if (options.exitProcessOnShutdown) process.exit(0);
      });
    }, uiCloseGraceMs);
  };

  server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    fetch: async (req, srv) => {
      const url = new URL(req.url);
      if (url.pathname === "/api/ui-socket") {
        if (srv.upgrade(req)) return undefined;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      if (url.pathname.startsWith("/api/")) {
        try {
          return await handleApi(req, url, context);
        } catch (error) {
          return errorToResponse(error);
        }
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response("Method Not Allowed", { status: 405 });
      }
      return serveStatic(context, url.pathname);
    },
    websocket: {
      open() {
        uiConnections += 1;
        clearUiCloseTimer();
      },
      close() {
        uiConnections = Math.max(0, uiConnections - 1);
        if (uiConnections === 0) scheduleUiCloseShutdown();
      },
    },
  });

  update.setListenPort(server.port ?? options.port ?? null);

  const context: AppContext = {
    store,
    engine,
    poster,
    update,
    dirs,
    uiDir,
    startLock: false,
    close,
    exitProcessOnShutdown: options.exitProcessOnShutdown ?? false,
    now: options.now,
  };

  return { server, store, engine, poster, update, dataDir, dirs, close };
}

function readEnvMs(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function openDefaultBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      Bun.spawn(["cmd.exe", "/c", "start", "", url], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
    } else if (process.platform === "darwin") {
      Bun.spawn(["open", url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    } else {
      Bun.spawn(["xdg-open", url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    }
  } catch {
    // browser opening is best-effort; the URL is printed to the console
  }
}

if (import.meta.main) {
  const mode: AutomationMode = process.env.FB_AUTOMATION_MODE === "mock" ? "mock" : "real";
  const mockDelayRaw = process.env.FB_MOCK_DELAY_MS;
  const mockDelayMs = mockDelayRaw && Number.isFinite(Number(mockDelayRaw)) ? Number(mockDelayRaw) : undefined;
  const portRaw = process.env.FB_PORT;
  const parsedPort = portRaw ? Number(portRaw) : 0;
  const port = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 0;
  const app = await createApp({
    automationMode: mode,
    mockDelayMs,
    port,
    exitProcessOnShutdown: true,
  });
  const url = `http://127.0.0.1:${app.server.port}/`;
  console.log(`Facebook Group Publisher đang chạy tại ${url}`);
  console.log(`Thư mục dữ liệu: ${app.dataDir}`);
  if (process.platform === "win32" && !isBunRuntime()) {
    setTimeout(() => {
      try {
        rmSync(`${process.execPath}.old`, { force: true });
      } catch {
        // Best-effort cleanup of the previous executable after a successful update.
      }
    }, 10_000);
  }
  if (process.env.FB_NO_OPEN !== "1") openDefaultBrowser(url);
  if (app.update.getState().configured) {
    void app.update.check({ silent: true });
  }
  const stop = () => {
    void app.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
