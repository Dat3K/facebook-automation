# Facebook Group Publisher

Công cụ local 1 người dùng: đăng một nội dung lên nhiều Facebook Group bằng trình duyệt Chrome/Edge đã đăng nhập. Đóng gói thành 1 file `.exe` cho Windows x64.

> **Cảnh báo:** Meta đã bỏ Groups API (Graph API v19, gỡ khỏi mọi version ngày 22/4/2024). Tool tự động hoá qua trình duyệt bằng session của bạn nên không được Meta cho phép chính thức; có rủi ro checkpoint/hạn chế/khóa tài khoản. Chỉ dùng với tài khoản và Group của bạn. Xem `docs/adr/0001-browser-automation-for-group-posting.md`.

## Chạy bản dựng sẵn

- File chạy: `dist/facebook-group-publisher.exe` (Windows x64). Copy **chỉ file exe** sang máy Windows khác là chạy được, không cần cài Node/Bun/DB; máy đích chỉ cần Chrome hoặc Edge.
- Lần chạy đầu tự tạo thư mục `data/` cạnh exe: `app.db` (SQLite), `images/`, `screenshots/`, `chrome-profile/`. Muốn mang dữ liệu/phiên đăng nhập sang máy khác thì copy cả `data/`; mỗi máy có lịch sử và bộ đếm giới hạn riêng. Nếu chỉ muốn chuyển danh sách Group + Cụm, dùng **Xuất CSV** ở tab Nhóm rồi **Nhập CSV** ở máy mới.
- App tự mở UI trên trình duyệt mặc định (localhost, không cần login). Bấm **Thoát** trong UI hoặc chỉ cần đóng tab UI (đóng hết các tab đang mở app) là server tự tắt sau khoảng 3 giây; tải lại trang không làm tắt app.
- Tool không lưu mật khẩu Facebook. Lần đầu bấm **Mở Chrome/Edge để đăng nhập**, đăng nhập thủ công trong cửa sổ Chrome/Edge của tool (xử lý 2FA/checkpoint tay), rồi bấm **Kiểm tra lại**.
- Cửa sổ Chrome/Edge của tool chạy nền ngoài màn hình khi kiểm tra phiên/đăng bài để không che hay cướp focus cửa sổ làm việc của bạn; cửa sổ chỉ hiện khi bấm **Mở Chrome/Edge để đăng nhập** hoặc khi phiên chưa đăng nhập. Muốn thấy cửa sổ như cũ, đặt `FB_BROWSER_VISIBLE=1`. Muốn không có cửa sổ luôn (headless), đặt `FB_BROWSER_HEADLESS=1`: tool chạy headless khi đăng bài, tự chuyển sang cửa sổ Chrome/Edge thật khi cần đăng nhập/2FA rồi giữ cửa sổ ở chế độ nền (offscreen) sau khi đăng nhập.

## Cập nhật ứng dụng

- Bản `.exe` đã cấu hình nguồn cập nhật sẽ kiểm tra `latest.json` một lần lúc khởi động (chạy nền, không chặn giao diện); nút **Kiểm tra cập nhật** và nhãn phiên bản (`v1.0.0`) nằm trên thanh trên cùng.
- Luồng cập nhật: banner báo bản mới → **Tải bản mới** (hiện tiến độ, tải vào `data/updates/`) → **Cập nhật & khởi động lại** (app tự đóng, helper PowerShell đổi exe cũ thành `<tên-exe>.old`, thay exe mới rồi khởi động lại với cùng port `FB_PORT` và không mở tab mới; tab đang mở tự poll `/api/health` và reload khi thấy version mới).
- Cập nhật delta: nếu manifest có mục `patches` khớp phiên bản hiện tại **và** SHA-256 của file `.exe` đang chạy, app chỉ tải bản vá (thường vài KB–vài trăm KB thay vì ~117 MB), kiểm tra SHA-256 của bản vá, áp lên `.exe` hiện tại (định dạng `FGPATCH1`) rồi kiểm tra SHA-256 + kích thước file đích theo manifest đã ký. Nếu không có bản vá khớp, bản vá tải/áp lỗi hoặc `.exe` hiện tại bị chỉnh sửa, app tự động chuyển sang tải đầy đủ `.exe` và vẫn xác minh SHA-256 + chữ ký như cũ.
- Không thể cập nhật khi có Campaign đang chạy hoặc tạm dừng (nút bị chặn kèm thông báo): hãy hoàn tất hoặc hủy Campaign trước. Kiểm tra/tải bản mới vẫn dùng được.
- Nếu bản mới thoát ngay sau khi khởi động (tệp lỗi, thiếu quyền ghi...), helper tự khôi phục bản cũ và mở lại. Log ghi tại `data/updates/apply-update.log`. Bản `.old` được dọn 10 giây sau khi bản mới khởi động thành công. Thư mục chứa `.exe` phải ghi được (không đặt trong Program Files).
- Chạy bằng `bun run dev` (không phải bản `.exe`) vẫn kiểm tra/tải được nhưng không tự thay tệp; nút cập nhật bị ẩn kèm giải thích.
- Manifest và tệp tải phải dùng HTTPS; HTTP chỉ được phép với loopback (`127.0.0.1`/`localhost`) để thử nghiệm. Xem thêm `docs/adr/0004-self-update-and-delta-patch.md`.

### Cấu hình nguồn cập nhật

Điền vào `package.json` trước khi build (giá trị được nhúng vào `.exe`):

```json
"facebookGroupPublisher": {
  "updateUrl": "https://raw.githubusercontent.com/Dat3K/facebook-automation/main/latest.json",
  "updatePublicKey": "<base64 SPKI DER của khóa Ed25519>"
}
```

- Để trống `updateUrl` → nút kiểm tra cập nhật bị tắt. Đổi cấu hình phải build lại `.exe`.
- Khi phát triển/kiểm thử có thể ghi đè bằng biến môi trường `FB_UPDATE_URL` và `FB_UPDATE_PUBLIC_KEY`.
- Nếu có `updatePublicKey`, manifest **bắt buộc** có chữ ký Ed25519 hợp lệ. Nếu chưa cấu hình khóa, app chỉ kiểm tra SHA-256 qua HTTPS; nên dùng khóa ký cho bản phát hành thật.
- URL trong manifest phải là URL tuyệt đối dùng HTTPS.

Manifest (`latest.json`):

```json
{
  "version": "1.0.1",
  "url": "https://github.com/Dat3K/facebook-automation/releases/download/v1.0.1/facebook-group-publisher.exe",
  "sha256": "<64 ký tự hex thường>",
  "size": 117282304,
  "notes": "Mô tả thay đổi",
  "publishedAt": "2026-12-30T08:00:00.000Z",
  "patches": [
    {
      "fromVersion": "1.0.0",
      "fromSha256": "<SHA-256 của facebook-group-publisher.exe bản 1.0.0>",
      "url": "https://github.com/Dat3K/facebook-automation/releases/download/v1.0.1/facebook-group-publisher-1.0.0-to-1.0.1.patch",
      "sha256": "<64 ký tự hex của tệp bản vá>",
      "size": 3854
    }
  ],
  "patchesSignature": "<base64 Ed25519>",
  "signature": "<base64 Ed25519>"
}
```

- `version` dạng `x.y.z`, phải lớn hơn phiên bản hiện tại để có cập nhật; `size` là số byte; `notes`, `publishedAt`, `signature` có thể bỏ nếu không dùng khóa ký.
- `signature` là Ed25519 trên payload canonical (các dòng nối bằng `\n`, không có `\n` cuối): `facebook-group-publisher-update-v1`, `version`, `url`, `sha256`, `size`, `notes` (hoặc rỗng), `publishedAt` (hoặc rỗng).
- `patches` (tuỳ chọn, tối đa 16 mục, mỗi `fromVersion` một mục) liệt kê bản vá từ bản cũ lên bản trong manifest; `fromVersion` phải nhỏ hơn `version`.
- Nếu có `updatePublicKey` và manifest có `patches`, **bắt buộc** có `patchesSignature`: Ed25519 trên payload canonical `facebook-group-publisher-update-patches-v1`, `version`, `sha256`, `size`, rồi với từng bản vá đã sắp xếp theo `fromVersion`: `fromVersion`, `fromSha256`, `url`, `sha256`, `size` (mỗi giá trị một dòng). `bun run make-manifest` tự tạo cả hai chữ ký.
- Bản vá dùng định dạng nhị phân `FGPATCH1` (lệnh COPY từ `.exe` cũ + ADD dữ liệu nén deflate); khi áp dụng, app kiểm tra SHA-256 file gốc, SHA-256 bản vá, SHA-256 và kích thước file đích.

Quy trình phát hành:

```bash
# Một lần: sinh cặp khóa Ed25519 (hoặc dùng khóa đã có)
bun run make-manifest -- --generate-key
# Gán PUBLIC KEY vào package.json > facebookGroupPublisher.updatePublicKey;
# giữ PRIVATE KEY bí mật trong .update-signing-key (đã gitignore, không commit)

# Tăng "version" trong package.json (APP_VERSION đọc từ đây), rồi build
bun run build

# Tạo manifest (mặc định đọc dist/facebook-group-publisher.exe, ghi dist/latest.json)
FB_UPDATE_SIGNING_KEY="$(cat .update-signing-key)" bun run make-manifest -- \
  --url "https://github.com/Dat3K/facebook-automation/releases/download/vX.Y.Z/facebook-group-publisher.exe" \
  --notes "Mô tả thay đổi"

# Tạo kèm bản vá từ bản cũ (lặp lại --patch cho từng phiên bản muốn hỗ trợ)
FB_UPDATE_SIGNING_KEY="$(cat .update-signing-key)" bun run make-manifest -- \
  --url "https://github.com/Dat3K/facebook-automation/releases/download/vX.Y.Z/facebook-group-publisher.exe" \
  --patch "1.0.0|.tmp/old/facebook-group-publisher-1.0.0.exe|https://github.com/Dat3K/facebook-automation/releases/download/vX.Y.Z/facebook-group-publisher-1.0.0-to-X.Y.Z.patch" \
  --notes "Mô tả thay đổi"
```

Sau đó tạo GitHub Release `vX.Y.Z` với asset `facebook-group-publisher.exe` + các tệp bản vá `dist/facebook-group-publisher-*-to-*.patch`, rồi commit `latest.json` (bản đã ký) lên root nhánh `main`. Trên PowerShell, đặt khóa bằng `$env:FB_UPDATE_SIGNING_KEY="..."` trước khi chạy lệnh. `raw.githubusercontent.com` cache `latest.json` khoảng 5 phút nên có thể cần đợi trước khi bản cũ thấy manifest mới. Trên Windows, nếu `dist/facebook-group-publisher.exe` đang chạy thì không ghi đè được — build ra đường dẫn khác (ví dụ `.tmp/release/facebook-group-publisher.exe`) rồi upload file đó.

## Quy trình sử dụng

1. **Nhóm**: dán URL Group (mỗi dòng một URL dạng `facebook.com/groups/<id-hoặc-slug>`), lưu tên hiển thị, ghi chú, bật/tắt. Tạo **Cụm** để gom nhiều Group: bấm **+ Tạo cụm**, đặt tên và tick các Group; **Sửa cụm** để đổi tên/thành viên, **Xóa** cụm không xóa Group. Một Group có thể thuộc nhiều cụm.
   - **Xuất CSV / Nhập CSV**: xuất toàn bộ Group kèm Cụm ra `groups-YYYY-MM-DD.csv` (UTF-8, phân cách `;` để mở trực tiếp bằng Excel; cột `url;name;notes;enabled;clusters`, nhiều cụm cách nhau bằng `|`). Nhập CSV hiện bảng xem trước rồi mới ghi: thêm Group mới, cập nhật tên/ghi chú/bật-tắt của Group trùng URL, tạo/gộp Cụm (không xóa Group hay thành viên cụm không có trong file); tối đa 5.000 dòng mỗi file.
2. **Soạn nội dung**: nhập nội dung gốc, link tùy chọn (nối cuối bài, không first comment), chọn ảnh; tạo 1 hoặc nhiều Variant. 1 Variant = mọi Group nhận y hệt nội dung; nhiều Variant được xáo trộn để 2 Group liền kề không trùng. Bấm **Lưu nháp & sang Chạy**.
   - **Dùng lại nội dung cũ**: chọn một campaign đã có để điền lại nguyên nội dung, link, Variant và ảnh vào form soạn thảo (sửa được trước khi lưu thành nháp mới/cập nhật nháp hiện tại).
   - **Chọn ảnh đã tải lên**: mở thư viện ảnh trong `data/images/` để đính kèm lại các ảnh đã upload trước đó mà không cần chọn file lại.
3. **Chạy**: kiểm tra phiên đăng nhập → chọn nháp → tick cụm (chọn nhanh các Group đang bật trong cụm) và/hoặc tick từng Group lẻ, không giới hạn số Group → **Xem trước phân bổ Variant & cảnh báo** → **Bắt đầu đăng**.
   - Delay ngẫu nhiên 30–60s giữa các Group; 1 tab tuần tự; Pause/Cancel sau Group hiện tại.
   - Dừng ngay khi phát hiện checkpoint/khóa tài khoản; dừng sau 2 lỗi liên tiếp; không auto-retry.
   - Ngưỡng mềm 30 Group Post/ngày/tài khoản và 1 Group Post/Group/24h chỉ cảnh báo, không chặn.
   - Trạng thái Group Post: `live` (đã đăng), `pending` (chờ duyệt), `failed`, `skipped`.
4. **Lịch sử**: xem chi tiết từng campaign/Group Post, ảnh lỗi khi thất bại; **Dùng lại nội dung** tạo nháp mới với nguyên nội dung/Variant/link/ảnh của campaign cũ rồi mở ở tab Soạn nội dung để sửa hoặc đăng lại; **Thử lại N Group lỗi** tạo campaign mới với đúng các Group lỗi và chạy ngay.

## Phát triển

```bash
bun install
bun run dev                                 # chạy thật (Chrome/Edge + Facebook)
FB_AUTOMATION_MODE=mock bun run dev         # mock poster để test UI/flow không cần Facebook
bun run test                                # unit + API + mock DOM (Chrome thật)
bun run typecheck
bun run build                               # build UI (web-dist) + đóng gói exe vào dist/
```

Biến môi trường hữu ích:

- `FB_AUTOMATION_MODE=mock`: dùng MockPoster (Group có tên chứa `[pending]` → pending, `[fail]` → lỗi, `[blocked]` → checkpoint).
- `FB_DATA_DIR`: đổi thư mục dữ liệu (mặc định `data/` cạnh exe hoặc cạnh cwd khi chạy dev).
- `FB_PORT`: ép port server (mặc định port trống ngẫu nhiên).
- `FB_NO_OPEN=1`: không tự mở trình duyệt.
- `FB_UPDATE_URL` / `FB_UPDATE_PUBLIC_KEY`: override nguồn cập nhật và khóa công khai khi dev/test.
- `FB_BROWSER_PATH`: chỉ định Chrome/Edge thủ công.
- `FB_BROWSER_VISIBLE=1`: hiện cửa sổ Chrome/Edge khi chạy (mặc định chạy nền ngoài màn hình để không che cửa sổ làm việc; chỉ hiện khi mở đăng nhập).
- `FB_BROWSER_HEADLESS=1`: chạy Chrome/Edge headless (không cửa sổ) khi kiểm tra phiên/đăng bài; khi cần đăng nhập/2FA tự đóng bản headless, mở bản headful để bạn đăng nhập rồi giữ cửa sổ offscreen. Nếu đặt cùng `FB_BROWSER_VISIBLE=1` thì `FB_BROWSER_VISIBLE=1` thắng.
- `FB_DELAY_MIN_MS` / `FB_DELAY_MAX_MS`: override delay (dùng cho test/dev; mặc định 30000–60000ms).
- `FB_MOCK_DELAY_MS`: thời gian giả lập mỗi lần đăng của mock.

Cấu trúc chính:

- `src/server.ts`: Bun server, API, phục vụ UI nhúng, khởi chạy app.
- `src/store.ts`: SQLite (`bun:sqlite`), schema + queries.
- `src/engine.ts`: CampaignEngine (variant assignment, delay, pause/cancel, stop rules).
- `src/update.ts` + `src/patch.ts`: kiểm tra manifest ký Ed25519, tải/tái tạo exe (delta patch `FGPATCH1`), helper PowerShell thay tệp + rollback; `scripts/make-manifest.ts` tạo manifest/bản vá.
- `src/poster/`: `pageAutomation.ts` (DOM Facebook + mock DOM test), `browserSession.ts`, `facebookPoster.ts`, `mockPoster.ts`.
- `ui/`: React + Vite UI tiếng Việt (4 tab Nhóm / Soạn nội dung / Chạy / Lịch sử) + banner cập nhật.
- `tests/`: core, engine, API, Facebook DOM automation trên trang mock, patch/update.
- Tài liệu: `GLOSSARY.md`, `docs/adr/`, `.scratch/group-publisher/spec.md`.

## Lưu ý kiểm thử với Facebook thật

Automation DOM đã được test trên trang mock (Chrome thật, thao tác composer/text/ảnh/nút Đăng/checkpoint/pending). Chưa thể test với tài khoản Facebook thật trong môi trường tự động. Lần đầu nên chạy thử 1 Group với nội dung đơn giản, quan sát cửa sổ Chrome; nếu Facebook đổi giao diện, cập nhật selector trong `src/poster/pageAutomation.ts` (các selector dựa trên role/aria-label/text Anh–Việt).
