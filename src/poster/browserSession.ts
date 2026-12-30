import path from "node:path";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import type { Browser, Page, Protocol } from "puppeteer-core";
import type { SessionStatusDto } from "../../shared/types.ts";

const FACEBOOK_HOME = "https://www.facebook.com/";
const WINDOW_SIZE = { width: 1280, height: 900 } as const;
const MIN_VISIBLE_WINDOW = { width: 800, height: 600 } as const;
const HIDDEN_WINDOW_BOUNDS = { left: -32000, top: -32000, ...WINDOW_SIZE } as const;

type BrowserWindowMode = "headless" | "background" | "visible";

// "background" (mặc định): Chrome/Edge thật chạy ngoài màn hình, không che/cướp focus cửa sổ làm việc.
// "headless": không có cửa sổ; khi cần đăng nhập tay tự chuyển sang headful rồi giữ offscreen.
// "visible": FB_BROWSER_VISIBLE=1, cửa sổ lớn hiện rõ như cũ (ưu tiên hơn FB_BROWSER_HEADLESS).
function configuredWindowMode(): BrowserWindowMode {
  if (process.env.FB_BROWSER_VISIBLE?.trim() === "1") return "visible";
  if (process.env.FB_BROWSER_HEADLESS?.trim() === "1") return "headless";
  return "background";
}

export function findBrowserExecutable(): string {
  const fromEnv = process.env.FB_BROWSER_PATH?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const candidates: string[] = [];
  if (process.platform === "win32") {
    const programFiles = process.env["PROGRAMFILES"] ?? "C:\\Program Files";
    const programFiles86 = process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
    const localAppData = process.env["LOCALAPPDATA"] ?? "";
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFiles86, "Google", "Chrome", "Application", "chrome.exe"),
    );
    if (localAppData) {
      candidates.push(path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"));
    }
    candidates.push(
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFiles86, "Microsoft", "Edge", "Application", "msedge.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
    );
  }

  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) {
    throw new Error(
      "Không tìm thấy Chrome hoặc Edge trên máy. Hãy cài Chrome/Edge hoặc đặt biến môi trường FB_BROWSER_PATH.",
    );
  }
  return found;
}

async function hasFacebookSessionCookie(page: Page): Promise<boolean> {
  const client = await page.createCDPSession();
  try {
    const result = await client.send("Network.getAllCookies");
    return result.cookies.some(
      (cookie) =>
        cookie.name === "c_user" &&
        Boolean(cookie.value) &&
        cookie.domain.toLowerCase().includes("facebook.com"),
    );
  } finally {
    await client.detach().catch(() => undefined);
  }
}

export class BrowserSession {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private launching: Promise<Browser> | null = null;
  private closing: Promise<void> | null = null;
  private windowMode: BrowserWindowMode | null = null;

  constructor(private readonly profileDir: string) { }

  private async launch(mode: BrowserWindowMode): Promise<Browser> {
    const executablePath = findBrowserExecutable();
    const args = [
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-notifications",
      // CalculateNativeWinOcclusion: Windows báo cửa sổ bị che/ngoài màn hình và Chrome sẽ throttle renderer.
      "--disable-features=Translate,MediaRouter,CalculateNativeWinOcclusion",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ];
    if (mode === "background") {
      args.push(
        `--window-size=${WINDOW_SIZE.width},${WINDOW_SIZE.height}`,
        `--window-position=${HIDDEN_WINDOW_BOUNDS.left},${HIDDEN_WINDOW_BOUNDS.top}`,
      );
    } else if (mode === "visible") {
      args.push("--start-maximized");
    }
    try {
      const browser = await puppeteer.launch({
        executablePath,
        headless: mode === "headless",
        userDataDir: this.profileDir,
        defaultViewport: mode === "headless" ? { ...WINDOW_SIZE } : null,
        timeout: 60_000,
        args,
      });
      browser.on("disconnected", () => {
        if (this.browser === browser) {
          this.browser = null;
          this.page = null;
          this.windowMode = null;
        }
      });
      this.browser = browser;
      this.windowMode = mode;
      if (mode === "background") {
        // --window-position có thể bị window manager điều chỉnh; đặt lại bằng CDP cho chắc.
        const [firstPage] = await browser.pages();
        if (firstPage) await this.applyWindowBounds(firstPage, false);
      }
      return browser;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Không mở được trình duyệt (${executablePath}): ${message}`);
    }
  }

  private async launchInMode(mode: BrowserWindowMode): Promise<Browser> {
    if (!this.launching) {
      this.launching = this.launch(mode).finally(() => {
        this.launching = null;
      });
    }
    return this.launching;
  }

  private async applyWindowBounds(page: Page, visible: boolean): Promise<void> {
    // Chỉ cửa sổ headful background mới cần chỉnh vị trí; headless không có cửa sổ, visible giữ nguyên.
    if (this.windowMode !== "background" || !this.browser?.connected) return;
    try {
      const client = await page.createCDPSession();
      try {
        const { windowId } = await client.send("Browser.getWindowForTarget");
        const bounds: Protocol.Browser.Bounds = visible
          ? await this.visibleWindowBounds(page)
          : { ...HIDDEN_WINDOW_BOUNDS, windowState: "normal" };
        await client.send("Browser.setWindowBounds", { windowId, bounds });
        if (visible) await page.bringToFront().catch(() => undefined);
      } finally {
        await client.detach().catch(() => undefined);
      }
    } catch {
      // Vị trí cửa sổ chỉ ảnh hưởng trải nghiệm; không để lỗi này chặn đăng nhập/đăng bài.
    }
  }

  private async visibleWindowBounds(page: Page): Promise<Protocol.Browser.Bounds> {
    const screen = await page
      .evaluate(() => ({ width: window.screen.availWidth, height: window.screen.availHeight }))
      .catch(() => null);
    const availWidth = screen?.width ?? 1366;
    const availHeight = screen?.height ?? 768;
    const width = Math.min(WINDOW_SIZE.width, Math.max(MIN_VISIBLE_WINDOW.width, availWidth - 80));
    const height = Math.min(
      WINDOW_SIZE.height,
      Math.max(MIN_VISIBLE_WINDOW.height, availHeight - 80),
    );
    return {
      left: Math.max(0, Math.round((availWidth - width) / 2)),
      top: Math.max(0, Math.round((availHeight - height) / 2)),
      width,
      height,
      windowState: "normal",
    };
  }

  private async ensureBrowser(): Promise<Browser> {
    if (this.browser && this.browser.connected) return this.browser;
    return this.launchInMode(configuredWindowMode());
  }

  private async ensureHeadfulBrowser(): Promise<Browser> {
    if (this.launching) await this.launching.catch(() => undefined);
    if (this.browser && this.browser.connected) {
      if (this.windowMode !== "headless") return this.browser;
      // Chrome khóa userDataDir theo một tiến trình: phải đóng bản headless trước khi mở headful.
      await this.close();
    }
    if (this.closing) await this.closing;
    const mode: BrowserWindowMode = configuredWindowMode() === "visible" ? "visible" : "background";
    return this.launchInMode(mode);
  }

  async ensurePage(): Promise<Page> {
    const browser = await this.ensureBrowser();
    if (this.page && !this.page.isClosed()) return this.page;
    const pages = await browser.pages();
    const existing = pages.find((candidate) => !candidate.isClosed());
    const page = existing ?? (await browser.newPage());
    page.setDefaultTimeout(15_000);
    page.setDefaultNavigationTimeout(60_000);
    this.page = page;
    return page;
  }

  async getSessionStatus(): Promise<SessionStatusDto> {
    const open = Boolean(this.browser && this.browser.connected);
    if (!open) return { browserOpen: false, loggedIn: false, mode: "real" };
    try {
      const page = await this.ensurePage();
      const loggedIn = await hasFacebookSessionCookie(page);
      return { browserOpen: true, loggedIn, mode: "real" };
    } catch {
      return { browserOpen: true, loggedIn: false, mode: "real" };
    }
  }

  async ensureLoggedIn(): Promise<boolean> {
    let page = await this.ensurePage();
    if (await hasFacebookSessionCookie(page)) {
      // Đưa cửa sổ về ngoài màn hình nếu người dùng vừa đăng nhập xong mà chưa đóng nó.
      await this.applyWindowBounds(page, false);
      return true;
    }
    // Chưa đăng nhập: cần cửa sổ thật để người dùng tự xử lý đăng nhập/2FA.
    await this.ensureHeadfulBrowser();
    page = await this.ensurePage();
    if (await hasFacebookSessionCookie(page)) {
      await this.applyWindowBounds(page, false);
      return true;
    }
    await this.applyWindowBounds(page, true);
    await page
      .goto(FACEBOOK_HOME, { waitUntil: "domcontentloaded", timeout: 60_000 })
      .catch(() => undefined);
    await Bun.sleep(1000);
    const loggedIn = await hasFacebookSessionCookie(page);
    if (loggedIn) await this.applyWindowBounds(page, false);
    return loggedIn;
  }

  async openLogin(): Promise<void> {
    await this.ensureHeadfulBrowser();
    const page = await this.ensurePage();
    await this.applyWindowBounds(page, true);
    await page.bringToFront().catch(() => undefined);
    await page.goto(FACEBOOK_HOME, { waitUntil: "domcontentloaded", timeout: 60_000 });
  }

  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    this.page = null;
    this.windowMode = null;
    if (!browser) return;
    const closing = browser.close().catch(() => undefined);
    this.closing = closing;
    await closing;
    if (this.closing === closing) this.closing = null;
  }
}
