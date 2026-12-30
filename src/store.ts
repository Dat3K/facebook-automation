import path from "node:path";
import { Database } from "bun:sqlite";
import type { SQLQueryBindings } from "bun:sqlite";
import { ConflictError, NotFoundError } from "./errors.ts";
import { clusterNameKey } from "./core/groupCsv.ts";
import type { ParsedGroupCsv, ParsedGroupRow } from "./core/groupCsv.ts";
import type {
  CampaignDetailDto,
  CampaignStatus,
  CampaignSummaryDto,
  ClusterDto,
  GroupDto,
  GroupImportClusterEntry,
  GroupImportField,
  GroupImportPreviewDto,
  GroupImportResultDto,
  GroupPostDto,
  GroupPostStatus,
  StatusCounts,
  VariantDto,
} from "../shared/types.ts";

interface GroupRow {
  id: number;
  url: string;
  name: string;
  notes: string;
  enabled: number;
  created_at: string;
}

interface GroupWithLastRow extends GroupRow {
  last_post_status: GroupPostStatus | null;
  last_post_at: string | null;
}

interface ClusterRow {
  id: number;
  name: string;
  created_at: string;
}

interface CampaignRow {
  id: number;
  canonical_body: string;
  link: string;
  images_json: string;
  status: CampaignStatus;
  warnings_json: string;
  stop_reason: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

interface CampaignWithCountsRow extends CampaignRow {
  cnt_queued: number;
  cnt_live: number;
  cnt_pending: number;
  cnt_failed: number;
  cnt_skipped: number;
}

interface VariantRow {
  id: number;
  campaign_id: number;
  position: number;
  text: string;
  link: string;
}

interface GroupPostRow {
  id: number;
  campaign_id: number;
  group_id: number | null;
  group_url: string;
  group_name: string;
  variant_id: number;
  position: number;
  status: GroupPostStatus;
  error: string | null;
  screenshot_path: string | null;
  started_at: string | null;
  finished_at: string | null;
}

interface GroupPostWithVariantRow extends GroupPostRow {
  variant_position: number;
  variant_text: string;
  variant_link: string;
}

export interface DraftInput {
  canonicalBody: string;
  link: string;
  images: string[];
  variants: { text: string; link: string }[];
}

export interface RunTarget {
  groupId: number | null;
  groupUrl: string;
  groupName: string;
  variantId: number;
}

export interface GroupPatch {
  name?: string;
  notes?: string;
  enabled?: boolean;
}

export interface ClusterPatch {
  name?: string;
  groupIds?: number[];
}

export interface GroupPostPatch {
  status?: GroupPostStatus;
  error?: string | null;
  screenshotPath?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

interface PlannedGroupAdd {
  row: ParsedGroupRow;
  name: string;
  notes: string;
  enabled: boolean;
}

interface PlannedGroupUpdate {
  row: ParsedGroupRow;
  existing: GroupDto;
  name: string;
  notes: string;
  enabled: boolean;
  changedFields: GroupImportField[];
}

interface ClusterImportAccumulator {
  existingId: number | null;
  name: string;
  isNew: boolean;
  existingGroupIds: Set<number>;
  addedGroupUrls: Set<string>;
  totalMembers: number;
}

interface PlannedClusterImport {
  name: string;
  existingId: number | null;
  isNew: boolean;
  addedGroupUrls: Set<string>;
  totalMembers: number;
}

interface GroupImportPlan {
  adds: PlannedGroupAdd[];
  updates: PlannedGroupUpdate[];
  unchanged: number;
  clusters: PlannedClusterImport[];
}

const GROUP_SELECT = `
  SELECT g.*, lp.last_post_status, lp.last_post_at
  FROM groups g
  LEFT JOIN (
    SELECT group_id, status AS last_post_status,
           COALESCE(started_at, finished_at) AS last_post_at,
           ROW_NUMBER() OVER (
             PARTITION BY group_id
             ORDER BY COALESCE(started_at, finished_at) DESC, id DESC
           ) AS rn
    FROM group_posts
    WHERE group_id IS NOT NULL
      AND status IN ('live', 'pending', 'failed')
      AND started_at IS NOT NULL
  ) lp ON lp.group_id = g.id AND lp.rn = 1
`;

const CAMPAIGN_WITH_COUNTS = `
  SELECT c.*,
    COALESCE(SUM(CASE WHEN gp.status = 'queued' THEN 1 ELSE 0 END), 0) AS cnt_queued,
    COALESCE(SUM(CASE WHEN gp.status = 'live' THEN 1 ELSE 0 END), 0) AS cnt_live,
    COALESCE(SUM(CASE WHEN gp.status = 'pending' THEN 1 ELSE 0 END), 0) AS cnt_pending,
    COALESCE(SUM(CASE WHEN gp.status = 'failed' THEN 1 ELSE 0 END), 0) AS cnt_failed,
    COALESCE(SUM(CASE WHEN gp.status = 'skipped' THEN 1 ELSE 0 END), 0) AS cnt_skipped
  FROM campaigns c
  LEFT JOIN group_posts gp ON gp.campaign_id = c.id
`;

function parseJsonArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // ignore corrupt JSON, treat as empty
  }
  return [];
}

export class Store {
  private readonly db: Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA foreign_keys = ON");
    this.migrate();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_body TEXT NOT NULL,
        link TEXT NOT NULL DEFAULT '',
        images_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'draft',
        warnings_json TEXT NOT NULL DEFAULT '[]',
        stop_reason TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS variants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        link TEXT NOT NULL DEFAULT ''
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS group_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
        group_url TEXT NOT NULL,
        group_name TEXT NOT NULL,
        variant_id INTEGER NOT NULL,
        position INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        error TEXT,
        screenshot_path TEXT,
        started_at TEXT,
        finished_at TEXT
      )
    `);
    this.db.run(
      "CREATE INDEX IF NOT EXISTS idx_group_posts_group ON group_posts(group_id, finished_at)",
    );
    this.db.run(
      "CREATE INDEX IF NOT EXISTS idx_group_posts_campaign ON group_posts(campaign_id, position)",
    );
    this.db.run(
      "CREATE INDEX IF NOT EXISTS idx_group_posts_started ON group_posts(started_at)",
    );
    this.db.run(`
      CREATE TABLE IF NOT EXISTS clusters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL COLLATE NOCASE,
        created_at TEXT NOT NULL,
        UNIQUE (name)
      )
    `);
    this.db.run(`
      CREATE TABLE IF NOT EXISTS cluster_groups (
        cluster_id INTEGER NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
        group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        PRIMARY KEY (cluster_id, group_id)
      )
    `);
    this.db.run(
      "CREATE INDEX IF NOT EXISTS idx_cluster_groups_group ON cluster_groups(group_id)",
    );
  }

  private runSql(sql: string, params: SQLQueryBindings[] = []) {
    return this.db.query<unknown, SQLQueryBindings[]>(sql).run(...params);
  }

  private getSql<T>(sql: string, params: SQLQueryBindings[] = []): T | null {
    return this.db.query<T, SQLQueryBindings[]>(sql).get(...params);
  }

  private allSql<T>(sql: string, params: SQLQueryBindings[] = []): T[] {
    return this.db.query<T, SQLQueryBindings[]>(sql).all(...params);
  }

  close(): void {
    this.db.close();
  }

  // ---------- Groups ----------

  private mapGroup(row: GroupWithLastRow): GroupDto {
    return {
      id: row.id,
      url: row.url,
      name: row.name,
      notes: row.notes,
      enabled: Boolean(row.enabled),
      createdAt: row.created_at,
      lastPostStatus: row.last_post_status,
      lastPostAt: row.last_post_at,
    };
  }

  private selectGroups(extraWhere = "", params: SQLQueryBindings[] = []): GroupDto[] {
    const sql = `${GROUP_SELECT} ${extraWhere} ORDER BY g.id DESC`;
    return this.allSql<GroupWithLastRow>(sql, params).map((row) => this.mapGroup(row));
  }

  listGroups(): GroupDto[] {
    return this.selectGroups();
  }

  getGroup(id: number): GroupDto | null {
    const rows = this.selectGroups("WHERE g.id = ?", [id]);
    return rows[0] ?? null;
  }

  getGroupsByIds(ids: number[]): GroupDto[] {
    const byId = new Map(this.listGroups().map((group) => [group.id, group]));
    const result: GroupDto[] = [];
    for (const id of ids) {
      const group = byId.get(id);
      if (group) result.push(group);
    }
    return result;
  }

  addGroup(url: string): { group: GroupDto; inserted: boolean } {
    const now = new Date().toISOString();
    const result = this.runSql(
      "INSERT OR IGNORE INTO groups (url, name, notes, enabled, created_at) VALUES (?, '', '', 1, ?)",
      [url, now],
    );
    const rows = this.selectGroups("WHERE g.url = ?", [url]);
    const group = rows[0];
    if (!group) throw new Error(`Không đọc được Group vừa tạo: ${url}`);
    return { group, inserted: result.changes > 0 };
  }

  updateGroup(id: number, patch: GroupPatch): GroupDto {
    const existing = this.getGroup(id);
    if (!existing) throw new NotFoundError(`Không tìm thấy Group #${id}`);

    const sets: string[] = [];
    const params: SQLQueryBindings[] = [];
    if (patch.name !== undefined) {
      sets.push("name = ?");
      params.push(patch.name);
    }
    if (patch.notes !== undefined) {
      sets.push("notes = ?");
      params.push(patch.notes);
    }
    if (patch.enabled !== undefined) {
      sets.push("enabled = ?");
      params.push(patch.enabled ? 1 : 0);
    }
    if (sets.length > 0) {
      params.push(id);
      this.runSql(`UPDATE groups SET ${sets.join(", ")} WHERE id = ?`, params);
    }
    const updated = this.getGroup(id);
    if (!updated) throw new Error("Không đọc được Group sau cập nhật");
    return updated;
  }

  deleteGroup(id: number): boolean {
    const result = this.runSql("DELETE FROM groups WHERE id = ?", [id]);
    return result.changes > 0;
  }

  // ---------- Clusters ----------

  private mapClusters(rows: ClusterRow[]): ClusterDto[] {
    if (rows.length === 0) return [];
    const clusters = new Map<number, ClusterDto>();
    for (const row of rows) {
      clusters.set(row.id, {
        id: row.id,
        name: row.name,
        groupIds: [],
        createdAt: row.created_at,
      });
    }
    const placeholders = rows.map(() => "?").join(", ");
    const members = this.allSql<{ cluster_id: number; group_id: number }>(
      `SELECT cluster_id, group_id
       FROM cluster_groups
       WHERE cluster_id IN (${placeholders})
       ORDER BY group_id ASC`,
      rows.map((row) => row.id),
    );
    for (const member of members) {
      clusters.get(member.cluster_id)?.groupIds.push(member.group_id);
    }
    return rows.map((row) => clusters.get(row.id) as ClusterDto);
  }

  private assertClusterNameAvailable(name: string, excludeId?: number): void {
    // SQLite NOCASE only folds ASCII, so compare Unicode names in JS.
    const key = clusterNameKey(name);
    const existing = this.allSql<{ id: number; name: string }>(
      "SELECT id, name FROM clusters",
    ).find((row) => row.id !== excludeId && clusterNameKey(row.name) === key);
    if (existing) {
      throw new ConflictError(`Cụm "${name}" đã tồn tại`);
    }
  }

  listClusters(): ClusterDto[] {
    const rows = this.allSql<ClusterRow>(
      "SELECT * FROM clusters ORDER BY name COLLATE NOCASE ASC, id ASC",
    );
    return this.mapClusters(rows);
  }

  getCluster(id: number): ClusterDto | null {
    const rows = this.allSql<ClusterRow>("SELECT * FROM clusters WHERE id = ?", [id]);
    return this.mapClusters(rows)[0] ?? null;
  }

  createCluster(name: string, groupIds: number[]): ClusterDto {
    const now = new Date().toISOString();
    let clusterId = 0;
    this.db.transaction(() => {
      this.assertClusterNameAvailable(name);
      const inserted = this.getSql<{ id: number }>(
        "INSERT INTO clusters (name, created_at) VALUES (?, ?) RETURNING id",
        [name, now],
      );
      if (!inserted) throw new Error("Không tạo được cụm");
      clusterId = inserted.id;
      for (const groupId of new Set(groupIds)) {
        this.runSql(
          "INSERT INTO cluster_groups (cluster_id, group_id) VALUES (?, ?)",
          [clusterId, groupId],
        );
      }
    })();
    const created = this.getCluster(clusterId);
    if (!created) throw new Error("Không đọc được cụm vừa tạo");
    return created;
  }

  updateCluster(id: number, patch: ClusterPatch): ClusterDto {
    const existing = this.getCluster(id);
    if (!existing) throw new NotFoundError(`Không tìm thấy cụm #${id}`);
    this.db.transaction(() => {
      if (patch.name !== undefined) {
        this.assertClusterNameAvailable(patch.name, id);
        this.runSql("UPDATE clusters SET name = ? WHERE id = ?", [patch.name, id]);
      }
      if (patch.groupIds !== undefined) {
        this.runSql("DELETE FROM cluster_groups WHERE cluster_id = ?", [id]);
        for (const groupId of new Set(patch.groupIds)) {
          this.runSql(
            "INSERT INTO cluster_groups (cluster_id, group_id) VALUES (?, ?)",
            [id, groupId],
          );
        }
      }
    })();
    const updated = this.getCluster(id);
    if (!updated) throw new Error("Không đọc được cụm sau cập nhật");
    return updated;
  }

  deleteCluster(id: number): boolean {
    const result = this.runSql("DELETE FROM clusters WHERE id = ?", [id]);
    return result.changes > 0;
  }

  // ---------- Group list import ----------

  private planGroupImport(rows: ParsedGroupRow[]): GroupImportPlan {
    const existingByUrl = new Map(this.listGroups().map((group) => [group.url, group]));
    const clustersByKey = new Map<string, ClusterImportAccumulator>();
    for (const cluster of this.listClusters()) {
      clustersByKey.set(clusterNameKey(cluster.name), {
        existingId: cluster.id,
        name: cluster.name,
        isNew: false,
        existingGroupIds: new Set(cluster.groupIds),
        addedGroupUrls: new Set(),
        totalMembers: cluster.groupIds.length,
      });
    }

    const adds: PlannedGroupAdd[] = [];
    const updates: PlannedGroupUpdate[] = [];
    let unchanged = 0;

    for (const row of rows) {
      const existing = existingByUrl.get(row.url);
      if (!existing) {
        adds.push({
          row,
          name: row.name ?? "",
          notes: row.notes ?? "",
          enabled: row.enabled ?? true,
        });
      } else {
        const name = row.name !== undefined ? row.name : existing.name;
        const notes = row.notes !== undefined ? row.notes : existing.notes;
        const enabled = row.enabled !== undefined ? row.enabled : existing.enabled;
        const changedFields: GroupImportField[] = [];
        if (row.name !== undefined && row.name !== existing.name) changedFields.push("name");
        if (row.notes !== undefined && row.notes !== existing.notes) changedFields.push("notes");
        if (row.enabled !== undefined && row.enabled !== existing.enabled) {
          changedFields.push("enabled");
        }
        if (changedFields.length > 0) {
          updates.push({ row, existing, name, notes, enabled, changedFields });
        } else {
          unchanged += 1;
        }
      }

      for (const rawName of row.clusters ?? []) {
        const key = clusterNameKey(rawName);
        let accumulator = clustersByKey.get(key);
        if (!accumulator) {
          accumulator = {
            existingId: null,
            name: rawName,
            isNew: true,
            existingGroupIds: new Set(),
            addedGroupUrls: new Set(),
            totalMembers: 0,
          };
          clustersByKey.set(key, accumulator);
        }
        const alreadyMember = existing ? accumulator.existingGroupIds.has(existing.id) : false;
        if (!alreadyMember && !accumulator.addedGroupUrls.has(row.url)) {
          accumulator.addedGroupUrls.add(row.url);
          accumulator.totalMembers += 1;
        }
      }
    }

    const clusters: PlannedClusterImport[] = [];
    for (const accumulator of clustersByKey.values()) {
      if (accumulator.addedGroupUrls.size === 0) continue;
      clusters.push({
        name: accumulator.name,
        existingId: accumulator.existingId,
        isNew: accumulator.isNew,
        addedGroupUrls: accumulator.addedGroupUrls,
        totalMembers: accumulator.totalMembers,
      });
    }
    clusters.sort((a, b) => a.name.localeCompare(b.name, "vi", { sensitivity: "base" }));
    return { adds, updates, unchanged, clusters };
  }

  previewGroupImport(parsed: ParsedGroupCsv): GroupImportPreviewDto {
    const plan = this.planGroupImport(parsed.rows);
    const clusters: GroupImportClusterEntry[] = plan.clusters.map((cluster) => ({
      name: cluster.name,
      isNew: cluster.isNew,
      addedMembers: cluster.addedGroupUrls.size,
      totalMembers: cluster.totalMembers,
    }));
    return {
      rowsRead: parsed.rowsRead,
      add: plan.adds.map((item) => ({
        line: item.row.line,
        url: item.row.url,
        name: item.name,
        notes: item.notes,
        enabled: item.enabled,
        changedFields: [],
        clusters: item.row.clusters ?? [],
      })),
      update: plan.updates.map((item) => ({
        line: item.row.line,
        url: item.row.url,
        name: item.name,
        notes: item.notes,
        enabled: item.enabled,
        changedFields: item.changedFields,
        clusters: item.row.clusters ?? [],
      })),
      unchanged: plan.unchanged,
      clusters,
      issues: parsed.issues,
    };
  }

  applyGroupImport(parsed: ParsedGroupCsv): GroupImportResultDto {
    let addedGroups = 0;
    let updatedGroups = 0;
    let unchangedGroups = 0;
    let createdClusters = 0;
    let updatedClusters = 0;
    let addedClusterMembers = 0;

    this.db.transaction(() => {
      const plan = this.planGroupImport(parsed.rows);
      const now = new Date().toISOString();

      for (const add of plan.adds) {
        const inserted = this.getSql<{ id: number }>(
          "INSERT INTO groups (url, name, notes, enabled, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
          [add.row.url, add.name, add.notes, add.enabled ? 1 : 0, now],
        );
        if (!inserted) throw new Error("Không tạo được Group khi nhập CSV");
        addedGroups += 1;
      }

      for (const update of plan.updates) {
        this.runSql("UPDATE groups SET name = ?, notes = ?, enabled = ? WHERE id = ?", [
          update.name,
          update.notes,
          update.enabled ? 1 : 0,
          update.existing.id,
        ]);
        updatedGroups += 1;
      }
      unchangedGroups = plan.unchanged;

      const groupIdByUrl = new Map(
        this.allSql<{ id: number; url: string }>("SELECT id, url FROM groups").map((row) => [
          row.url,
          row.id,
        ]),
      );
      for (const cluster of plan.clusters) {
        let clusterId = cluster.existingId;
        if (clusterId === null) {
          const inserted = this.getSql<{ id: number }>(
            "INSERT INTO clusters (name, created_at) VALUES (?, ?) RETURNING id",
            [cluster.name, now],
          );
          if (!inserted) throw new Error("Không tạo được cụm khi nhập CSV");
          clusterId = inserted.id;
          createdClusters += 1;
        } else {
          updatedClusters += 1;
        }
        for (const url of cluster.addedGroupUrls) {
          const groupId = groupIdByUrl.get(url);
          if (!groupId) throw new Error(`Không tìm thấy Group khi nhập CSV: ${url}`);
          this.runSql(
            "INSERT OR IGNORE INTO cluster_groups (cluster_id, group_id) VALUES (?, ?)",
            [clusterId, groupId],
          );
          addedClusterMembers += 1;
        }
      }
    })();

    return {
      addedGroups,
      updatedGroups,
      unchangedGroups,
      createdClusters,
      updatedClusters,
      addedClusterMembers,
      issues: parsed.issues,
    };
  }

  // ---------- Campaigns ----------

  private mapCampaignSummary(row: CampaignWithCountsRow): CampaignSummaryDto {
    const counts: StatusCounts = {
      queued: Number(row.cnt_queued ?? 0),
      live: Number(row.cnt_live ?? 0),
      pending: Number(row.cnt_pending ?? 0),
      failed: Number(row.cnt_failed ?? 0),
      skipped: Number(row.cnt_skipped ?? 0),
    };
    return {
      id: row.id,
      canonicalBody: row.canonical_body,
      link: row.link,
      images: parseJsonArray(row.images_json),
      status: row.status,
      warnings: parseJsonArray(row.warnings_json),
      stopReason: row.stop_reason,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      counts,
    };
  }

  private selectCampaignSummaries(
    extraWhere = "",
    params: SQLQueryBindings[] = [],
  ): CampaignSummaryDto[] {
    const sql = `${CAMPAIGN_WITH_COUNTS} ${extraWhere} GROUP BY c.id ORDER BY c.id DESC`;
    return this.allSql<CampaignWithCountsRow>(sql, params).map((row) =>
      this.mapCampaignSummary(row),
    );
  }

  private getCampaignSummaryRow(id: number): CampaignSummaryDto {
    const rows = this.selectCampaignSummaries("WHERE c.id = ?", [id]);
    const campaign = rows[0];
    if (!campaign) throw new NotFoundError(`Không tìm thấy campaign #${id}`);
    return campaign;
  }

  listCampaigns(status?: CampaignStatus): CampaignSummaryDto[] {
    if (status) return this.selectCampaignSummaries("WHERE c.status = ?", [status]);
    return this.selectCampaignSummaries();
  }

  getVariants(campaignId: number): VariantDto[] {
    const rows = this.allSql<VariantRow>(
      "SELECT * FROM variants WHERE campaign_id = ? ORDER BY position ASC, id ASC",
      [campaignId],
    );
    return rows.map((row) => ({
      id: row.id,
      campaignId: row.campaign_id,
      position: row.position,
      text: row.text,
      link: row.link,
    }));
  }

  getPosts(campaignId: number): GroupPostDto[] {
    const rows = this.allSql<GroupPostWithVariantRow>(
      `SELECT gp.*, v.position AS variant_position, v.text AS variant_text, v.link AS variant_link
       FROM group_posts gp
       JOIN variants v ON v.id = gp.variant_id
       WHERE gp.campaign_id = ?
       ORDER BY gp.position ASC, gp.id ASC`,
      [campaignId],
    );
    return rows.map((row) => ({
      id: row.id,
      campaignId: row.campaign_id,
      groupId: row.group_id,
      groupUrl: row.group_url,
      groupName: row.group_name,
      variantId: row.variant_id,
      variantIndex: row.variant_position + 1,
      variantText: row.variant_text,
      variantLink: row.variant_link,
      position: row.position,
      status: row.status,
      error: row.error,
      screenshotUrl: row.screenshot_path
        ? `/api/screenshots/${encodeURIComponent(path.basename(row.screenshot_path))}`
        : null,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    }));
  }

  getCampaignDetail(id: number): CampaignDetailDto {
    const summary = this.getCampaignSummaryRow(id);
    return {
      ...summary,
      variants: this.getVariants(id),
      posts: this.getPosts(id),
      runtime: null,
    };
  }

  createDraft(input: DraftInput): CampaignDetailDto {
    const now = new Date().toISOString();
    let campaignId = 0;
    this.db.transaction(() => {
      const inserted = this.getSql<{ id: number }>(
        `INSERT INTO campaigns (canonical_body, link, images_json, status, warnings_json, created_at)
         VALUES (?, ?, ?, 'draft', '[]', ?) RETURNING id`,
        [input.canonicalBody, input.link, JSON.stringify(input.images), now],
      );
      if (!inserted) throw new Error("Không tạo được campaign");
      campaignId = inserted.id;
      input.variants.forEach((variant, index) => {
        this.runSql(
          "INSERT INTO variants (campaign_id, position, text, link) VALUES (?, ?, ?, ?)",
          [campaignId, index, variant.text, variant.link],
        );
      });
    })();
    return this.getCampaignDetail(campaignId);
  }

  updateDraft(id: number, input: DraftInput): CampaignDetailDto {
    const existing = this.getSql<CampaignRow>("SELECT * FROM campaigns WHERE id = ?", [id]);
    if (!existing) throw new NotFoundError(`Không tìm thấy campaign #${id}`);
    if (existing.status !== "draft") {
      throw new ConflictError("Chỉ có thể sửa campaign đang ở trạng thái nháp");
    }
    this.db.transaction(() => {
      this.runSql(
        "UPDATE campaigns SET canonical_body = ?, link = ?, images_json = ? WHERE id = ? AND status = 'draft'",
        [input.canonicalBody, input.link, JSON.stringify(input.images), id],
      );
      this.runSql("DELETE FROM variants WHERE campaign_id = ?", [id]);
      input.variants.forEach((variant, index) => {
        this.runSql(
          "INSERT INTO variants (campaign_id, position, text, link) VALUES (?, ?, ?, ?)",
          [id, index, variant.text, variant.link],
        );
      });
    })();
    return this.getCampaignDetail(id);
  }

  hasActiveCampaign(): boolean {
    const row = this.getSql<{ id: number }>(
      "SELECT id FROM campaigns WHERE status IN ('running', 'paused') LIMIT 1",
    );
    return Boolean(row);
  }

  createCampaignRun(
    campaignId: number,
    targets: RunTarget[],
    warnings: string[],
    nowIso: string,
  ): number[] {
    const postIds: number[] = [];
    this.db.transaction(() => {
      const updated = this.runSql(
        `UPDATE campaigns
         SET status = 'running', warnings_json = ?, started_at = ?, finished_at = NULL, stop_reason = NULL
         WHERE id = ? AND status = 'draft'`,
        [JSON.stringify(warnings), nowIso, campaignId],
      );
      if (updated.changes === 0) {
        throw new ConflictError("Campaign không còn ở trạng thái nháp");
      }
      targets.forEach((target, index) => {
        const result = this.runSql(
          `INSERT INTO group_posts
             (campaign_id, group_id, group_url, group_name, variant_id, position, status)
           VALUES (?, ?, ?, ?, ?, ?, 'queued')`,
          [
            campaignId,
            target.groupId,
            target.groupUrl,
            target.groupName,
            target.variantId,
            index,
          ],
        );
        postIds.push(Number(result.lastInsertRowid));
      });
    })();
    return postIds;
  }

  updateGroupPost(id: number, patch: GroupPostPatch): void {
    const sets: string[] = [];
    const params: SQLQueryBindings[] = [];
    if (patch.status !== undefined) {
      sets.push("status = ?");
      params.push(patch.status);
    }
    if (patch.error !== undefined) {
      sets.push("error = ?");
      params.push(patch.error);
    }
    if (patch.screenshotPath !== undefined) {
      sets.push("screenshot_path = ?");
      params.push(patch.screenshotPath);
    }
    if (patch.startedAt !== undefined) {
      sets.push("started_at = ?");
      params.push(patch.startedAt);
    }
    if (patch.finishedAt !== undefined) {
      sets.push("finished_at = ?");
      params.push(patch.finishedAt);
    }
    if (sets.length === 0) return;
    params.push(id);
    this.runSql(`UPDATE group_posts SET ${sets.join(", ")} WHERE id = ?`, params);
  }

  setCampaignPaused(id: number, paused: boolean): void {
    this.runSql("UPDATE campaigns SET status = ? WHERE id = ?", [paused ? "paused" : "running", id]);
  }

  finishCampaign(
    id: number,
    finalStatus: "completed" | "stopped" | "cancelled",
    stopReason: string | null,
    nowIso: string,
  ): void {
    const skipNote =
      finalStatus === "cancelled"
        ? "Đã hủy campaign"
        : (stopReason ?? "Campaign đã kết thúc trước khi đăng");
    this.db.transaction(() => {
      this.runSql(
        "UPDATE campaigns SET status = ?, stop_reason = ?, finished_at = ? WHERE id = ?",
        [finalStatus, stopReason, nowIso, id],
      );
      this.runSql(
        `UPDATE group_posts
         SET status = 'skipped', error = COALESCE(error, ?), finished_at = COALESCE(finished_at, ?)
         WHERE campaign_id = ? AND status = 'queued'`,
        [skipNote, nowIso, id],
      );
    })();
  }

  recoverStaleCampaigns(nowIso: string): number {
    const rows = this.allSql<{ id: number }>(
      "SELECT id FROM campaigns WHERE status IN ('running', 'paused')",
    );
    for (const row of rows) {
      this.finishCampaign(
        row.id,
        "stopped",
        "Ứng dụng đã dừng đột ngột trước khi campaign hoàn tất",
        nowIso,
      );
    }
    return rows.length;
  }

  // ---------- Soft-limit queries ----------

  countAttemptedSince(sinceIso: string): number {
    const row = this.getSql<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM group_posts
       WHERE started_at IS NOT NULL
         AND started_at >= ?
         AND status IN ('live', 'pending', 'failed')`,
      [sinceIso],
    );
    return Number(row?.cnt ?? 0);
  }

  getLastAttemptByGroup(groupIds: number[]): Map<number, string | null> {
    const map = new Map<number, string | null>();
    if (groupIds.length === 0) return map;
    // Chunk to stay under SQLite's bound-parameter limit for large group lists.
    const CHUNK_SIZE = 500;
    for (let offset = 0; offset < groupIds.length; offset += CHUNK_SIZE) {
      const chunk = groupIds.slice(offset, offset + CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = this.allSql<{ group_id: number; last_at: string | null }>(
        `SELECT group_id, MAX(started_at) AS last_at
         FROM group_posts
         WHERE group_id IS NOT NULL
           AND started_at IS NOT NULL
           AND status IN ('live', 'pending', 'failed')
           AND group_id IN (${placeholders})
         GROUP BY group_id`,
        chunk,
      );
      for (const row of rows) map.set(row.group_id, row.last_at);
    }
    return map;
  }
}
