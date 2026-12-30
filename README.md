# Facebook Group Publisher

Công cụ local 1 người dùng: đăng một nội dung lên nhiều Facebook Group bằng trình duyệt Chrome/Edge đã đăng nhập. Đóng gói thành 1 file `.exe` cho Windows x64.

> **Cảnh báo:** Meta đã bỏ Groups API (Graph API v19, gỡ khỏi mọi version ngày 22/4/2024). Tool tự động hoá qua trình duyệt bằng session của bạn nên không được Meta cho phép chính thức; có rủi ro checkpoint/hạn chế/khóa tài khoản. Chỉ dùng với tài khoản và Group của bạn. Xem `docs/adr/0001-browser-automation-for-group-posting.md`.

## Chạy bản dựng sẵn

- File chạy: `dist/facebook-group-publisher.exe` (Windows x64). Copy **chỉ file exe** sang máy Windows khác là chạy được, không cần cài Node/Bun/DB; máy đích chỉ cần Chrome hoặc Edge.
- Lần chạy đầu tự tạo thư mục `data/` cạnh exe: `app.db` (SQLite), `images/`, `screenshots/`, `chrome-profile/`. Muốn mang dữ liệu/phiên đăng nhập sang máy khác thì copy cả `data/`; mỗi máy có lịch sử và bộ đếm giới hạn riêng. Nếu chỉ muốn chuyển danh sách Group + Cụm, dùng **Xuất CSV** ở tab Nhóm rồi **Nhập CSV** ở máy mới.
- App tự mở UI trên trình duyệt mặc định (localhost, không cần login). Bấm **Thoát** trong UI hoặc chỉ cần đóng tab UI (đóng hết các tab đang mở app) là server tự tắt sau khoảng 3 giây; tải lại trang không làm tắt app.
- Tool không lưu mật khẩu Facebook. Lần đầu bấm **Mở Chrome/Edge để đăng nhập**, đăng nhập thủ công trong cửa sổ Chrome/Edge của tool (xử lý 2FA/checkpoint tay), rồi bấm **Kiểm tra lại**.
- Cửa sổ Chrome/Edge của tool chạy nền ngoài màn hình khi kiểm tra phiên/đăng bài để không che hay cướp focus cửa sổ làm việc của bạn; cửa sổ chỉ hiện khi bấm **Mở Chrome/Edge để đăng nhập** hoặc khi phiên chưa đăng nhập. Muốn thấy cửa sổ như cũ, đặt `FB_BROWSER_VISIBLE=1`. Muốn không có cửa sổ luôn (headless), đặt `FB_BROWSER_HEADLESS=1`: tool chạy headless khi đăng bài, tự chuyển sang cửa sổ Chrome/Edge thật khi cần đăng nhập/2FA rồi giữ cửa sổ ở chế độ nền (offscreen) sau khi đăng nhập.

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
- `FB_BROWSER_PATH`: chỉ định Chrome/Edge thủ công.
- `FB_BROWSER_VISIBLE=1`: hiện cửa sổ Chrome/Edge khi chạy (mặc định chạy nền ngoài màn hình để không che cửa sổ làm việc; chỉ hiện khi mở đăng nhập).
- `FB_BROWSER_HEADLESS=1`: chạy Chrome/Edge headless (không cửa sổ) khi kiểm tra phiên/đăng bài; khi cần đăng nhập/2FA tự đóng bản headless, mở bản headful để bạn đăng nhập rồi giữ cửa sổ offscreen. Nếu đặt cùng `FB_BROWSER_VISIBLE=1` thì `FB_BROWSER_VISIBLE=1` thắng.
- `FB_DELAY_MIN_MS` / `FB_DELAY_MAX_MS`: override delay (dùng cho test/dev; mặc định 30000–60000ms).
- `FB_MOCK_DELAY_MS`: thời gian giả lập mỗi lần đăng của mock.

Cấu trúc chính:

- `src/server.ts`: Bun server, API, phục vụ UI nhúng, khởi chạy app.
- `src/store.ts`: SQLite (`bun:sqlite`), schema + queries.
- `src/engine.ts`: CampaignEngine (variant assignment, delay, pause/cancel, stop rules).
- `src/poster/`: `pageAutomation.ts` (DOM Facebook + mock DOM test), `browserSession.ts`, `facebookPoster.ts`, `mockPoster.ts`.
- `ui/`: React + Vite UI tiếng Việt (4 tab Nhóm / Soạn nội dung / Chạy / Lịch sử).
- `tests/`: core, engine, API, Facebook DOM automation trên trang mock.
- Tài liệu: `GLOSSARY.md`, `docs/adr/`, `.scratch/group-publisher/spec.md`.

## Lưu ý kiểm thử với Facebook thật

Automation DOM đã được test trên trang mock (Chrome thật, thao tác composer/text/ảnh/nút Đăng/checkpoint/pending). Chưa thể test với tài khoản Facebook thật trong môi trường tự động. Lần đầu nên chạy thử 1 Group với nội dung đơn giản, quan sát cửa sổ Chrome; nếu Facebook đổi giao diện, cập nhật selector trong `src/poster/pageAutomation.ts` (các selector dựa trên role/aria-label/text Anh–Việt).
