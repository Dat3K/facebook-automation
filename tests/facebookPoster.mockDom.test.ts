import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import path from "node:path";
import os from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import type { Browser } from "puppeteer-core";
import { findBrowserExecutable } from "../src/poster/browserSession.ts";
import {
  detectAccountIssue,
  detectGroupRestriction,
  publishToGroupOnPage,
} from "../src/poster/pageAutomation.ts";
import { AccountBlockedError } from "../src/errors.ts";
import type { PostGroupTarget } from "../src/poster/types.ts";

function renderGroupHtml(mode: "live" | "pending"): string {
  return `<!doctype html>
<html lang="vi">
<head><meta charset="utf-8"><title>Mock Group</title></head>
<body>
  <h1>Nhóm kiểm thử</h1>
  <div role="button" id="composer-trigger" aria-label="Write something...">Bạn viết gì đó...</div>
  <div role="dialog" id="skeleton" style="display:none; position:fixed; left:40px; top:40px; width:520px; height:420px; background:#fff; border:1px solid #ccc; z-index:20;">Tạo bài viết</div>
  <div role="dialog" id="dialog" style="display:none; position:fixed; left:40px; top:40px; width:520px; padding:16px; background:#fff; border:1px solid #ccc; z-index:10;">
    <div contenteditable="true" role="textbox" id="editor" style="min-height:80px; border:1px solid #ccc; padding:8px;"></div>
    <input type="file" id="file" accept="image/*" multiple style="display:none" />
    <div id="previews" style="display:flex; gap:4px; margin-top:8px;"></div>
    <button type="button" role="button" id="post-btn" aria-disabled="true">Đăng</button>
  </div>
  <div role="dialog" id="dialog-header" style="display:none; position:fixed; left:40px; top:20px; width:520px; height:40px; background:#fff; z-index:30;">Tạo bài viết</div>
  <div id="alert-area"></div>
  <script>
  (function () {
    var MODE = ${JSON.stringify(mode)};
    var skeleton = document.getElementById('skeleton');
    var dialog = document.getElementById('dialog');
    var dialogHeader = document.getElementById('dialog-header');
    var editor = document.getElementById('editor');
    var postBtn = document.getElementById('post-btn');
    var fileInput = document.getElementById('file');
    var previews = document.getElementById('previews');
    var trigger = document.getElementById('composer-trigger');

    function refreshBtn() {
      var emptyText = editor.innerText.trim().length === 0;
      var noImages = previews.children.length === 0;
      postBtn.setAttribute('aria-disabled', emptyText && noImages ? 'true' : 'false');
    }

    trigger.addEventListener('click', function () {
      // Like Facebook: a transient skeleton dialog first, then the real composer dialog
      // plus a separate small header dialog with role="dialog".
      skeleton.style.display = 'block';
      // Real in-page timer is required to reproduce the transient skeleton dialog race
      // (fake timers cannot drive Chrome's DOM).
      setTimeout(function () {
        skeleton.style.display = 'none';
        dialogHeader.style.display = 'block';
        dialog.style.display = 'block';
        editor.focus();
        refreshBtn();
      }, 600);
    });

    editor.addEventListener('input', refreshBtn);

    fileInput.addEventListener('change', function () {
      previews.innerHTML = '';
      for (var i = 0; i < fileInput.files.length; i++) {
        var img = document.createElement('img');
        // Facebook renders attached previews via (pre-)uploaded URLs, not blob:.
        img.src = location.origin + '/preview.png?i=' + i;
        img.style.width = '200px';
        img.style.height = '150px';
        previews.appendChild(img);
      }
      refreshBtn();
    });

    postBtn.addEventListener('click', function () {
      if (postBtn.getAttribute('aria-disabled') === 'true') return;
      var data = { text: editor.innerText, imageCount: previews.children.length };
      var out = document.createElement('div');
      out.id = 'posted-data';
      out.textContent = JSON.stringify(data);
      document.body.appendChild(out);
      if (MODE === 'pending') {
        var alertBox = document.createElement('div');
        alertBox.setAttribute('role', 'alert');
        alertBox.textContent = 'Bài viết của bạn đang chờ duyệt';
        document.getElementById('alert-area').appendChild(alertBox);
      }
      dialog.style.display = 'none';
      dialogHeader.style.display = 'none';
      skeleton.style.display = 'none';
    });
  })();
  </script>
</body>
</html>`;
}

describe("Facebook group posting on mock DOM", () => {
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;
  let browser: Browser;
  let tempDir: string;
  let screenshotDir: string;
  let imagePaths: string[];

  beforeAll(async () => {
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
      "base64",
    );
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/preview.png") {
          return new Response(pngBytes, { headers: { "Content-Type": "image/png" } });
        }
        if (url.pathname === "/groups/normal/") {
          return new Response(renderGroupHtml("live"), {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        if (url.pathname === "/groups/pending/") {
          return new Response(renderGroupHtml("pending"), {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        if (url.pathname === "/groups/restricted/") {
          return new Response(
            "<html><body><h1>Nhóm</h1><p>Bạn không thể đăng trong nhóm này</p></body></html>",
            { headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        }
        if (url.pathname === "/checkpoint/") {
          return new Response(
            "<html><body><h1>We've suspended your account</h1></body></html>",
            { headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    baseUrl = `http://127.0.0.1:${server.port}`;

    tempDir = mkdtempSync(path.join(os.tmpdir(), "fgp-dom-"));
    screenshotDir = path.join(tempDir, "screenshots");
    writeFileSync(path.join(tempDir, "noop.txt"), "x", { encoding: "utf8" });
    const first = path.join(tempDir, "one.png");
    const second = path.join(tempDir, "two.png");
    writeFileSync(first, pngBytes);
    writeFileSync(second, pngBytes);
    imagePaths = [first, second];

    browser = await puppeteer.launch({
      executablePath: findBrowserExecutable(),
      headless: true,
      args: ["--no-first-run", "--no-default-browser-check"],
    });
  });

  afterAll(async () => {
    await browser?.close();
    server?.stop(true);
    rmSync(tempDir, { recursive: true, force: true });
  });

  function makeTarget(groupPath: string): PostGroupTarget {
    return {
      campaignId: 1,
      groupPostId: 1,
      groupId: 1,
      groupUrl: `${baseUrl}${groupPath}`,
      groupName: "Mock Group",
      variantText: "Nội dung test\nDòng 2",
      variantLink: "https://example.com/bai-viet",
      imagePaths,
      screenshotDir,
    };
  }

  test("fills Vietnamese multiline text, uploads images, posts and classifies live", async () => {
    const page = await browser.newPage();
    try {
      const target = makeTarget("/groups/normal/");
      const status = await publishToGroupOnPage(page, target);
      expect(status).toBe("live");
      const raw = await page.$eval("#posted-data", (element) => element.textContent ?? "{}");
      const posted = JSON.parse(raw) as { text: string; imageCount: number };
      expect(posted.imageCount).toBe(2);
      expect(posted.text).toContain("Nội dung test");
      expect(posted.text).toContain("Dòng 2");
      expect(posted.text).toContain("https://example.com/bai-viet");
      expect(await detectAccountIssue(page)).toBeNull();
    } finally {
      await page.close();
    }
  }, 20_000);

  test("fills text via Input.insertText when the document is not focused (background window)", async () => {
    const page = await browser.newPage();
    try {
      await page.evaluateOnNewDocument(() => {
        Document.prototype.hasFocus = () => false;
      });
      const target = makeTarget("/groups/normal/");
      const status = await publishToGroupOnPage(page, target);
      expect(status).toBe("live");
      const raw = await page.$eval("#posted-data", (element) => element.textContent ?? "{}");
      const posted = JSON.parse(raw) as { text: string; imageCount: number };
      expect(posted.text).toContain("Nội dung test");
      expect(posted.text).toContain("Dòng 2");
      expect(posted.text).toContain("https://example.com/bai-viet");
      expect(posted.imageCount).toBe(2);
    } finally {
      await page.close();
    }
  }, 20_000);

  test("classifies pending approval posts", async () => {
    const page = await browser.newPage();
    try {
      const target = makeTarget("/groups/pending/");
      target.imagePaths = [];
      const status = await publishToGroupOnPage(page, target);
      expect(status).toBe("pending");
    } finally {
      await page.close();
    }
  }, 20_000);

  test("throws AccountBlockedError on checkpoint page", async () => {
    const page = await browser.newPage();
    try {
      const target = makeTarget("/checkpoint/");
      let caught: unknown = null;
      try {
        await publishToGroupOnPage(page, target);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AccountBlockedError);
    } finally {
      await page.close();
    }
  });

  test("detects group-level posting restriction", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${baseUrl}/groups/restricted/`, { waitUntil: "domcontentloaded" });
      const restriction = await detectGroupRestriction(page);
      expect(restriction).toContain("không thể đăng");
      expect(await detectAccountIssue(page)).toBeNull();
    } finally {
      await page.close();
    }
  });
});
