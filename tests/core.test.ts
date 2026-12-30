import { describe, expect, test } from "bun:test";
import { normalizeGroupUrl } from "../src/core/urls.ts";
import { assignVariants } from "../src/core/variants.ts";
import { composeFinalText } from "../src/core/text.ts";
import {
  computeSoftLimitWarnings,
  DAILY_SOFT_LIMIT,
  startOfLocalDayIso,
} from "../src/core/limits.ts";
import {
  formatGroupsCsv,
  MAX_GROUP_IMPORT_ROWS,
  parseGroupsCsv,
} from "../src/core/groupCsv.ts";
import type { ClusterDto, GroupDto } from "../shared/types.ts";

describe("normalizeGroupUrl", () => {
  test("normalizes full, mobile, protocol-less and numeric inputs", () => {
    expect(normalizeGroupUrl("https://www.facebook.com/groups/123456/")).toBe(
      "https://www.facebook.com/groups/123456/",
    );
    expect(normalizeGroupUrl("facebook.com/groups/my-group")).toBe(
      "https://www.facebook.com/groups/my-group/",
    );
    expect(
      normalizeGroupUrl("https://m.facebook.com/groups/abc123/posts/999/?ref=share"),
    ).toBe("https://www.facebook.com/groups/abc123/");
    expect(normalizeGroupUrl("987654321")).toBe(
      "https://www.facebook.com/groups/987654321/",
    );
  });

  test("rejects non-group or non-facebook URLs", () => {
    expect(() => normalizeGroupUrl("")).toThrow();
    expect(() => normalizeGroupUrl("https://example.com/groups/abc/")).toThrow();
    expect(() => normalizeGroupUrl("https://www.facebook.com/groups/")).toThrow();
    expect(() => normalizeGroupUrl("https://www.facebook.com/profile.php?id=1")).toThrow();
  });
});

describe("assignVariants", () => {
  test("single variant gives identical content to every group", () => {
    expect(assignVariants([7], [1, 2, 3])).toEqual([7, 7, 7]);
  });

  test("multiple variants never repeat on adjacent groups", () => {
    const ids = [10, 11, 12];
    const groups = [1, 2, 3, 4, 5, 6, 7, 8];
    const random = () => 0.999999;
    const assigned = assignVariants(ids, groups, random);
    expect(assigned).toHaveLength(groups.length);
    for (const id of assigned) expect(ids).toContain(id);
    for (let i = 1; i < assigned.length; i++) {
      expect(assigned[i]).not.toBe(assigned[i - 1]);
    }
  });
});

describe("composeFinalText", () => {
  test("appends link once on its own line", () => {
    expect(composeFinalText("Xin chào", "https://example.com/a")).toBe(
      "Xin chào\n\nhttps://example.com/a",
    );
    expect(composeFinalText("Xem https://example.com/a", "https://example.com/a")).toBe(
      "Xem https://example.com/a",
    );
    expect(composeFinalText("  Xin chào  ", "")).toBe("Xin chào");
    expect(composeFinalText("", "https://example.com")).toBe("https://example.com");
  });
});

describe("computeSoftLimitWarnings", () => {
  const now = new Date("2026-12-16T10:00:00Z");

  test("no warning when under limits", () => {
    const warnings = computeSoftLimitWarnings({
      groups: [{ id: 1, name: "A", url: "https://facebook.com/groups/a/" }],
      existingTodayCount: 0,
      lastPostByGroup: new Map(),
      now,
    });
    expect(warnings).toEqual([]);
  });

  test("daily warning when projected total exceeds 30", () => {
    const groups = Array.from({ length: 5 }, (_, index) => ({
      id: index + 1,
      name: `G${index + 1}`,
      url: `https://facebook.com/groups/g${index + 1}/`,
    }));
    const warnings = computeSoftLimitWarnings({
      groups,
      existingTodayCount: DAILY_SOFT_LIMIT - 3,
      lastPostByGroup: new Map(),
      now,
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("30 Group Post/ngày");
  });

  test("per-group cooldown warning within 24h, not after", () => {
    const groups = [{ id: 1, name: "Nhóm A", url: "https://facebook.com/groups/a/" }];
    const recent = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
    const old = new Date(now.getTime() - 25 * 60 * 60 * 1000).toISOString();

    const recentWarnings = computeSoftLimitWarnings({
      groups,
      existingTodayCount: 0,
      lastPostByGroup: new Map([[1, recent]]),
      now,
    });
    expect(recentWarnings).toHaveLength(1);
    expect(recentWarnings[0]).toContain("Nhóm A");
    expect(recentWarnings[0]).toContain("24h");

    const oldWarnings = computeSoftLimitWarnings({
      groups,
      existingTodayCount: 0,
      lastPostByGroup: new Map([[1, old]]),
      now,
    });
    expect(oldWarnings).toEqual([]);
  });

  test("startOfLocalDayIso is local midnight", () => {
    const day = new Date(2026, 11, 16, 15, 30, 0);
    const startIso = startOfLocalDayIso(day);
    const start = new Date(startIso);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(16);
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
  });
});

describe("group CSV", () => {
  function makeGroup(id: number, url: string, overrides: Partial<GroupDto> = {}): GroupDto {
    return {
      id,
      url,
      name: "",
      notes: "",
      enabled: true,
      createdAt: "2026-12-21T00:00:00.000Z",
      lastPostStatus: null,
      lastPostAt: null,
      ...overrides,
    };
  }

  test("formats BOM semicolon CSV with sorted rows, quoting, cluster escaping and round-trips", () => {
    const groups: GroupDto[] = [
      makeGroup(2, "https://www.facebook.com/groups/bbb/", {
        name: 'Nhóm "B"; test',
        notes: "dòng 1\ndòng 2",
        enabled: false,
      }),
      makeGroup(1, "https://www.facebook.com/groups/aaa/", {
        name: "Nhóm A",
        notes: "ghi chú",
      }),
    ];
    const clusters: ClusterDto[] = [
      { id: 1, name: "Cụm Đặc Biệt", groupIds: [2], createdAt: "x" },
      { id: 2, name: "A|B\\C", groupIds: [1, 2], createdAt: "x" },
    ];

    const csv = formatGroupsCsv(groups, clusters);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("url;name;notes;enabled;clusters\r\n");
    const lines = csv.slice(1).split("\r\n");
    expect(lines).toEqual([
      "url;name;notes;enabled;clusters",
      "https://www.facebook.com/groups/aaa/;Nhóm A;ghi chú;1;A\\|B\\\\C",
      'https://www.facebook.com/groups/bbb/;"Nhóm ""B""; test";"dòng 1\ndòng 2";0;A\\|B\\\\C|Cụm Đặc Biệt',
      "",
    ]);

    const parsed = parseGroupsCsv(csv);
    expect(parsed.issues).toEqual([]);
    expect(parsed.rows).toEqual([
      {
        line: 2,
        url: "https://www.facebook.com/groups/aaa/",
        name: "Nhóm A",
        notes: "ghi chú",
        enabled: true,
        clusters: ["A|B\\C"],
      },
      {
        line: 3,
        url: "https://www.facebook.com/groups/bbb/",
        name: 'Nhóm "B"; test',
        notes: "dòng 1\ndòng 2",
        enabled: false,
        clusters: ["A|B\\C", "Cụm Đặc Biệt"],
      },
    ]);
  });

  test("auto-detects comma and tab delimiters and accepts Vietnamese enabled values", () => {
    const comma = parseGroupsCsv(
      "\uFEFFURL,NAME,NOTES,ENABLED,CLUSTERS\r\nhttps://m.facebook.com/groups/111/posts/9/?ref=1,Nhóm 1,Ghi chú,có,Cụm 1|cụm 1\r\n",
    );
    expect(comma.issues).toEqual([]);
    expect(comma.rows).toEqual([
      {
        line: 2,
        url: "https://www.facebook.com/groups/111/",
        name: "Nhóm 1",
        notes: "Ghi chú",
        enabled: true,
        clusters: ["Cụm 1"],
      },
    ]);

    const tab = parseGroupsCsv(
      "url\tname\tnotes\tenabled\tclusters\n222\t\t\tfalse\t\n333\tNhóm 3\t\t\t",
    );
    expect(tab.rows).toEqual([
      {
        line: 2,
        url: "https://www.facebook.com/groups/222/",
        name: "",
        notes: "",
        enabled: false,
        clusters: [],
      },
      {
        line: 3,
        url: "https://www.facebook.com/groups/333/",
        name: "Nhóm 3",
        notes: "",
        clusters: [],
      },
    ]);
  });

  test("reports invalid rows, lets the later duplicate row win and handles escaped clusters", () => {
    const csv = [
      "url;name;notes;enabled;clusters",
      "not a url;X;;1;",
      "https://www.facebook.com/groups/dup/;Đầu;;1;Cụm A",
      "https://www.facebook.com/groups/dup/;Sau;;1;Cụm B",
      "https://www.facebook.com/groups/bad-enabled/;X;;maybe;",
      ";;;1;",
      'https://www.facebook.com/groups/ok/;OK;;bật;"Cụm \\| đặc biệt"',
    ].join("\n");

    const parsed = parseGroupsCsv(csv);
    expect(parsed.rowsRead).toBe(6);
    expect(parsed.rows).toEqual([
      {
        line: 4,
        url: "https://www.facebook.com/groups/dup/",
        name: "Sau",
        notes: "",
        enabled: true,
        clusters: ["Cụm B"],
      },
      {
        line: 7,
        url: "https://www.facebook.com/groups/ok/",
        name: "OK",
        notes: "",
        enabled: true,
        clusters: ["Cụm | đặc biệt"],
      },
    ]);
    expect(parsed.issues.map((issue) => issue.line)).toEqual([2, 3, 5, 6]);
    expect(parsed.issues[0].reason).toContain("URL không hợp lệ");
    expect(parsed.issues[1].reason).toContain("Trùng URL với dòng 4");
    expect(parsed.issues[2].reason).toContain("enabled không hợp lệ");
    expect(parsed.issues[3].reason).toContain("Thiếu URL Group");
  });

  test("rejects structural CSV errors and row overflow", () => {
    expect(() => parseGroupsCsv("")).toThrow(/trống/);
    expect(() => parseGroupsCsv("name;notes\nA;B")).toThrow(/cột url/);
    expect(() => parseGroupsCsv('url;name\nnot-a-url;"unterminated')).toThrow(
      /dấu ngoặc kép chưa đóng/,
    );
    const rows = Array.from({ length: MAX_GROUP_IMPORT_ROWS + 1 }, (_, index) => `${index + 1}`);
    expect(() => parseGroupsCsv(`url\n${rows.join("\n")}`)).toThrow(/5000/);

    const headerOnly = parseGroupsCsv("url;name\n");
    expect(headerOnly.rows).toEqual([]);
    expect(headerOnly.rowsRead).toBe(0);
  });
});
