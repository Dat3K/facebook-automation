import type { ElementHandle, Page } from "puppeteer-core";
import { AccountBlockedError, PostFailureError } from "../errors.ts";
import { composeFinalText } from "../core/text.ts";
import type { PostGroupTarget } from "./types.ts";

interface MatchSpec {
  description: string;
  selectors: string[];
  patterns?: string[];
  flags?: string;
  exact?: boolean;
  dialogOnly?: boolean;
  requireEnabled?: boolean;
}

const EDITOR_MATCH: MatchSpec = {
  description: "ô nhập nội dung bài viết",
  selectors: [
    '[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"]',
    'div[role="textbox"]',
  ],
  dialogOnly: true,
};

const ACCOUNT_ISSUE_PATTERNS: RegExp[] = [
  /we(?:'|’)?ve (?:suspended|restricted|locked) your account/i,
  /your account (?:has been|is|was|has) (?:temporarily )?(?:suspended|locked|restricted|disabled)/i,
  /you(?:'|’)?re temporarily blocked/i,
  /you are temporarily blocked/i,
  /temporarily blocked/i,
  /confirm your identity/i,
  /security check/i,
  /unusual activity/i,
  /account restricted/i,
  /tài khoản của bạn (?:đã bị|đang bị|bị)?\s*(?:tạm khóa|tạm thời bị khóa|khóa|hạn chế|vô hiệu hóa)/i,
  /tài khoản (?:của bạn )?(?:tạm thời )?bị (?:khóa|hạn chế)/i,
  /bạn (?:đang )?tạm thời bị (?:khóa|chặn)/i,
  /xác minh danh tính/i,
  /kiểm tra bảo mật/i,
  /hoạt động bất thường/i,
];

const GROUP_RESTRICTION_PATTERNS: RegExp[] = [
  /you (?:can(?:'|’)?t|cannot|are unable to) post in this group/i,
  /only (?:group )?admins can post/i,
  /you must be a member of this group to post/i,
  /this group (?:is|has been) (?:archived|restricted)/i,
  /bạn không thể đăng (?:bài )?(?:trong|vào) nhóm này/i,
  /chỉ (?:có )?quản trị viên (?:mới )?có thể đăng/i,
  /bạn cần tham gia nhóm để đăng bài/i,
  /bạn (?:đang )?bị hạn chế (?:đăng bài|khỏi nhóm)/i,
];

const PENDING_PATTERNS: RegExp[] = [
  /pending approval/i,
  /awaiting (?:admin )?approval/i,
  /needs approval/i,
  /post is pending/i,
  /[Đđ]ang chờ (?:phê )?duyệt/i,
  /chờ (?:phê )?duyệt/i,
  /bài viết (?:của bạn )?đang chờ/i,
];

const POST_ERROR_PATTERNS: RegExp[] = [
  /something went wrong/i,
  /có lỗi xảy ra/i,
  /đã xảy ra lỗi/i,
  /unable to post/i,
  /không thể đăng/i,
  /try again/i,
  /thử lại/i,
  /bạn không thể đăng/i,
  /we limit/i,
  /giới hạn/i,
];

function normalizeWhitespace(value: string): string {
  return value.replace(/[\u200b\u200c\u200d]/g, "").replace(/\s+/g, " ").trim();
}

async function readBodyText(page: Page, maxChars = 4000): Promise<string> {
  return page.evaluate((limit) => (document.body?.innerText ?? "").slice(0, limit), maxChars);
}

export async function detectAccountIssue(page: Page): Promise<string | null> {
  try {
    const pathname = new URL(page.url()).pathname.toLowerCase();
    if (
      pathname.startsWith("/checkpoint") ||
      pathname.startsWith("/recover") ||
      pathname === "/login" ||
      pathname.startsWith("/login.php")
    ) {
      return `Phát hiện trang kiểm tra/đăng nhập tài khoản: ${page.url()}`;
    }
  } catch {
    // about:blank or invalid URL has no account issue
  }
  const text = await readBodyText(page, 3000);
  for (const pattern of ACCOUNT_ISSUE_PATTERNS) {
    const match = text.match(pattern);
    if (match) return `Phát hiện checkpoint/khóa tài khoản: "${match[0]}"`;
  }
  return null;
}

export async function detectGroupRestriction(page: Page): Promise<string | null> {
  const text = await readBodyText(page, 4000);
  for (const pattern of GROUP_RESTRICTION_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return null;
}

async function findMatch(
  page: Page,
  spec: MatchSpec,
): Promise<ElementHandle<Element> | null> {
  const result = await page.evaluateHandle((matchSpec) => {
    const regexes = (matchSpec.patterns ?? []).map(
      (pattern) =>
        new RegExp(matchSpec.exact ? `^(?:${pattern})$` : pattern, matchSpec.flags ?? "iu"),
    );
    const roots: Element[] = [];
    if (matchSpec.dialogOnly) {
      for (const dialog of Array.from(document.querySelectorAll('div[role="dialog"]'))) {
        roots.push(dialog);
      }
    } else {
      roots.push(document.documentElement);
    }
    for (const root of roots) {
      const candidates = Array.from(root.querySelectorAll(matchSpec.selectors.join(",")));
      for (const candidate of candidates) {
        const style = window.getComputedStyle(candidate);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
          continue;
        }
        const rect = candidate.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (matchSpec.requireEnabled) {
          const ariaDisabled = candidate.getAttribute("aria-disabled");
          const disabled = (candidate as HTMLButtonElement).disabled === true;
          if (ariaDisabled === "true" || disabled) continue;
        }
        if (regexes.length === 0) return candidate;
        const element = candidate as HTMLElement;
        const text = (element.innerText ?? element.textContent ?? "").trim();
        const haystacks = [
          text,
          candidate.getAttribute("aria-label") ?? "",
          candidate.getAttribute("placeholder") ?? "",
          candidate.getAttribute("title") ?? "",
        ];
        if (regexes.some((regex) => haystacks.some((value) => regex.test(value)))) {
          return candidate;
        }
      }
    }
    return null;
  }, spec);

  const element = result.asElement() as ElementHandle<Element> | null;
  if (element) return element;
  await result.dispose();
  return null;
}

async function waitForMatch(
  page: Page,
  spec: MatchSpec,
  timeoutMs = 15_000,
): Promise<ElementHandle<Element>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const handle = await findMatch(page, spec);
    if (handle) return handle;
    await Bun.sleep(300);
  }
  throw new PostFailureError(`Không tìm thấy ${spec.description}`);
}

async function clickHandle(handle: ElementHandle<Element>): Promise<void> {
  await handle
    .evaluate((element) => {
      (element as HTMLElement).scrollIntoView({ block: "center", inline: "center" });
    })
    .catch(() => undefined);
  try {
    await handle.click({ delay: 40 });
  } catch {
    await handle.evaluate((element) => {
      (element as HTMLElement).click();
    });
  }
}

async function openComposer(page: Page): Promise<void> {
  const trigger = await waitForMatch(page, {
    description: "ô soạn bài của Group",
    selectors: ['[role="button"]', '[role="textbox"]', '[contenteditable="true"]'],
    patterns: [
      "write something",
      "create post",
      "start a post",
      "write a post",
      "viết gì đó",
      "bạn viết gì",
      "tạo bài viết",
      "chia sẻ nội dung",
      "bạn đang nghĩ gì",
    ],
  });
  try {
    await clickHandle(trigger);
  } finally {
    await trigger.dispose().catch(() => undefined);
  }
  // Facebook briefly mounts a composer skeleton dialog, then replaces it with the real
  // dialog (plus a small header dialog). Wait for the editor so scoped queries hit the live node.
  const editor = await waitForMatch(page, EDITOR_MATCH, 15_000).catch(() => null);
  if (!editor) {
    throw new PostFailureError("Không mở được cửa sổ soạn bài (không thấy hộp thoại tạo bài viết)");
  }
  await editor.dispose().catch(() => undefined);
}

async function clearEditor(page: Page, editor: ElementHandle<Element>): Promise<void> {
  await editor.evaluate((element) => {
    (element as HTMLElement).focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await page.keyboard.press("Backspace");
}

async function verifyEditorText(editor: ElementHandle<Element>, expectedText: string): Promise<boolean> {
  const actual = await editor.evaluate(
    (element) => (element as HTMLElement).innerText ?? element.textContent ?? "",
  );
  const expected = normalizeWhitespace(expectedText);
  const got = normalizeWhitespace(actual);
  if (!expected) return true;
  if (!got) return false;
  const prefix = expected.slice(0, Math.min(expected.length, 40));
  return got.includes(prefix) && got.length >= Math.min(expected.length, 8);
}

async function fillComposerText(page: Page, text: string): Promise<void> {
  const editor = await waitForMatch(page, EDITOR_MATCH, 15_000);

  try {
    const origin = new URL(page.url()).origin;
    await page
      .browser()
      .defaultBrowserContext()
      .overridePermissions(origin, ["clipboard-read", "clipboard-write"])
      .catch(() => undefined);

    await editor.click();
    await clearEditor(page, editor);

    let inserted = false;
    // navigator.clipboard.writeText đòi document phải focus; cửa sổ chạy nền không có focus
    // nên bỏ qua paste, nhập thẳng bằng Input.insertText thay vì bringToFront (tránh cướp focus).
    const documentFocused = await page.evaluate(() => document.hasFocus()).catch(() => false);
    if (documentFocused) {
      try {
        await page.evaluate((value) => navigator.clipboard.writeText(value), text);
        const modifier = process.platform === "darwin" ? "Meta" : "Control";
        await page.keyboard.down(modifier);
        await page.keyboard.press("KeyV");
        await page.keyboard.up(modifier);
        await Bun.sleep(250);
        inserted = await verifyEditorText(editor, text);
      } catch {
        inserted = false;
      }
    }

    if (!inserted) {
      await editor.click();
      await clearEditor(page, editor);
      const client = await page.createCDPSession();
      try {
        await client.send("Input.insertText", { text });
      } finally {
        await client.detach().catch(() => undefined);
      }
      await Bun.sleep(200);
      inserted = await verifyEditorText(editor, text);
    }

    if (!inserted) {
      await editor.click();
      await clearEditor(page, editor);
      await editor.evaluate((element, value) => {
        (element as HTMLElement).focus();
        document.execCommand("insertText", false, value);
      }, text);
      await Bun.sleep(200);
      inserted = await verifyEditorText(editor, text);
    }

    if (!inserted) {
      throw new PostFailureError("Không thể nhập nội dung vào ô soạn bài");
    }
  } finally {
    await editor.dispose().catch(() => undefined);
  }
}

async function waitForImagePreviews(page: Page, expectedCount: number): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const count = await page.evaluate(() => {
      const dialog = Array.from(document.querySelectorAll('div[role="dialog"]')).find((candidate) => {
        const rect = candidate.getBoundingClientRect();
        const style = window.getComputedStyle(candidate);
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (style.display === "none" || style.visibility === "hidden") return false;
        return Boolean(candidate.querySelector('[contenteditable="true"], [role="textbox"]'));
      });
      if (!dialog) return 0;

      // Facebook renders attached photos as <img> pointing at the pre-uploaded fbcdn URL
      // (not blob:/data:), alongside small static icons that must not be counted.
      const isPreviewUrl = (url: string) => {
        if (!url) return false;
        if (url.startsWith("blob:") || url.startsWith("data:")) return true;
        if (!url.startsWith("https://") && !url.startsWith("http://")) return false;
        if (url.startsWith("https://static.xx.fbcdn.net")) return false;
        return !url.includes("/rsrc.php");
      };
      const isPreviewSized = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width >= 80 && rect.height >= 80;
      };

      let count = 0;
      for (const image of Array.from(dialog.querySelectorAll("img"))) {
        if (!isPreviewUrl(image.currentSrc || image.src)) continue;
        if (isPreviewSized(image)) count += 1;
      }
      for (const element of Array.from(
        dialog.querySelectorAll('[style*="blob:"], [style*="data:image"]'),
      )) {
        if (isPreviewSized(element)) count += 1;
      }
      return count;
    });
    if (count >= expectedCount) {
      await Bun.sleep(1000);
      return;
    }
    await Bun.sleep(500);
  }
  throw new PostFailureError("Ảnh chưa tải lên xong trong thời gian chờ");
}

async function chooseImagesViaButton(page: Page, imagePaths: string[]): Promise<void> {
  const photoButton = await waitForMatch(
    page,
    {
      description: "nút thêm ảnh",
      selectors: ['[role="button"]', "button"],
      patterns: [
        "photo\\s*/\\s*video",
        "^photos?$",
        "add photos?",
        "ảnh\\s*/\\s*video",
        "thêm ảnh",
        "^ảnh$",
        "ảnh & video",
      ],
      dialogOnly: true,
    },
    15_000,
  );
  try {
    const chooserPromise = page.waitForFileChooser({ timeout: 15_000 });
    await clickHandle(photoButton);
    const chooser = await chooserPromise;
    await chooser.accept(imagePaths);
  } finally {
    await photoButton.dispose().catch(() => undefined);
  }
}

async function uploadImages(page: Page, imagePaths: string[]): Promise<void> {
  const inputs = await page.$$('div[role="dialog"] input[type="file"]');
  let imageInput: ElementHandle<HTMLInputElement> | null = null;

  for (const input of inputs) {
    const info = await input.evaluate((element) => ({
      accept: (element.getAttribute("accept") ?? "").toLowerCase(),
      multiple: (element as HTMLInputElement).multiple,
    }));
    const isVideoOnly = info.accept.includes("video") && !info.accept.includes("image");
    const isImageFriendly = info.accept === "" || info.accept.includes("image");
    if (isImageFriendly && !isVideoOnly) {
      imageInput = input as ElementHandle<HTMLInputElement>;
      break;
    }
    await input.dispose().catch(() => undefined);
  }

  if (imageInput) {
    const multiple = await imageInput.evaluate((element) => (element as HTMLInputElement).multiple);
    try {
      if (multiple || imagePaths.length === 1) {
        await imageInput.uploadFile(...imagePaths);
      } else {
        await imageInput.uploadFile(imagePaths[0]);
        for (const extraPath of imagePaths.slice(1)) {
          await chooseImagesViaButton(page, [extraPath]);
        }
      }
    } finally {
      await imageInput.dispose().catch(() => undefined);
    }
  } else {
    await chooseImagesViaButton(page, imagePaths);
  }

  await waitForImagePreviews(page, imagePaths.length);
}

async function clickPostButton(page: Page): Promise<void> {
  const postButton = await waitForMatch(
    page,
    {
      description: "nút Đăng",
      selectors: ['[role="button"]', "button"],
      patterns: ["post", "[Đđ]ăng", "[Đđ]ăng bài", "[Đđ]ăng bài viết"],
      exact: true,
      dialogOnly: true,
      requireEnabled: true,
    },
    30_000,
  );
  try {
    await clickHandle(postButton);
  } finally {
    await postButton.dispose().catch(() => undefined);
  }
}

async function waitForPostOutcome(page: Page): Promise<"live" | "pending"> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const issue = await detectAccountIssue(page);
    if (issue) throw new AccountBlockedError(issue);

    const state = await page.evaluate(() => {
      const visibleDialogs = Array.from(document.querySelectorAll('div[role="dialog"]')).filter(
        (dialog) => {
          const rect = dialog.getBoundingClientRect();
          const style = window.getComputedStyle(dialog);
          if (rect.width <= 0 || rect.height <= 0) return false;
          if (style.display === "none" || style.visibility === "hidden") return false;
          return Boolean(dialog.querySelector('[contenteditable="true"], [role="textbox"]'));
        },
      );
      const dialogText = visibleDialogs
        .map((dialog) => (dialog as HTMLElement).innerText ?? "")
        .join("\n");
      return {
        dialogVisible: visibleDialogs.length > 0,
        dialogText: dialogText.slice(0, 3000),
        bodyText: (document.body?.innerText ?? "").slice(0, 6000),
      };
    });

    const combinedText = `${state.dialogText}\n${state.bodyText}`;
    if (PENDING_PATTERNS.some((pattern) => pattern.test(combinedText))) {
      return "pending";
    }

    if (!state.dialogVisible) {
      await Bun.sleep(1200);
      const bodyText = await readBodyText(page, 6000);
      if (PENDING_PATTERNS.some((pattern) => pattern.test(bodyText))) return "pending";
      return "live";
    }

    for (const pattern of POST_ERROR_PATTERNS) {
      const match = state.dialogText.match(pattern);
      if (match) {
        throw new PostFailureError(`Facebook báo lỗi khi đăng bài: "${match[0]}"`);
      }
    }

    await Bun.sleep(500);
  }
  throw new PostFailureError("Hết thời gian chờ xác nhận đăng bài");
}

export async function publishToGroupOnPage(
  page: Page,
  target: PostGroupTarget,
): Promise<"live" | "pending"> {
  const finalText = composeFinalText(target.variantText, target.variantLink);
  await page.goto(target.groupUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await Bun.sleep(1500);

  const accountIssue = await detectAccountIssue(page);
  if (accountIssue) throw new AccountBlockedError(accountIssue);

  try {
    await openComposer(page);
  } catch (error) {
    if (error instanceof AccountBlockedError) throw error;
    const restriction = await detectGroupRestriction(page);
    if (restriction) {
      throw new PostFailureError(`Group không cho đăng bài: "${restriction}"`);
    }
    throw error;
  }

  if (finalText) {
    await fillComposerText(page, finalText);
  }
  if (target.imagePaths.length > 0) {
    await uploadImages(page, target.imagePaths);
  }
  await clickPostButton(page);
  return await waitForPostOutcome(page);
}
