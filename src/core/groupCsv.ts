import { ValidationError } from "../errors.ts";
import type { ClusterDto, GroupDto, GroupImportIssue } from "../../shared/types.ts";
import { normalizeGroupUrl } from "./urls.ts";

export const MAX_GROUP_IMPORT_ROWS = 5000;

export const GROUP_CSV_COLUMNS = ["url", "name", "notes", "enabled", "clusters"] as const;

// Vietnamese Windows locale uses ';' as Excel's list separator, so exported files open
// directly in columns on double-click; import auto-detects ',', ';' or tab.
const EXPORT_DELIMITER = ";";
const CLUSTER_NAME_MAX_LENGTH = 80;

const TRUE_VALUES: Record<string, true> = {
  "1": true,
  true: true,
  "bật": true,
  bat: true,
  "có": true,
  co: true,
  yes: true,
  y: true,
};
const FALSE_VALUES: Record<string, true> = {
  "0": true,
  false: true,
  "tắt": true,
  tat: true,
  "không": true,
  khong: true,
  no: true,
  n: true,
};

export interface ParsedGroupRow {
  line: number;
  url: string;
  name?: string;
  notes?: string;
  enabled?: boolean;
  clusters?: string[];
}

export interface ParsedGroupCsv {
  rows: ParsedGroupRow[];
  issues: GroupImportIssue[];
  rowsRead: number;
}

interface CsvRecord {
  line: number;
  cells: string[];
}

interface ParsedEnabled {
  ok: boolean;
  value?: boolean;
}

export function clusterNameKey(name: string): string {
  return name.normalize("NFC").toLocaleLowerCase("vi");
}

function escapeClusterName(name: string): string {
  return name.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function parseClusterCell(raw: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  let current = "";

  const flush = () => {
    const name = current.trim();
    current = "";
    if (!name) return;
    const key = clusterNameKey(name);
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === "\\" && index + 1 < raw.length) {
      current += raw[index + 1];
      index += 1;
    } else if (char === "|") {
      flush();
    } else {
      current += char;
    }
  }
  flush();
  return names;
}

function parseEnabledCell(raw: string): ParsedEnabled {
  const value = raw.trim().toLocaleLowerCase("vi");
  if (!value) return { ok: true };
  if (Object.hasOwn(TRUE_VALUES, value)) return { ok: true, value: true };
  if (Object.hasOwn(FALSE_VALUES, value)) return { ok: true, value: false };
  return { ok: false };
}

function detectDelimiter(text: string): string {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const firstLine = withoutBom.split(/\r\n|\n|\r/, 1)[0] ?? "";
  const counts: [string, number][] = [
    [";", 0],
    [",", 0],
    ["\t", 0],
  ];
  let inQuotes = false;
  for (let index = 0; index < firstLine.length; index += 1) {
    const char = firstLine[index];
    if (char === '"') {
      if (inQuotes && firstLine[index + 1] === '"') index += 1;
      else inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    for (const entry of counts) {
      if (entry[0] === char) entry[1] += 1;
    }
  }
  let best = counts[0];
  for (const entry of counts) {
    if (entry[1] > best[1]) best = entry;
  }
  return best[1] > 0 ? best[0] : EXPORT_DELIMITER;
}

function parseCsvRecords(text: string, delimiter: string): CsvRecord[] {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let hasCell = false;
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let index = 0;

  const finishCell = () => {
    cells.push(cell);
    cell = "";
  };
  const finishRecord = () => {
    finishCell();
    records.push({ line: recordLine, cells });
    cells = [];
    hasCell = false;
  };

  while (index < input.length) {
    const char = input[index];
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          cell += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      if (char === "\r" || char === "\n") {
        if (char === "\r" && input[index + 1] === "\n") index += 1;
        cell += "\n";
        line += 1;
        index += 1;
        continue;
      }
      cell += char;
      index += 1;
      continue;
    }

    if (char === '"' && cell.length === 0) {
      inQuotes = true;
      hasCell = true;
      index += 1;
      continue;
    }
    if (char === delimiter) {
      finishCell();
      hasCell = true;
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      finishRecord();
      line += 1;
      recordLine = line;
      index += 1;
      continue;
    }
    cell += char;
    hasCell = true;
    index += 1;
  }

  if (inQuotes) throw new ValidationError("File CSV có dấu ngoặc kép chưa đóng");
  if (hasCell || cells.length > 0 || cell.length > 0) finishRecord();
  return records;
}

function csvEscape(value: string, delimiter: string): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes("\r") ||
    value.includes("\n")
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function formatGroupsCsv(groups: GroupDto[], clusters: ClusterDto[]): string {
  const sortedClusters = [...clusters].sort(
    (a, b) => a.name.localeCompare(b.name, "vi", { sensitivity: "base" }) || a.id - b.id,
  );
  const clusterNamesByGroup = new Map<number, string[]>();
  for (const cluster of sortedClusters) {
    for (const groupId of cluster.groupIds) {
      const names = clusterNamesByGroup.get(groupId) ?? [];
      names.push(cluster.name);
      clusterNamesByGroup.set(groupId, names);
    }
  }

  const sortedGroups = [...groups].sort((a, b) => a.id - b.id);
  const lines = [GROUP_CSV_COLUMNS.join(EXPORT_DELIMITER)];
  for (const group of sortedGroups) {
    const clusterCell = (clusterNamesByGroup.get(group.id) ?? [])
      .map(escapeClusterName)
      .join("|");
    const fields = [group.url, group.name, group.notes, group.enabled ? "1" : "0", clusterCell];
    lines.push(fields.map((field) => csvEscape(field, EXPORT_DELIMITER)).join(EXPORT_DELIMITER));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function parseGroupsCsv(text: string): ParsedGroupCsv {
  if (!text || !text.replace(/^\uFEFF/, "").trim()) {
    throw new ValidationError("File CSV trống");
  }

  const delimiter = detectDelimiter(text);
  const records = parseCsvRecords(text, delimiter);
  const nonEmptyRecords = records.filter((record) =>
    record.cells.some((cell) => cell.trim() !== ""),
  );
  if (nonEmptyRecords.length === 0) throw new ValidationError("File CSV trống");

  const headerRecord = nonEmptyRecords[0];
  const headerIndex = new Map<string, number>();
  headerRecord.cells.forEach((cell, index) => {
    const key = cell.trim().toLowerCase();
    if (key && !headerIndex.has(key)) headerIndex.set(key, index);
  });

  const urlIndex = headerIndex.get("url");
  if (urlIndex === undefined) {
    throw new ValidationError("File CSV phải có dòng tiêu đề chứa cột url");
  }
  const nameIndex = headerIndex.get("name");
  const notesIndex = headerIndex.get("notes");
  const enabledIndex = headerIndex.get("enabled");
  const clustersIndex = headerIndex.get("clusters");

  const dataRecords = nonEmptyRecords.slice(1);
  if (dataRecords.length > MAX_GROUP_IMPORT_ROWS) {
    throw new ValidationError(`File CSV tối đa ${MAX_GROUP_IMPORT_ROWS} dòng dữ liệu`);
  }

  const issues: GroupImportIssue[] = [];
  const rowsByUrl = new Map<string, ParsedGroupRow>();
  const cellAt = (record: CsvRecord, columnIndex: number | undefined): string | undefined => {
    if (columnIndex === undefined) return undefined;
    return record.cells[columnIndex] ?? "";
  };

  for (const record of dataRecords) {
    const rawUrl = (cellAt(record, urlIndex) ?? "").trim();
    if (!rawUrl) {
      issues.push({ line: record.line, input: "", reason: "Thiếu URL Group" });
      continue;
    }

    let url: string;
    try {
      url = normalizeGroupUrl(rawUrl);
    } catch (error) {
      issues.push({
        line: record.line,
        input: rawUrl,
        reason: error instanceof Error ? error.message : "URL không hợp lệ",
      });
      continue;
    }

    const nameRaw = cellAt(record, nameIndex);
    const notesRaw = cellAt(record, notesIndex);
    const enabledRaw = cellAt(record, enabledIndex);
    const clustersRaw = cellAt(record, clustersIndex);

    let enabled: boolean | undefined;
    if (enabledRaw !== undefined) {
      const parsedEnabled = parseEnabledCell(enabledRaw);
      if (!parsedEnabled.ok) {
        issues.push({
          line: record.line,
          input: rawUrl,
          reason: `Giá trị enabled không hợp lệ: ${enabledRaw.trim()}`,
        });
        continue;
      }
      enabled = parsedEnabled.value;
    }

    let clusters: string[] | undefined;
    if (clustersRaw !== undefined) {
      clusters = parseClusterCell(clustersRaw);
      const tooLong = clusters.find((name) => name.length > CLUSTER_NAME_MAX_LENGTH);
      if (tooLong) {
        issues.push({
          line: record.line,
          input: rawUrl,
          reason: `Tên cụm tối đa ${CLUSTER_NAME_MAX_LENGTH} ký tự: ${tooLong}`,
        });
        continue;
      }
    }

    const row: ParsedGroupRow = {
      line: record.line,
      url,
      ...(nameRaw !== undefined ? { name: nameRaw.trim() } : {}),
      ...(notesRaw !== undefined ? { notes: notesRaw.trim() } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      ...(clusters !== undefined ? { clusters } : {}),
    };

    const previous = rowsByUrl.get(url);
    if (previous) {
      issues.push({
        line: previous.line,
        input: url,
        reason: `Trùng URL với dòng ${record.line} — dùng dòng ${record.line}`,
      });
    }
    rowsByUrl.set(url, row);
  }

  const rows = [...rowsByUrl.values()].sort((a, b) => a.line - b.line);
  issues.sort((a, b) => a.line - b.line);
  return { rows, issues, rowsRead: dataRecords.length };
}
