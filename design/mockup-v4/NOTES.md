# Bản mẫu vòng 4: ghi chú cho người code (pha 4)

Mở `index.html`, bấm "Bắt đầu từ Đăng nhập", hoặc mở thẳng từng màn theo luồng L0–L9. HTML/CSS tĩnh, không JS. Bảng trượt, menu ⋯, hộp xác nhận, báo "Đã …" và bảng chi tiết admin mở bằng `trang.html#id` (`:target`). Trong app thật dùng router và state thay cho `:target`.

Toàn bộ CSS ở `app.css` (một file). Phông ở `fonts/`.

## 1. Hướng thiết kế

"Sổ chợ" sáng sủa: nền xanh rất nhạt, mặt trắng, một màu xanh lá thương hiệu, chữ Be Vietnam Pro. Chỗ đậm nét duy nhất là câu "Việc nên làm bây giờ" cỡ lớn ở Hôm nay. Mọi thứ khác lặng: danh sách phẳng có vạch chia, không bóng đổ, không thẻ lồng thẻ.

Ba luật chống rối (spec mục 7):
- Mỗi màn tối đa **một** nút màu đặc (xanh, hoặc đỏ khi xác nhận bỏ/xoá). Màn nào có nút đặc ở thanh dưới dính thì không có thanh tab.
- Dòng danh sách không có hàng nút: ô tích hoặc chấm, chữ, giá trị, ›. Ngoại lệ duy nhất: dòng ở Dọn tủ có "Dùng hết" và "Bỏ".
- Sửa, ẩn, chia sẻ, lịch sử, chỉnh số, đánh dấu phổ biến, việc trưởng nhóm: trong ⋯ hoặc bảng chi tiết.

## 2. Token CSS (bảng B "Mòng két và nghệ", Hiệp chọn 11/12)

| Token | Giá trị | Dùng cho |
|---|---|---|
| `--leaf` | `#0e5a60` | mòng két: nút chính, tab đang mở, ô tích đã tích, công tắc bật |
| `--leaf-ink` | `#0a4448` | chữ liên kết, chữ nút phụ |
| `--leaf-wash` | `#e2efef` | nền thẻ Việc nên làm, chip/lựa chọn đang chọn, ảnh đại diện |
| `--leaf-line` | `#afcfd1` | viền thẻ Việc nên làm, vạch câu an toàn |
| `--paper` | `#fbf7ee` | nền trang (kem nhạt) |
| `--surface` | `#ffffff` | danh sách, bảng trượt, thanh đầu/dưới |
| `--ink` / `--ink-2` | `#1c2526` / `#4e5a5c` | chữ chính / chữ phụ (≥ 7:1 trên trắng) |
| `--line` / `--line-strong` | `#e6e0d4` / `#7e8884` | vạch chia / viền ô nhập (≥ 3:1) |
| `--accent` = `--accent-bar` = `--now-edge` | `#d99a1a` | vàng nghệ, **chỉ làm vạch**: mép trên 4px thẻ Việc nên làm, vạch tab đang mở ở thanh bên máy tính |
| `--seg-bg` / `--hover` | `#efe8da` / `#fcfaf5` | nền tab phân đoạn / dòng khi rê chuột |
| `--ok-text` | `#116932` | độ tươi "còn tươi", "có đủ đồ" (giữ xanh lá, không theo màu thương hiệu) |
| `--late` | `#b3261e` | **chỉ** độ tươi "đã quá hạn", số chưa đọc trên chuông, nút xác nhận bỏ |
| `--soon` / `--soon-dot` | `#9a5b00` / `#e0a100` | độ tươi "hôm nay, ngày mai", nhãn "thiếu n" |
| `--week-dot` | `#8fa096` | độ tươi "trong tuần" |

- Màu cảnh báo chỉ ở chữ và chấm 10px, không tô nền cả dòng (trừ dải trái 4px của khung "n món đã quá hạn" ở Tủ lạnh).
- Bo góc: `--r-frame` 12 (danh sách, thẻ, bảng trượt), `--r-control` 10 (nút, ô nhập), `--r-chip` 8 (chip, tab phân đoạn). Không có pill ngoài số trên chuông.
- Chữ: Be Vietnam Pro 400/600/700, cỡ 14 (phụ, nhãn), 16 (thân), 18 (dòng ở chợ, tiêu đề mục), `clamp(24px, 6.4vw, 28px)` (h1), `clamp(28px, 8vw, 36px)` (câu Việc nên làm, câu thống kê). Thân bài line-height 1.5. Số `tabular-nums`.
- Khoảng cách thang 4px: trong nhóm 8–12, giữa ô form 16, giữa khối 24.
- Icon: Lucide nét 1.75, cỡ 24 (thanh đầu, thanh tab), 20 (trong dòng, nút), 16 (mũi tên chip nhóm). Icon trơn luôn có `aria-label` + `title`.
- Chuyển động: chỉ khi mở bảng trượt (trượt lên 220ms, nền mờ 160ms) và báo "Đã …" (160–200ms). Tắt hết khi `prefers-reduced-motion`.

### Phông
`fonts/be-vietnam-pro-{400,600,700}-{latin,vietnamese}.woff2` (Google Fonts, giấy phép SIL OFL). Chép vào `public/fonts/`, copy khối `@font-face` ở đầu `app.css` vào `styles.css`. Tự host nên hợp CSP `'self'` và chạy offline. Service worker nên cache 6 file này.

## 3. Màn mockup → file cần sửa

| Mockup | File app | Ghi chú |
|---|---|---|
| `login.html`, `login-expired.html`, `#loi` | `ui-02-login.ts` | hết phiên: nhớ route cũ, đăng nhập xong quay lại |
| `register.html` | `ui-01-register.ts` | xong vào Hôm nay trường hợp 7 |
| `home.html`, `home-invite/shopping/expired/meal/ok/new.html` | `shell.ts` (`#/home`), `components.ts` | hàm chọn thẻ theo bảng 6a, xét từ trên xuống |
| `notifications.html` | `ui-10-inbox.ts` | nhắc hạn có "Dọn tủ ngay"; mới nhất là nút đặc, cũ hơn là nút viền |
| `account.html` | `shell.ts` (route mới `#/account`, chỉ là route client) | mở từ ảnh đại diện |
| `diet.html` | `ui-03-profile.ts` | công tắc "Chia sẻ với nhóm" = cấp/thu quyền BT-R01 |
| `family.html` | `ui-04-group.ts` | việc trưởng nhóm nằm trong bảng của từng người |
| `lists.html` | `ui-05-lists.ts` | |
| `list-draft.html`, `list-detail.html`, `list-mine.html` | `ui-06-list-detail.ts` | dấu tích lưu `localStorage` theo id danh sách (AC-03b) |
| `stow.html` | `ui-07-purchase-dialog.ts` | thành màn riêng, không còn hộp thoại |
| `inventory.html`, `fridge-add.html` | `ui-08-inventory.ts` | |
| bảng `#mon-*`, `#dung-*`, `#bo-*`, `#han-*`, `#chinh-*`, `#ls-*` | `ui-09-stock-change.ts` | lý do bỏ → mã API theo spec 6c |
| `clean.html` | `ui-08-inventory.ts` (chế độ dọn tủ) + `ui-09` | "Bỏ tất cả đồ quá hạn" = một lần gọi `discards` |
| `meal-plan.html`, `meal-pick.html`, `week-suggest.html`, `week-suggest-review.html` | `ui-11-meal-plan.ts` | A2, A3 |
| `shortage.html` | `ui-12-shortage.ts` | mở từ dòng "Thiếu n nguyên liệu" |
| `recipes.html`, `recipe.html` (+ `#da-nau`, `#menu`) | `ui-13-recipes.ts` | |
| `suggest.html`, `suggest-fallback.html`, `suggest-empty.html`, `suggest-clean.html` | `ui-14-ai-suggest.ts` | A1, A4 gọi cùng facade |
| chip "Của tôi", "Yêu thích", ♥, ⋯ ở `recipe.html` | `ui-15-collection.ts` | không còn màn riêng trên thanh điều hướng |
| `stats.html` | `ui-16-report.ts` | đếm số lần, không phần trăm |
| `admin-catalog*.html` | `ui-17-catalog-admin.ts` | 3 tab mẫu; Nhóm thực phẩm, Quy tắc dinh dưỡng dùng cùng mẫu |
| `admin-moderation.html` | `ui-18-moderation.ts` | |
| `admin-accounts.html` (+ `#vh-lan`) | `ui-19-admin-accounts.ts` | vô hiệu hoá luôn có bước xem trước |
| `admin-monitoring.html` | `ui-20-monitoring.ts` | |
| thanh đầu, thanh tab, chip "Đang xem", chuông, dải Cài app | `shell.ts`, `router.ts`, `styles.css` | |
| nút Cài app | `push-client.ts` (có sẵn hàm nhận biết iOS/standalone) | xem mục 5 |

## 4. Mẫu thành phần

**Thanh đầu** `.topbar` (56px, dính trên). Tab chính: ảnh đại diện trái (→ Tài khoản), chuông phải kèm `.badge`. Màn con: nút quay lại, `h1.topbar__title`, bên phải tối đa hai icon (♥, ⋯). Trên tab chính `h1` nằm trong `.head` của nội dung, dưới là chip "Đang xem" (`.scope`, mở bảng `#nhom`).

**Khung cuộn**: `body.app` cao đúng `100svh`; thanh đầu, thanh tab, thanh nút đứng yên, chỉ `.main` cuộn. Nhờ vậy không dòng nào nằm dưới thanh dưới (axe `target-size` không báo bị che). Mọi con của `.main` đặt `flex-shrink: 0`, thiếu dòng này các khối có `overflow: hidden` sẽ bị bóp về 0.

**Thanh tab** `.tabbar`: 4 ô Hôm nay, Đi chợ, Tủ lạnh, Bữa ăn, ở đáy. Mục thứ 5 `.tab--account` chỉ hiện từ 1024px. Màn con dưới 1024px không có thanh tab (HTML vẫn có, CSS ẩn bằng `.no-tabs`).

**Thanh nút dính đáy** `.actionbar`: chứa đúng một nút chính trọn chiều ngang, có thể kèm một dòng chú thích. Nằm dưới vùng cuộn, không đè dòng cuối.

**Dòng danh sách** `.list > li > a.row`: lưới `[chấm] [tên + dòng phụ] [giá trị] [›]`, cao ≥ 64px. Thiếu chấm thì thêm `.row--nolead`, không có › thì `.row--nochev` (để không chừa cột trống). Dòng thêm mới: `.row--add` với icon +.

**Dòng ở chợ** `.item`: `input.tick` 48×48 (vẽ ô 28px bằng ảnh nền SVG) + `a.item__body` (tên 18px, người được giao, số lượng, ›). Chạm ô = tích; chạm phần còn lại = mở bảng sửa. Đã tích: gạch ngang chữ bằng `:has(.tick:checked)`.

**Dòng có ô tích** `.checkrow` (duyệt gợi ý tuần, nguyên liệu thiếu): cả dòng là `label`, chạm đâu cũng tích.

**Dòng dọn tủ** `.crow`: tên + lượng + độ tươi, hai nút viền "Dùng hết", "Bỏ". Ở 320px hai nút xuống dưới tên.

**Thẻ Việc nên làm** `.now`: nhãn nhỏ "Việc nên làm bây giờ", câu `h2.now__title` cỡ lớn, lý do, (tuỳ trường hợp) chip món sắp hạn `.tag`, dòng người ăn, nút chính + tối đa một nút viền hoặc chữ, câu an toàn `.safety` khi là gợi ý món. ≥ 600px hai nút nằm ngang.

**Bảng trượt** `.sheet > .sheet__scrim + .sheet__panel`: tay kéo, tiêu đề + nút đóng (và ⋯ nếu cần), thân `.sheet__body` (gap 16), chân `.sheet__foot` (nút chính trọn ngang, "Huỷ" là nút chữ, gap 12). Cao hơn màn thì cả lớp cuộn, không cuộn trong panel. ≥ 900px thành hộp giữa màn rộng tối đa 520px. App: mở bằng state, `inert` cho phần sau, Esc và nền mờ đều đóng, trả focus về nút đã mở.

**Menu ⋯** là một bảng trượt chứa `ul.menu` (mỗi mục cao 56px, mục nguy hiểm `.danger` màu đỏ). Không dùng menu thả xuống nhỏ.

**Form** `.form`/`.field`: một cột, nhãn trên ô (14px đậm 600), ô cao 52px, gợi ý `.hint` dưới ô. Cặp duy nhất được nằm ngang: số lượng + đơn vị (`.pair`, hở 12px). Ô số có đơn vị cố định: `.qty` (ô + chữ đơn vị). Lựa chọn: `.choices > label.choice` (radio/checkbox phủ kín nút, cao ≥ 48, hở 12), `.choices--stack` khi có dòng giải thích. Ô xác nhận một mình: `label.check`.

**Báo xong** `.flash` (`role=status`, nền chữ đậm, có "Hoàn tác" khi đảo ngược được), hiện ở đầu nội dung.

**Admin** `body.adm`: thanh bên 248px; `.adm-body` = bảng + `.detail` 400px bên phải (≥ 1200px). 900–1199px: chi tiết trượt từ phải phủ màn. < 900px: thanh bên thành dải tab cuộn ngang. ≤ 600px: bảng thành danh sách phẳng (`thead` ẩn, ô có nhãn `data-l`), cột phụ `.hide-sm` ẩn.

## 5. Lưu ý cho người code

- **Một nút đặc mỗi màn** là luật kiểm được: đếm phần tử `a, button` có nền đậm (độ sáng < 0.5) đang hiện. Bảng trượt mở thì chỉ đếm trong bảng.
- **Không thêm route API.** Mọi màn dùng API sẵn có; `#/account` và các màn con chỉ là route client.
- **Dấu tích ở chợ** (Q-C3 = A): `localStorage` khoá theo id danh sách, xoá khi cất vào tủ thành công. Số trên nút "Cất vào tủ (n món)" = số món đã tích.
- **Cất vào tủ**: ô "Tôi đã kiểm tra hạn dùng" là `required`; mockup dùng `<form>` thật nên bấm Xác nhận khi chưa tích sẽ bị trình duyệt chặn. Món mua thiếu: dòng phụ màu cam "Mua 1/2 khúc. Khúc còn lại vẫn ở danh sách."
- **Ngày**: luôn hiện dd/mm (năm chỉ khi khác năm nay). Mockup dùng ô chữ `inputmode="numeric"` để ảnh chụp không ra mm/dd/yyyy; app có thể dùng `type=date` với `lang="vi"`, hiển thị vẫn dd/mm/yyyy.
- **Gợi ý cả tuần (A3)**: thanh tiến độ `role=progressbar` + `aria-busy`, gọi tuần tự từng ngày trống. 429 thì dừng, giữ phần đã có, hiện khung `.notice` "Dừng ở ngày k/7 … Thử lại sau N giây" và nút chữ "Thử lại ngày còn lại".
- **Người ăn**: dòng "Cho A, B và C. Đổi người ăn" mở bảng `#nguoi-an` (ô tích từng người, ghi rõ ai chưa chia sẻ dị ứng).
- **Cài app** (spec 7a): dải ở Hôm nay có "Cài app" (nút viền) và × (ẩn 14 ngày, lưu `localStorage`). Android/Chrome: bấm gọi `prompt()` của `beforeinstallprompt` (mockup `#cai-android` chỉ mô phỏng hộp của trình duyệt). iPhone Safari: bảng `#cai-ios` 2 bước có hình. Trình duyệt trong Zalo/Facebook, Firefox: `#cai-khac`. Đang chạy `display-mode: standalone` thì ẩn cả dải, dòng ở Đăng nhập và mục trong Tài khoản.
- **Thông báo đẩy**: chạm push mở `#/notifications` (giữ đường dẫn server hiện có). Thông báo nhắc hạn có nút "Dọn tủ ngay" mở chế độ dọn tủ của đúng nhóm trong payload.
- **Chip lọc và tab** trong mockup dẫn về chính trang (không giả lập dữ liệu lọc), trừ tab "Công thức", "Yêu thích" ở Thêm món dùng `:target`.
- **Chi tiết món, công thức** dùng chung một màn mẫu (Canh chua cá lóc).
- Ô tìm có icon kính lúp nằm trong ô: svg đánh `data-overlap-ok` để ui-audit C3 không báo chồng.
- Liên kết giữa câu ("Đổi người ăn", "Thêm dứa vào danh sách", các bước ở trường hợp 7) phải nằm trong `<p>` để được miễn luật vùng chạm 44px; liên kết đứng riêng thì cao ≥ 44px.
- Trong app, mở bảng trượt phải giữ vị trí cuộn của trang bên dưới; mockup dùng `:target` nên trình duyệt có thể nhảy.

## 6. Bản máy tính cho người dùng (vòng 4b, spec 7b, AC-16)

Dùng chung HTML với bản điện thoại, chỉ khác CSS theo khổ.

| Khổ | Bố cục |
|---|---|
| < 600px | điện thoại: thanh tab dưới, bảng trượt sát đáy |
| 600–1023px | **giữ thanh tab dưới**; nội dung căn giữa, tối đa 648px; bảng trượt sát đáy, rộng tối đa 560px |
| ≥ 1024px | thanh bên trái 232px (tên app, 4 mục, Tài khoản ở cuối); thanh đầu có chip "Đang xem" + chuông (ẩn ảnh đại diện); cột nội dung tối đa 720px |
| ≥ 1024px, màn `body.split` | thêm cột chi tiết bên phải `--pane: clamp(360px, 30vw, 440px)`; bảng trượt của trang hiện trong cột này, chưa chọn gì thì hiện `.pane-empty` |

- Màn `split`: `inventory.html`, `list-detail.html`, `list-mine.html`, `list-draft.html`, `meal-plan.html`. Các màn khác: bảng trượt thành hộp thoại giữa màn rộng tối đa 520px.
- Màn con (chi tiết món, cất vào tủ, dọn tủ…) ở máy tính vẫn có thanh bên, mục đang sáng là nhóm chứa màn đó.
- App thật: cột chi tiết là một vùng của route (vd `#/inventory/:id`), không phải hộp thoại; Esc đóng, focus chuyển vào cột khi mở.
- Ở máy tính, danh sách và cột chi tiết là hai vùng nên mỗi vùng được một nút đặc (vd "Dọn tủ" bên trái, "Dùng" bên phải).
- Lý do giữ thanh dưới ở 600–1023px: máy tính bảng vẫn dùng cảm ứng, thanh dưới dễ với bằng ngón cái. Thanh bên thu gọn chỉ còn icon thì phải rê chuột mới thấy nhãn, mà màn cảm ứng không rê được.

## 7. Bảng màu (vòng 4b): đã chọn B

Hiệp chọn bảng B. Token gốc `:root` trong `app.css` giờ là B (mục 2); mọi màn dùng B, không cần class. `themes.html` giữ làm tư liệu so sánh: cột A dùng `.theme-a`, cột C dùng `.theme-c`, hai class này chỉ có ý nghĩa trên trang đó. `home-b.html` (bản thử) đã bỏ vì giờ trùng `home.html`. Code thật chỉ cần token B, không cần mang `.theme-a`/`.theme-c` sang.

| Token | A. Lá chuối | B. Mòng két và nghệ | C. Bếp ấm |
|---|---|---|---|
| `--paper` (nền) | `#f4f7f4` | `#fbf7ee` | `#f7f1e6` |
| `--surface` | `#ffffff` | `#ffffff` | `#fffdf8` |
| `--ink` / `--ink-2` | `#16241b` / `#4c5b52` | `#1c2526` / `#4e5a5c` | `#2a211a` / `#5c5046` |
| `--leaf` (thương hiệu) | `#116932` | `#0e5a60` | `#6a4325` |
| `--leaf-ink` / `--leaf-wash` | `#0c5428` / `#e6f2e8` | `#0a4448` / `#e2efef` | `#553419` / `#f2e8dc` |
| `--accent` (vạch nhấn) | `#116932` | `#d99a1a` | `#5f6b23` |
| Tươi / sắp hạn / quá hạn | `#116932` / `#9a5b00` (chấm `#e0a100`) / `#b3261e` | giống A | giống A |

- Tỉ lệ tương phản từng cặp ghi ngay trên `themes.html`. Mọi cặp chữ đạt ≥ 4,5:1, viền ô nhập đạt ≥ 3:1.
- `--accent` chỉ dùng làm vạch: mép trên thẻ Việc nên làm (`--now-edge`, dày `--now-edge-w`), vạch tab đang mở (`--accent-bar`). Vàng nghệ của bảng B chỉ đạt 2,3:1 trên nền, và gần màu chấm "sắp hạn", nên tuyệt đối không dùng cho chữ, chấm hay biểu tượng.
- Ô tích vẽ bằng `border` trong suốt + `background-clip` để màu đi theo `--leaf`. Công tắc ở Hồ sơ ăn uống là ảnh SVG, đã vẽ lại màu `#0e5a60`; `meta theme-color` cũng là `#0e5a60` (manifest PWA cần `theme_color` cùng giá trị).
- Màu "tươi" giữ xanh lá `#116932` (`--ok-text`, `.dot--ok`) để không lẫn với màu thương hiệu mòng két: xanh lá là trạng thái thực phẩm, mòng két là hành động.

## 8. Lỗi từ thử trên iPhone thật (vòng 4b)

- Bảng cài app iPhone: Safari iOS 26 trở lên giấu Chia sẻ trong nút ba gạch/ba chấm cạnh ô địa chỉ. Bước 1 đã sửa chữ và hình, kèm một dòng cho iOS cũ (nút Chia sẻ ở thanh dưới). Không dùng ký tự ≡ hay ⋯ trong chữ vì Be Vietnam Pro không có hai ký tự này (chữ sẽ rơi về phông dự phòng).
- **Nút quay lại ở màn con trong app thật phải dùng lịch sử điều hướng** (`history.back()` khi trang trước thuộc app, nếu không có thì về trang cha theo route). Mockup trỏ cố định, ví dụ Thông báo mở từ Bữa ăn vẫn quay về Hôm nay; app không được làm vậy.
