# Giao diện v4: Đi chợ tiện lợi (mobile-first)

Nguồn: `.team/spec.md` (v4), `design/mockup-v4/NOTES.md`, `.team/decisions.md`, `.team/trace.md`. Bản phân tích đầy đủ (đánh giá tính năng, user story, luồng) có ở `design/phan-tich/index.html`. Mockup bấm được nằm ở `design/mockup-v4/index.html`.

## 1. Mục tiêu đợt làm lại

Ở vòng 3, giao diện có 19 màn và mỗi màn có quá nhiều nút: Chi tiết danh sách 22 nút, Dữ liệu nền 22, Nhóm 17, Công thức 16, Thực đơn 15, Kho 14. Thao tác hiếm dùng nằm ngang hàng với việc hằng ngày, các ô trong pop-up dính nhau, dùng trên điện thoại thấy rối.

Vòng 4 dựng lại giao diện từ luồng sử dụng của một gia đình:

```
Lên thực đơn → Ra danh sách thiếu → Đi chợ → Cất vào tủ (nhập hạn) → Nấu / dùng → Nhắc hạn → (đồ sắp hạn quay lại gợi ý món) → Lên thực đơn …
```

Phạm vi:
- giữ đủ 16 UC, mã FR/BR/UC để truy vết; chỉ đổi cách đi tới tính năng, không bỏ tính năng;
- chỉ sửa client (`src/presentation/web/client/*`, `public/styles.css`);
- không thêm route API (test khoá 95 route), không đổi DB, migration hay nghiệp vụ BR/GT;
- CSP `script-src 'self'; style-src 'self'`, DOM dựng bằng `createEl`/`textContent`.

## 2. Nguyên tắc mobile-first

1. Mỗi màn có tối đa một nút chính (nền đặc). Thao tác khác là nút viền hoặc chữ.
2. Dòng trong danh sách không có hàng nút: ô tích hoặc chấm, chữ, giá trị, dấu ›. Chạm dòng để mở chi tiết. Ngoại lệ duy nhất là Dọn tủ, mỗi dòng có "Dùng hết" và "Bỏ".
3. Thao tác hiếm dùng (sửa, ẩn, chia sẻ, lịch sử, chỉnh số, đánh dấu "Nhà hay nấu", việc trưởng nhóm) nằm trong menu ⋯ hoặc bảng chi tiết.
4. Bảng trượt và form: một cột, nhãn trên ô, ô cao ≥ 48px, cách nhau ≥ 16px. Chỉ cặp "số lượng + đơn vị" được nằm ngang (hở 12px). Nút chính trọn chiều ngang, "Huỷ" là chữ.
5. Vùng chạm ≥ 48px cho thao tác ở chợ, chữ danh sách ở chợ ≥ 18px.
6. Chip lọc và tab cuộn ngang trên một dòng.
7. Câu chữ đời thường: "tủ lạnh / đồ trong tủ" thay "kho / lô", "dùng / bỏ" thay "biến động / loại bỏ", "đang xem" thay "phạm vi". Không hiện mã nội bộ, giờ ISO hay lời lỗi gốc của máy chủ (lỗi đi qua `plainErrorText` ở `components.ts`).
8. Chỉ có theme sáng. Không có nút nổi đè nội dung, không lồng thẻ trong thẻ. Bo góc 8–12px.

### Hiển thị trên web máy tính

Máy tính dùng chung HTML với điện thoại, chỉ khác CSS theo khổ.

| Khổ | Bố cục |
|---|---|
| < 600px | Điện thoại: thanh tab dưới, bảng trượt sát đáy |
| 600–1023px | Giữ thanh tab dưới (máy tính bảng dùng cảm ứng); nội dung căn giữa, tối đa 648px |
| ≥ 1024px | Thanh bên trái 232px (4 mục + Tài khoản ở cuối); thanh đầu có chip "Đang xem" và chuông; cột nội dung tối đa 720px |
| ≥ 1024px, màn danh sách + chi tiết | Đi chợ, Tủ lạnh, Thực đơn có thêm khung chi tiết bên phải (`openSheet({variant:'pane'})`) thay cho bảng trượt |

Ở máy tính, cột danh sách và khung chi tiết là hai vùng nên mỗi vùng được một nút chính. Các màn khác mở bảng trượt thành hộp thoại giữa màn. Admin dùng cùng khung `.app` (lớp `app--admin`): thanh bên từ 1024px, ở ≤ 600px bảng thành danh sách phẳng, không cuộn ngang.

## 3. Theme "Chợ sớm"

Hiệp chọn bảng B (mòng két) ngày 11/12, đổi sang xanh lá tươi ngày 12/12, rồi duyệt giao diện "Chợ sớm" ngày 13/12 (mockup: https://claude.ai/artifact/VZRbT2p1nrrTD3AXMBw6t3). Mockup trong `design/mockup-v4/` vẫn là màu B. Token nằm ở `:root` trong `public/styles.css`.

Nguyên tắc "Chợ sớm": nút chính và nút xoá dùng nền nhạt + viền mảnh, không tô kín; thanh dưới điện thoại có 5 tab (thêm Tài khoản, ảnh đại diện trên thanh đầu ẩn đi); chip "Đang xem" luôn ở thanh đầu; nút Hiện/Ẩn nằm trong ô mật khẩu.

| Token | Giá trị | Dùng cho |
|---|---|---|
| `--leaf` | `#1e6b46` | Màu thương hiệu: tab đang mở, ô đã tích, công tắc bật, `theme_color` của manifest |
| `--leaf-ink` | `#145233` | Chữ liên kết, chữ nút phụ |
| `--leaf-wash` | `#e3efe7` | Nền nút chính, chip đang chọn, hộp ghi chú `.note` |
| `--leaf-line` | `#bfd8c8` | Viền nút chính, vạch câu an toàn |
| `--paper` | `#f5f6f1` | Nền trang (trắng ngà) |
| `--surface` | `#ffffff` | Danh sách, bảng trượt, thanh đầu/dưới |
| `--ink` / `--ink-2` | `#17201b` / `#55605a` | Chữ chính / chữ phụ |
| `--line` / `--line-strong` | `#e2e5dc` / `#7e8a82` | Vạch chia / viền ô nhập |
| `--accent` | `#1e6b46` | Vạch tab đang mở. Thẻ Việc nên làm nền `#eef5f0`, viền `#d3e4d8`, nút trong thẻ nền trắng |
| `--ok-text` | `#116932` | Độ tươi "còn tươi", "có đủ đồ" |
| `--soon` / `--soon-dot` | `#9a5b00` / `#e0a100` | Hôm nay – ngày mai, nhãn "thiếu n" |
| `--late` | `#b3261e` | Đã quá hạn, số chưa đọc trên chuông, nút xác nhận bỏ |

Màu thương hiệu (xanh lá #15803d) đậm hơn và khác sắc với màu "còn tươi" (#116932, luôn đi kèm chữ). Màu cảnh báo chỉ tô chữ và chấm, không tô nền cả dòng.

**Phông:** Be Vietnam Pro 400/600/700, tự host ở `public/fonts/` (6 file `woff2`, subset latin và vietnamese, giấy phép SIL OFL). Service worker (`public/sw.js`) cache 6 file này (`dctl-fonts-v1`) để chạy offline và vẫn hợp CSP `'self'`. Cỡ chữ: 14 (phụ), 16 (thân), 18 (dòng ở chợ), h1 `clamp(24px, 6.4vw, 28px)`, câu Việc nên làm `clamp(28px, 8vw, 36px)`.

## 4. Cấu trúc 4 tab và Tài khoản

Thanh dưới (điện thoại) hoặc thanh bên (máy tính) của USER có đúng 4 tab:

| Tab | Route | Nội dung |
|---|---|---|
| Hôm nay | `#/home` | Thẻ "Việc nên làm bây giờ", đồ sắp hạn, bữa hôm nay, dòng "Tháng này", lời mời nhóm |
| Đi chợ | `#/lists` | Các danh sách → một danh sách → Cất vào tủ |
| Tủ lạnh | `#/inventory` | Đồ trong tủ gom theo độ tươi, Thêm đồ, Dọn tủ |
| Bữa ăn | `#/plans` | Thực đơn tuần, Món ăn, Gợi ý món |

- Thanh đầu của tab chính có ảnh đại diện (mở Tài khoản), chip "Đang xem: <nhóm>" và chuông kèm số chưa đọc (mở Thông báo).
- Màn con có nút quay lại theo lịch sử điều hướng (`history.state.dctlDepth`), không trỏ cố định.
- **Tài khoản** (`#/account`) chứa: Hồ sơ ăn uống, Gia đình, Thống kê, Thông báo (công tắc "Nhắc hạn trên máy này"), Cài app, Đăng xuất.
- ADMIN đăng nhập vào khu quản trị, mặc định là Kiểm duyệt. Thanh bên có Kiểm duyệt, Dữ liệu nền, Tài khoản, Giám sát.

### Thẻ "Việc nên làm bây giờ" (Hôm nay)

Xét lần lượt, lấy dòng đầu tiên thoả (hàm `chooseTodayCard` ở `home-today.ts`):

| # | Điều kiện | Nút chính |
|---|---|---|
| 1 | Có lời mời vào nhóm chưa trả lời | Nhận lời |
| 2 | Có danh sách đang mua còn món của tôi hoặc chưa giao ai | Mở danh sách |
| 3 | Có đồ đã quá hạn | Dọn tủ |
| 4 | Có đồ hết hạn hôm nay hoặc ngày mai | Xem cách nấu (gợi ý A1) |
| 5 | Có bữa đã chốt hôm nay hoặc ngày mai | Xem món |
| 6 | Không có gì ở trên | Lên thực đơn |
| 7 | Tài khoản mới, chưa có dữ liệu | Hướng dẫn 3 bước |

## 5. Màn hình → file → UC/AC

File nằm ở `src/presentation/web/client/`.

| Màn | Route | File | UC | AC |
|---|---|---|---|---|
| Đăng ký | `#/register` | `ui-01-register.ts` | UC-01 | AC-12 |
| Đăng nhập, hết phiên | `#/login` | `ui-02-login.ts`, `auth-ui.ts` | UC-02 | AC-12, AC-15 |
| Hôm nay | `#/home` | `ui-home.ts`, `home-today.ts` | UC-07, UC-08, UC-11, UC-13, INT-01 | AC-01, AC-07 |
| Tài khoản | `#/account` | `ui-account.ts` | UC-02 | AC-02, AC-15 |
| Hồ sơ ăn uống | `#/profile` | `ui-03-profile.ts` | UC-03 | AC-02, AC-05 |
| Gia đình | `#/groups` | `ui-04-group.ts` | UC-04 | AC-02, AC-06 |
| Đi chợ (các danh sách) | `#/lists` | `ui-05-lists.ts` | UC-05 | AC-05, AC-06 |
| Danh sách đi chợ | `#/lists/detail` | `ui-06-list-detail.ts` | UC-05 | AC-03, AC-03b, AC-06 |
| Cất vào tủ | trong `#/lists/detail` | `ui-07-purchase-dialog.ts` | UC-06 | AC-04, AC-04b |
| Tủ lạnh | `#/inventory` | `ui-08-inventory.ts` | UC-07 | AC-08, AC-11, AC-16 |
| Dọn tủ | `#/inventory/clean` | `ui-08-inventory.ts`, `ui-09-stock-change.ts` | UC-07, UC-11 | AC-07 (A4), AC-08 |
| Màn cũ Dùng hoặc bỏ đồ | `#/inventory/change` | `ui-09-stock-change.ts` | UC-07 | AC-12 (giữ lại, xem mục 9) |
| Thông báo | `#/notifications` | `ui-10-inbox.ts`, `push-client.ts` | INT-01 | AC-08b |
| Thực đơn | `#/plans` | `ui-11-meal-plan.ts`, `meal-suggest.ts` | UC-08 | AC-07 (A2, A3), AC-07b, AC-10 |
| Nguyên liệu còn thiếu | `#/plans/shortage` | `ui-12-shortage.ts` | UC-09 | AC-10 |
| Món ăn | `#/recipes` | `ui-13-recipes.ts` | UC-10, UC-12 | AC-07 |
| Chi tiết món, Đã nấu | `#/recipes/detail` | `ui-13-recipes.ts`, `cook-use.ts` | UC-10, UC-07 | AC-11 |
| Gợi ý món | `#/recipes/suggestions` | `ui-14-ai-suggest.ts` | UC-11 | AC-07 |
| Yêu thích / Nhà hay nấu | `#/recipes/collection` | `ui-15-collection.ts` (gộp vào Món ăn) | UC-12 | AC-07 |
| Thống kê | `#/reports` | `ui-16-report.ts` | UC-13 | AC-02 |
| Dữ liệu nền | `#/admin/catalog` | `ui-17-catalog-admin.ts` | UC-14 | AC-14 |
| Kiểm duyệt | `#/admin/moderation` | `ui-18-moderation.ts` | UC-14 | AC-14 |
| Quản trị tài khoản | `#/admin/accounts` | `ui-19-admin-accounts.ts` | UC-15 | AC-14 |
| Giám sát | `#/admin/monitoring` | `ui-20-monitoring.ts` | UC-16 | AC-14 |
| Khung chung: thanh đầu, tab, chuông, chip "Đang xem" | | `shell.ts`, `router.ts`, `ui-kit.ts`, `admin-kit.ts`, `public/styles.css` | | AC-02, AC-05, AC-06, AC-13, AC-16 |
| Cài app | | `install-app.ts`, `push-client.ts` | | AC-15 |

## 6. Các luồng chính

**L0. Vào app.** Màn Đăng nhập nói ba việc app làm, form gọn trong một màn. Đăng ký xong quay về Đăng nhập. Hết phiên (401) thì báo nhẹ; đăng nhập lại đúng tài khoản cũ sẽ quay về trang đang xem. USER vào Hôm nay, ADMIN vào Kiểm duyệt.

**L1. Buổi sáng.** Mở Hôm nay, thấy một thẻ Việc nên làm theo bảng ở mục 4. Có đồ sắp hạn thì thẻ gợi ý món tối nay (A1). Cuối trang là dòng "Tháng này: n lần dùng, m lần bỏ do hết hạn", chạm vào mở Thống kê.

**L2. Lên thực đơn tuần.** Bữa ăn → Thực đơn. Ô bữa còn trống có "+" để chọn món từ Gợi ý (A2), Công thức hoặc Yêu thích. "Gợi ý cả tuần" (A3) gợi ý cho mọi ngày trống rồi cho duyệt. Dòng "Thiếu n nguyên liệu" mở bước xem trước rồi thêm vào danh sách đi chợ. Thực đơn còn Nháp thì nút chính là "Chốt thực đơn".

**L3. Ở chợ.** Mỗi mặt hàng chỉ có ô tích 48px, tên, số lượng. Tích một chạm, dấu tích lưu trên máy (localStorage) theo danh sách, tải lại không mất. Chip "Phần của tôi" lọc món được giao. Thêm món bằng ô gõ cuối danh sách. Danh sách tự làm mới, nếu người nhà vừa sửa cùng món thì app báo nhẹ và tải lại dòng đó.

**L4. Cất vào tủ.** Nút "Cất vào tủ (n)" mở màn xác nhận: mỗi món một dòng có lượng mua, hạn dùng gợi ý, chỗ cất. Phải tích "Tôi đã kiểm tra hạn dùng và chỗ cất" mới xác nhận được. App gửi lần lượt từng món, mỗi món có khoá chống gửi trùng. Món lỗi vẫn ở Chưa mua và được báo tên, mua thiếu thì phần còn lại vẫn ở danh sách.

**L5. Nấu ăn.** Chi tiết món → "Đã nấu" mở bước xem phần sẽ trừ (đồ gần hạn trước), cho sửa rồi mới trừ khỏi tủ. Dùng lẻ thì chạm món trong Tủ lạnh → "Dùng".

**L6. Nhắc hạn.** Chuông hoặc thông báo đẩy mở màn Thông báo. Nhắc hạn có nút "Dọn tủ ngay" mở Dọn tủ của đúng nhóm. Dọn tủ gom 3 nhóm: Quá hạn, Hôm nay – ngày mai, Trong tuần. Đồ còn hạn có "Dùng hết" và "Bỏ", đồ quá hạn chỉ có "Bỏ". Có "Bỏ tất cả đồ quá hạn" kèm bước xác nhận, và nút "Nấu gì để dùng hết mấy món này?" (A4).

**L7. Gia đình dùng chung.** Tài khoản → Gia đình: mời bằng tên đăng nhập, việc trưởng nhóm nằm trong bảng của từng người. Lời mời hiện ở Hôm nay. Hồ sơ ăn uống có công tắc chia sẻ dị ứng với từng nhóm. Chip "Đang xem" cho biết đang xem dữ liệu của ai.

**L8. Cuối tháng.** Tài khoản → Thống kê: khen trước ("dùng kịp n lần"), sau đó là số lần bỏ theo lý do. Chỉ đếm số lần, không cộng lượng, không phần trăm. Biểu đồ cột vẽ bằng SVG.

**L9. Quản trị (máy tính).** Thanh bên: Kiểm duyệt (mặc định), Dữ liệu nền, Tài khoản, Giám sát. Mỗi mục là bảng có lọc, chạm dòng mở khung chi tiết bên phải. Vô hiệu hoá tài khoản có bước xem trước, xoá danh mục qua hộp xác nhận.

## 7. Chỗ dùng AI

AI chỉ đề xuất, người dùng luôn là người bấm xác nhận. Mọi kết quả qua hậu kiểm BR-07 của server, có câu cảnh báo an toàn. Khi AI lỗi, app lùi về thư viện công thức và gắn nhãn "Chế độ dự phòng". Không có món phù hợp thì báo, không tự nới ràng buộc. Cả 4 chỗ dùng chung API sẵn có `POST /recipes/suggestions`.

| # | Chỗ dùng | Cách làm |
|---|---|---|
| A1 | Thẻ "Tối nay nấu gì" ở Hôm nay | Gợi ý theo tủ hiện tại, ưu tiên đồ sắp hạn. Người ăn mặc định là bản thân và thành viên trong nhóm; server báo có người chưa chia sẻ dị ứng thì gợi ý lại chỉ cho bản thân. Kết quả lưu tạm 60 phút trên máy (cùng ngày, cùng tập đồ sắp hạn) để không tốn lượt gọi |
| A2 | Ô bữa trống ở Thực đơn → Gợi ý | Ngày nấu là ngày của ô, cho phép món cần mua thêm |
| A3 | "Gợi ý cả tuần" | Mỗi ngày trống gọi một lần với `cookDate` của ngày đó, có tiến độ "Đang gợi ý k/7", bỏ món trùng tên trong tuần. Gặp 429 thì dừng, giữ phần đã có, cho "Thử lại ngày còn lại" sau N giây |
| A4 | Dọn tủ → "Nấu gì để dùng hết mấy món này?" | Mở màn Gợi ý với `preferFoodIds` và `prioritizeExpiry`, cho bỏ tích từng món ưu tiên rồi gợi ý lại |

Ngoài phạm vi, chỉ để đề xuất mở rộng: A5 gõ danh sách bằng câu (cần route mới), A6 chụp hoá đơn (OCR), A7 dự đoán sắp hết đồ.

## 8. PWA, nút cài app, thông báo đẩy

**Nút "Cài app"** (`install-app.ts`) hiện ở Đăng nhập, dải mỏng đầu Hôm nay và Tài khoản, khi app chưa được cài:
- Android, Chrome, Edge: bắt `beforeinstallprompt`, bấm nút thì hiện hộp cài của trình duyệt. Chưa có sự kiện này thì không hiện nút.
- iPhone, iPad Safari: mở bảng hướng dẫn 2 bước có hình (nút ba gạch hoặc ba chấm cạnh ô địa chỉ → Chia sẻ → Thêm vào MH chính; iOS cũ dùng nút Chia sẻ ở thanh dưới). Bảng giải thích rằng iPhone chỉ nhận nhắc hạn khi đã cài app.
- Trình duyệt trong Zalo, Facebook và Firefox di động: bảng "Mở bằng Chrome/Safari để cài".
- Đang chạy dạng đã cài (`display-mode: standalone`) thì ẩn hết. Tắt dải thì 14 ngày sau mới hiện lại.

**Thông báo đẩy:** bật hoặc tắt bằng công tắc "Nhắc hạn trên máy này" trong Tài khoản. Trên iPhone chưa cài app, công tắc thành nút "Cài app". Thông báo hiện ở khay của điện thoại, chạm vào mở `#/notifications` (giữ đường dẫn server có sẵn). Trong app, chuông trên thanh đầu hiện số chưa đọc.

Manifest: `public/manifest.webmanifest` (`display: standalone`, `theme_color: #15803d`).

## 9. Điểm lệch so với mockup

Các điểm dưới đây khác mockup vì API hiện có không hỗ trợ, trong khi đợt này không được sửa backend (nguồn: `.team/decisions.md`).

| Màn | Mockup | App thật | Lý do |
|---|---|---|---|
| Đăng ký | Xong vào Hôm nay | Xong quay về Đăng nhập | Giữ hành vi A01 đã có test |
| Hôm nay | Lời mời ghi tên người mời | "Bạn được mời vào nhóm X" | `InvitationView` không có người mời |
| Đi chợ | Dòng danh sách có "n món còn lại" | Không có | S01 không trả số món |
| Danh sách mới | Có "Ai xem được"; tạo danh sách rỗng | Tạo trong nhóm đang xem, bắt buộc "Món đầu tiên" | S03 không nhận danh sách 0 món; chia sẻ qua ⋯ |
| Danh sách | Đang lập dùng chấm, có nút "Bắt đầu đi chợ" | Luôn có ô tích | Trạng thái do server suy ra, không có API chuyển trạng thái |
| Bảng mặt hàng | Có ô Ghi chú | Không có | API mặt hàng không có trường ghi chú |
| Cất vào tủ | Hạn dùng điền sẵn | Hạn gợi ý ở client theo danh mục, có nhóm phải tự chọn | API không có hạn gợi ý trước khi mua |
| Tủ lạnh, Dọn tủ | Đồ quá hạn có "Dùng hết"; báo xong có "Hoàn tác" | Đồ quá hạn chỉ có "Bỏ"; không có Hoàn tác | Server chặn dùng đồ quá hạn (`EXPIRED_LOT`); không có lệnh đảo ngược |
| Thực đơn, Lưu món | Có "Hoàn tác" | Không có | API không có lệnh hoàn tác hay bỏ lưu |
| Món ăn | Lọc theo thời gian nấu, loại món | Chỉ "Có nguyên liệu" và các chip | R1 không có các trường này |
| Gia đình | "Đổi tên nhóm"; lời mời đã gửi có tên | Không đổi tên; lời mời ghi "Người được mời" | Không có API đổi tên; lời mời chỉ có mã người nhận |
| Tài khoản | Hiện email | Hiện "Đang xem: <nhóm>" | API phiên không trả email |
| Thông báo nhắc hạn | Thân thông báo | Chỉ tiêu đề, giờ, tên nhóm | Câu do server sinh có chữ "Lô", "kho", ngày ISO |
| Kiểm duyệt | Ô Tìm, cột "Gặp N lần", "Gợi ý", số chờ trên thanh bên | Không có | API không nhận `q`, không có số đếm |

## 10. Cách chạy app và test

Cần Node ≥ 22, Docker Desktop, file `.env` tạo từ `.env.example`. Postgres chạy trong container `dctl-pg`, có hai DB `dichotienloi_dev` và `dichotienloi_test`. Lệnh tạo container xem `README.md` hoặc `docs/Tai_Lieu_He_Thong.md`. Mặc định container mở cổng 5432; cổng bận thì `demo.bat` cho đặt `PG_PORT=55432`.

```bash
npm start              # build rồi chạy server, đọc .env (mặc định http://localhost:3000)
npm run seed:demo      # dữ liệu mẫu, chỉ trên DB dev
```

Trên Windows có thể chạy `demo.bat` (bật container, build, seed, khởi động server).

**Test:**

```bash
npm run test:unit      # unit, không cần DB
npm test               # toàn bộ, tự build trước; cần TEST_DATABASE_URL trỏ DB tên kết thúc bằng _test
```

- Test DB chạy `DROP SCHEMA public CASCADE`, nên không chạy hai lượt test DB song song.
- Test giao diện v4 nằm ở `tests/unit/ui/v4-*.test.ts`, tên test mang mã `AC-xx`.
- Smoke trên app thật: `tests/uat/smoke-v4.uat.mjs`, không nằm trong `npm test`. Cần server chạy ở cổng 4100 (nên đặt `LOGIN_RATE_LIMIT_MAX` và `AI_RATE_LIMIT_MAX` cao, AI để `mock`), Playwright (đặt `PLAYWRIGHT_MODULE` nếu dự án chưa cài) và biến `UAT_DEMO_PASSWORD` của tài khoản demo. Chạy `node tests/uat/smoke-v4.uat.mjs`, kết quả ghi ở `.team/ui-audit/app-v4/uat-smoke/`.
