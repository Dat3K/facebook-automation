import { ValidationError } from "../errors.ts";

export function normalizeGroupUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new ValidationError("URL rỗng");

  if (/^\d+$/.test(trimmed)) {
    return `https://www.facebook.com/groups/${trimmed}/`;
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new ValidationError(`URL không hợp lệ: ${trimmed}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "facebook.com" && !host.endsWith(".facebook.com")) {
    throw new ValidationError(`Không phải URL Facebook: ${trimmed}`);
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments[0]?.toLowerCase() !== "groups" || !segments[1]) {
    throw new ValidationError(
      `URL không phải Group (cần dạng facebook.com/groups/...): ${trimmed}`,
    );
  }

  const slug = segments[1];
  if (!/^[A-Za-z0-9._-]+$/.test(slug)) {
    throw new ValidationError(`URL Group không hợp lệ: ${trimmed}`);
  }

  return `https://www.facebook.com/groups/${slug}/`;
}

export function displayGroupName(group: { name: string; url: string }): string {
  const name = group.name.trim();
  return name || group.url;
}
