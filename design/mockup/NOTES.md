# Quy tắc giao diện mới — ghi chú cho pha 4 (vòng 3)

Mockup: `index.html` liệt kê mọi màn. CSS mẫu: `mockup.css` (các lớp nhắc dưới đây đều có trong đó). Ảnh chụp: `screenshots/<màn>-html/<cỡ>-light[-full].png`.

Coder đưa các quy tắc này vào `public/styles.css` và `shell.ts`, rồi áp cho cả các màn chưa có mockup.

## 1. Token

- **Màu:** giữ bảng xanh lá hiện có (`#116932`, nền `#f3f7f2`, chữ `#132219`). **Chỉ theme sáng**, không làm theme tối. Màu chỉ dùng khi mang nghĩa: đỏ = quá hạn, cam = hôm nay hoặc mai, xám = trong tuần, xanh = đủ/đã xong. Đỏ chỉ ở chữ và chấm nhỏ, không tô nền đỏ cả khối (trừ hộp xác nhận bỏ đồ).
- **Bo góc (thang thu gọn):**

  | Token | Giá trị | Dùng cho |
  |---|---|---|
  | `--r-frame` | 12px | panel, khung danh sách, bảng, thẻ "Việc nên làm" |
  | `--r-control` | 10px | nút, ô nhập, ô chọn, hộp xác nhận |
  | `--r-small` | 8px | mục điều hướng, chip lọc, chip nhóm, chuông |
  | `--r-pill` | 999px | **chỉ** nhãn trạng thái (`.tag`) và số đếm trên chuông |

  Ánh xạ token cũ: `--radius-sm` 8, `--radius-md` 12, `--radius-lg`/`--radius-xl` hạ về 12, bỏ `--radius-pill` ở mọi thứ không phải nhãn trạng thái.
- **Chữ:** phông hệ thống (CSP `'self'`). Cỡ 13 / 14 / 16 / 18 / `clamp(22px…28px)`, đậm 400 / 600 / 700, số dùng `tabular-nums`.
- **Khoảng cách:** thang 4px. Trong nhóm 8–12px, giữa nhóm 16–24px.
- **Icon:** Lucide nét 1.8, cỡ 16 (›, ✓ trong ô chọn, mũi tên xuống) và 20. Icon trơn (chuông, quay lại, hiện mật khẩu) có `aria-label` + `title`.

## 2. Thanh đầu và tiêu đề trang

- Mỗi trang **một** `h1`. Điện thoại: nằm trong `.topbar` dính (56px). Desktop: thành đầu nội dung. Không lặp tiêu đề trong nội dung.
- Nút hành động chính của trang (ví dụ "+ Thêm thực phẩm") nằm **trên thanh đầu**, bên phải `h1` (`.topbar__action`). **Không dùng nút nổi.** Không phần tử nào đè lên dòng danh sách.
- Tổng quan không có `.topbar`: đầu trang là `.home-head` gồm "Chào Minh Anh" (h1) + ngày; chip nhóm (`.scope-chip`, chạm để mở bảng chọn nhóm) và chuông kèm số chưa đọc (`.bell`). Không thuộc nhóm nào: ẩn chip nhóm.
- Trang con (xử lý nhanh): nút quay lại ở đầu thanh. Khi có món được chọn, thanh thao tác ("Đã chọn 2 món: Dùng hết / Bỏ / Bỏ chọn") hiện **bên trong** thanh đầu dính, không thêm thanh dính thứ hai.

## 3. Điều hướng

- Điện thoại (< 900px): thanh dưới 5 ô **Tổng quan, Đi chợ, Kho, Bữa ăn, Thêm**. Admin 4 ô: Dữ liệu, Kiểm duyệt, Tài khoản, Giám sát. Ô đang mở: chữ đậm màu xanh + vạch 3px mép trên.
- **Bữa ăn** gom Thực đơn / Món ăn / Gợi ý bằng thanh tab, mặc định Thực đơn. **Thêm** mở bảng chọn: Thông báo, Báo cáo, Nhóm gia đình, Hồ sơ và dị ứng, Đăng xuất.
- Desktop (≥ 900px): sidebar 248px. **Nền sidebar kéo hết chiều cao trang** (`.sidebar` giãn theo lưới, phần trong `.sidebar__inner` dính `top:0`, cao `100svh`).
- Sau đăng nhập: USER vào `#/home`; ADMIN vào Dữ liệu nền.

## 4. Thanh tab

`.tabs`: một dòng, `overflow-x: auto`, không xuống dòng, mỗi tab cao 44px, tab đang mở gạch dưới 3px. Điện thoại: tràn sát hai mép để thấy tab bị cắt ở mép phải (biết là cuộn được).

## 5. Thanh công cụ

Ô tìm kiếm trọn dòng (icon kính lúp nằm cạnh ô nhập trong cùng khung, không chồng). Dòng dưới: chip lọc (`.chip`, bo 8px, `aria-pressed`, có số đếm). Desktop: `tìm kiếm | chip` một hàng. Nút thêm ở thanh đầu (mục 2).

## 6. Danh sách phẳng thay bảng→thẻ

- Dưới 900px: `ul.rows` nền trắng, ngăn bằng đường kẻ 1px; mỗi dòng là một liên kết `.row` cao ≥ 56px: trái tên + dòng phụ nhỏ, phải trạng thái + ›. Không thẻ trong thẻ, không cặp "Nhãn: giá trị", không dòng "Phiên bản".
- Dưới 600px tràn sát mép, không bo; từ 600px khung bo 12px. Từ 900px dùng `.table`.
- Trạng thái trên điện thoại: dòng bình thường chỉ chấm xanh (chữ cho trình đọc màn hình); dòng ngoại lệ hiện cả chữ.
- Thay quy tắc `table, tbody, tr, td { display:block }` ở `styles.css:2583`. Giữ nguyên chuỗi `@media(max-width:600px)` vì test đang khoá.

## 7. Panel

`.panel`: nền trắng, viền 1px, bo 12px, không bóng. Đầu panel: `h2` 18px trái, một liên kết hành động phải. Tối đa một nút chính mỗi panel.

## 8. Câu chữ

- Ngày `11/12/2026` hoặc tương đối: "Quá hạn 3 ngày", "Hết hạn hôm nay", "Còn 1 ngày". Không ISO, không enum tiếng Anh, không mã lô nội bộ, không ghi chú cho lập trình viên.
- Khen trước, số xấu sau và nhỏ: "Dùng kịp 21/24 món (88%)", dòng dưới "3 món phải bỏ vì hết hạn" màu xám, không đỏ.
- Lỗi đăng nhập: "Chưa đăng nhập được. Tên đăng nhập hoặc mật khẩu chưa đúng. Kiểm tra lại rồi thử lần nữa." / "Không kết nối được. Kiểm tra mạng rồi thử lại." / "Hãy mở app bằng địa chỉ <APP_BASE_URL>". `role="alert"` dưới tiêu đề form, ô sai `aria-invalid="true"`.

## 9. Tổng quan v2 (`#/home`)

Thứ tự (điện thoại): đầu trang gọn → **Việc nên làm bây giờ** → Độ tươi tủ lạnh → Bữa hôm nay → Đi chợ → Tháng này. Desktop ≥ 1100px: thẻ "Việc nên làm" trọn hàng (chữ trái, nút phải); dưới là 2 cột 1:1, trái Độ tươi, phải Bữa hôm nay / Đi chợ / Tháng này xếp chồng.

**Thẻ "Việc nên làm bây giờ"** (`.now`): một thẻ duy nhất, nền xanh nhạt, viền trái 4px, tiêu đề 22–28px, một nút chính. Chọn nội dung theo thứ tự:
1. Có danh sách đang mua và tôi có phần được giao → "Đi chợ cuối tuần nhà Minh Anh", tiến độ, nút cao 56px trọn ngang "Tiếp tục đi chợ, còn 5 món" (`home-shopping.html`). Khi đó ẩn panel Đi chợ.
2. Có đồ hết hạn hôm nay hoặc mai → món phủ nhiều món sắp hạn nhất (API tìm công thức theo độ phủ nguyên liệu): "Tối nay nấu canh chua cá rô", câu "dùng hết 4 trong 5 món sắp hạn", chip các món được dùng, nút "Xem cách nấu" + "Món khác".
3. Chỉ có đồ quá hạn → "Dọn 2 món đã quá hạn", nút "Xử lý nhanh" mở chế độ xử lý nhanh.
4. Không có gì gấp → bữa tiếp theo trong thực đơn.

(Thứ tự 2 và 3 đảo so với spec: xem `.team/decisions.md`, vòng 2.)

**Độ tươi tủ lạnh** (`.panel.area-fresh`):
- 3 ô số chạm được (`.fresh-tile`, cùng hàng, ngăn bằng đường kẻ, không phải thẻ riêng): Quá hạn (chấm đỏ), Hôm nay và mai (chấm cam), Trong 3–7 ngày (chấm xám). Số màu chữ thường, không tô đỏ. Mỗi ô mở Kho đã lọc sẵn.
- Tối đa 3 món gấp nhất (quá hạn trước, rồi theo hạn). Mỗi dòng: tên, "Quá hạn 3 ngày, 2 bó"; hai nút nhanh "Dùng hết" (POST `/scopes/:id/uses`) và "Bỏ" (POST `/scopes/:id/discards`). Sau khi bấm: dòng đổi thành "Đã ghi dùng hết trứng gà · Hoàn tác" trong 5 giây, không bật hộp thoại.
- Dòng cuối "Xem cả N món" (khi nhiều thì kèm "khoảng 1 phút") mở chế độ xử lý nhanh.

**Bữa hôm nay**: mỗi bữa một dòng (giờ, tên món, nhãn). Bữa thiếu đồ: chữ cam "Thiếu rau ngót" + nút "Thêm vào danh sách đi chợ". Chưa chọn món: chữ xám "Chưa chọn món".

**Đi chợ**: tên danh sách, tiến độ x/y, một dòng "Phần của bạn: …".

**Tháng này**: một dòng khen có dấu ✓, số bỏ phí nhỏ, xám. Không biểu đồ.

**Bỏ khỏi trang chủ**: khối Thông báo (thay bằng chuông), biểu đồ.

**Chế độ xử lý nhanh** (`home-quick.html`, trang con):
- Gom nhóm Quá hạn / Hôm nay / Ngày mai / Tuần này, mỗi nhóm một panel, đầu nhóm có chấm màu và số món.
- Mỗi dòng: ô chọn (vùng chạm 44px), tên + hạn, ba nút Dùng hết / Bỏ / Còn dùng được (PATCH `lots/:lotId`, mở chọn hạn mới).
- Nhóm Quá hạn có nút "Bỏ tất cả đồ quá hạn" → mở **hộp xác nhận ngay trong nhóm** (không phải hộp thoại che màn): kể tên các món, nút "Bỏ 3 món" (đỏ) và "Thôi". Gọi một lần POST `/discards` với nhiều lô.
- Sau mỗi thao tác: dòng đổi thành "Đã ghi … · Hoàn tác" tại chỗ.
- Chọn nhiều: thanh thao tác hiện trong thanh đầu dính (mục 2).

**Rỗng** (`home-empty.html`): panel "Bắt đầu trong 3 bước", bước 1 là "Nhập đồ đang có" (nút chính) vì đó là thứ làm trang chủ có ích ngay; tạo nhóm và lập danh sách là bước 2, 3.

**Đang tải** (`home-loading.html`): giữ đầu trang và tiêu đề các panel, thân là khung xương; `aria-busy="true"` + một dòng `role="status"` ẩn.

## 10. Chuyển động

Chỉ phản hồi nhấn nút (co 0.98 trong 120ms, `transform`) và nhịp mờ/rõ của khung xương khi tải (một animation, `opacity`, trong vùng `aria-busy`). Không hiệu ứng trang trí, không hiệu ứng khi cuộn. Bảng chọn "Thêm"/chọn nhóm khi làm thật: trượt lên 200ms, đóng 150ms. Tắt hết khi `prefers-reduced-motion: reduce`.

## 11. Tôi tự quyết (ghi đủ ở `.team/decisions.md`)

1. Ô "Món ăn" ở thanh dưới đổi thành "Bữa ăn", gom Thực đơn + Món ăn + Gợi ý.
2. Thẻ "Việc nên làm": gợi ý món cứu đồ sắp hạn xếp trước dọn đồ quá hạn.
3. Xác nhận "Bỏ tất cả" nằm ngay trong nhóm; thao tác một món thì không hỏi, chỉ cho hoàn tác.
4. Thanh thao tác khi chọn nhiều nằm trong thanh đầu dính, không có thanh dính ở đáy.
5. Giữ phông hệ thống; mã thực phẩm (TP-012) vẫn hiện ở Dữ liệu nền.
6. "Hoàn tác" [GIẢ ĐỊNH]: làm bằng cách gọi API ngược (ghi lại lô bằng PATCH/nhập lại) hoặc hoãn gửi 5 giây ở client. Nếu không có cách nào hợp lệ với API sẵn có, coder chọn hoãn gửi 5 giây.

## 12. Vòng 3 — toàn app, bấm được

Mở `index.html`, bấm "Bắt đầu bấm thử từ màn Đăng nhập". Mọi nút, thanh dưới, sidebar đều dẫn tới màn thật; bảng trượt và báo "Đã …" mở bằng `trang.html#id` (`:target`, không JS). Trong app dùng router và state thay cho `:target`.

### Màn mockup → file giao diện
| Mockup | File app |
|---|---|
| `register.html` | `ui-01` |
| `login.html`, `login-error.html` | `ui-02` |
| `profile.html` (+ bảng sửa, thêm/xoá dị ứng, thu hồi) | `ui-03` |
| `group.html` (+ mời, thành viên, rời nhóm, tạo nhóm) | `ui-04` |
| `lists.html` (+ bảng tạo danh sách) | `ui-05` |
| `list-detail.html` (chế độ đang ở chợ; tuỳ chọn, phân công, chia sẻ) | `ui-06` |
| `purchase.html` | `ui-07` |
| `inventory.html`, `lot.html`, `lot-add.html` | `ui-08` |
| bảng `lot.html#dung`, `#bo`, `#sua`, `#chinh` | `ui-09` |
| `notifications.html` | `ui-10` |
| `meal-plan.html` | `ui-11` |
| `shortage.html` | `ui-12` |
| `recipes.html`, `recipe.html` (+ `#da-nau`) | `ui-13` |
| `suggest.html` | `ui-14` |
| `collection.html` | `ui-15` |
| `report.html` | `ui-16` |
| `admin-catalog.html`, `admin-food.html` | `ui-17` |
| `admin-moderation.html` | `ui-18` |
| `admin-accounts.html` | `ui-19` |
| `admin-monitoring.html` | `ui-20` |
| `home*.html`, `more.html` | `#/home`, `#/more` trong `shell.ts` |

### Mẫu mới
- **Bảng trượt** `.sheet > .sheet__backdrop + .sheet__panel`: điện thoại sát đáy, ≥900px giữa màn. Cao hơn màn thì cả lớp cuộn, **không** đặt `overflow:auto` trong panel. App: mở bằng state, đặt `inert` cho phần trang phía sau, Esc và nền mờ đều đóng, trả focus về nút đã mở.
- **Báo xong** `.flash` (role=status) có Hoàn tác, hiện tại chỗ. Thao tác lưu, đánh dấu dễ hoàn tác thì không hỏi lại (vd "Lưu món" ở Gợi ý).
- **Form** `.form`, `.form-row` (2 cột tự gập, `align-items:start`), `.field`, `.choices`/`.choice` (radio/checkbox dạng nút, ô input phủ kín nút), `.choices--stack` khi lựa chọn có dòng giải thích hoặc ≥3 mục.
- **Fieldset**: `legend` để `float:left; width:100%` (tránh lỗi vẽ lại góc bo trong lớp phủ cố định).
- **Chi tiết** `.facts`/`.fact`, `.split` (2 cột ≥900px). **Biểu đồ** cột HTML `.bars` có `role="img"` + aria-label đọc đủ số.
- **Danh sách phẳng** `.catalog-list` dùng ở mọi danh sách; chỉ trong `.catalog-section` (Dữ liệu nền) mới đổi sang bảng ở ≥900px.
- **Tab giả lập**: tab khác của Dữ liệu nền dùng `:target` để hiện mô tả; app dùng route con.

### Lưu ý cho coder
- Ô ngày trong ảnh chụp hiện `mm/dd/yyyy` do trình duyệt chụp để tiếng Anh; app đặt `lang="vi"` và hiển thị ngày dd/mm/yyyy theo luật chung.
- Hạn dùng ở "Xác nhận đã mua" để trống có chủ đích, chỉ gợi ý ngày trong dòng hướng dẫn: người dùng phải nhìn nhãn.
- Khung xương `home-loading` chạy tối đa 6 nhịp 1s rồi dừng; tắt hẳn khi giảm chuyển động.
