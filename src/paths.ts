import path from "node:path";
import { existsSync, mkdirSync } from "node:fs";

export function isBunRuntime(): boolean {
  const base = path.basename(process.execPath).toLowerCase();
  return base === "bun" || base === "bun.exe";
}

export function resolveDataDir(override?: string): string {
  if (override) return path.resolve(override);
  const fromEnv = process.env.FB_DATA_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  if (isBunRuntime()) return path.resolve(process.cwd(), "data");
  return path.join(path.dirname(process.execPath), "data");
}

export function resolveUiDir(): string {
  if (isBunRuntime()) return path.join(import.meta.dir, "..", "web-dist");
  return path.join(import.meta.dir, "web-dist");
}

export interface DataDirs {
  dataDir: string;
  imagesDir: string;
  screenshotsDir: string;
  chromeProfileDir: string;
}

export function ensureDataDirs(dataDir: string): DataDirs {
  const imagesDir = path.join(dataDir, "images");
  const screenshotsDir = path.join(dataDir, "screenshots");
  const chromeProfileDir = path.join(dataDir, "chrome-profile");
  for (const dir of [dataDir, imagesDir, screenshotsDir, chromeProfileDir]) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
  return { dataDir, imagesDir, screenshotsDir, chromeProfileDir };
}
