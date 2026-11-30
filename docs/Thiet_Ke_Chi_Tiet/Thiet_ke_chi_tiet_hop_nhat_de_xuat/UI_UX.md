# Thiết kế giao diện và luồng chuyển màn hình

**Chu kỳ làm mới mặc định của bản thử (Q6/Q7):** UI-06 polling `UI_LIST_POLL_INTERVAL_MS=2000` khi tab hiển thị, một request đang bay, dừng khi ẩn tab hoặc nhận 401/403/404; UI-20 làm mới `UI_MONITOR_POLL_INTERVAL_MS=60000` khi tab hiển thị (dừng khi ẩn tab). Cấu hình chu kỳ polling được cấp qua `GET /client-config.js` cùng origin (không cần mở `unsafe-inline` trong CSP). Khung bố cục thực tế dùng Left Sidebar cố định trên Desktop (tách Shell `USER` và Shell `ADMIN`), Bottom Navigation + Drawer trên Mobile, Split-Screen cho `UI-01`/`UI-02` và biểu đồ SVG thuần trên `UI-16`/`UI-20`. UI-03 dùng nhánh `[BT-R01]` (cấp/thu hồi quyền dùng ràng buộc).

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

<a id="ui"></a>

**Đặc tả từng màn:** [UI-01–20](UI/README.md) · **Bản xem/chụp:** [Bộ hình giao diện](UI/index.html) · **Luồng:** [ST-00 và UF-01–06](UI/Luong_Chuyen_Man_Hinh.md).

## 6. Giao diện và chuyển màn hình

**Chuẩn dùng chung (slide 05):** mỗi màn có tiêu đề nhiệm vụ, scope dạng chữ trong shell người dùng, một hành động chính; admin dùng nav riêng trên cùng web, không hiển thị thanh kho. Nhãn theo Glossary, định lượng luôn đi kèm đơn vị. Nhãn hiển thị với focus rõ, dùng text bên cạnh màu, ưu tiên đọc/trỏ bàn phím; lỗi dưới field, vùng trạng thái thông báo cập nhật, đưa focus vào lỗi/hộp xác nhận và trả focus khi đóng. Mục tiêu 16px, tương phản chữ thường ≥4.5:1, vùng chạm đủ rộng (đề xuất 44px cho thao tác đi chợ). Desktop hiển thị bảng & panel; ≤600px dùng cột xếp và nút xác nhận cuối form, không bắt cuộn ngang để mua. Không thêm framework/UI app native. Mọi màn: tải lần đầu có placeholder, rỗng có hành động phù hợp, lỗi đọc có “Thử tải lại”, mất quyền dọn dữ liệu, xung đột không reset trắng form nếu còn quyền (hiển thị bản mới để so), đang ghi khóa nút, chỉ báo thành công theo response sau commit. Các chỉ tiêu này là thiết kế, chưa kiểm trợ năng/use-time trên UI chạy.

### 6.1. 20 nhóm màn hình: bố cục và control → operation

| UI / bố cục từ trên xuống | Input / nút · API và kết quả · lỗi và khôi phục |
|---|---|
| **01 Đăng ký** · [hình](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/UI/UI-01_Dang_ky.svg): form danh tính → mật khẩu → Đăng ký | A01; xác nhận khớp, 409 đưa lỗi cạnh email/tên, giữ tên không giữ mật khẩu; 201 liên kết UI-02, không auto-login. |
| **02 Phiên** · [hình](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/UI/UI-02_Dang_nhap_phien.svg): đăng nhập, banner hết phiên, dialog đăng xuất | A02/A03/A04; sai thông tin chung, 429 chờ; 200 USER → UI-05, ADMIN → UI-17. Logout mất mạng dọn riêng, báo “Chưa xác nhận đăng xuất trên máy chủ”. |
| **03 Hồ sơ và phạm vi** · bố cục nguồn TV1 §7.4 dùng cho phần hồ sơ, **thêm panel dưới đây** | A05–08/A26–27 + K01 tra rule, ràng buộc cứng/mềm, ghi raw chưa chuẩn kèm nhãn, xóa cần xác nhận; nút cho phép/thu hồi chỉ chính chủ, version profile; lỗi 409 tải lại, mất scope quay Cá nhân. |
| **04 Nhóm** · [hình](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/UI/UI-04_Nhom_loi_moi.svg): thông tin nhóm → người đang tham gia/lời mời của tôi → thao tác trưởng nhóm | A09–18/A28. Dialog mời nhận email/username; pending không hiện kho; từ chối/hết hạn tải lời mời. Chọn và xác nhận chuyển quyền bằng A18 trước khi rời; trưởng cuối xác nhận ngừng nhóm, hủy không gửi. |
| **05 Danh sách** · TV2 §7 wireframe UI-05: kỳ ngày/tuần → lọc/sắp → bảng list → form tạo | S01/S03–05 + K01 tra food/category/conversion; thêm ≥1 dòng hợp lệ, lượng>0; không có list mời Tạo, 422 lỗi theo dòng; ẩn sau hỏi, lịch sử giữ. |
| **06 Chi tiết list** · [mockup chính TV2](../ui/TV2_UI06.svg): scope/tên/kỳ → Chưa mua nhóm theo danh mục → Đã mua → phân công/chia sẻ | S02/S04–10, S00 trước S09; chọn đích và thấy dòng nguồn sẽ tách, hủy không ghi. Mua mở UI-07, không toggle. Polling khi tab hiện 2s; không đè form đang sửa, banner nếu có version mới; mạng lỗi nhãn có thể cũ. |
| **07 Xác nhận mua** · [mockup chính TV2, gồm màn hẹp](../ui/TV2_UI07.svg): nhu cầu → lượng thực, hạn, vị trí, kho đích cố định → xác nhận | S11. Hạn gợi ý không tự dùng; xác nhận vượt riêng bằng `confirmExcess`; mất phản hồi giữ cùng key/body, 201/200 đều hiển thị receipt rồi S02/I02; 404 dọn hộp. **Không dùng** hình TV5 UI07-Mobile còn khung “TV2 điền”. |
| **08 Kho** · [mockup chính TV2](../ui/TV2_UI08.svg): bộ lọc/tên → danh sách lô có lượng/hạn/vị trí → panel lô, nguồn | I01–05/I11; manual thêm food chuẩn; quá hạn đối soát có xác nhận+lý do; lỗi version tải lại metadata; guide có nhãn tham khảo không tự đổi hạn. Hẹp hiển thị từng lô như một hàng xếp dọc, không gộp lô. |
| **09 Biến động** · TV2 §7 UI-09: Lượng cần → FEFO/lựa lô → chọn lý do trên tab loại/correction → Xác nhận/Quay lại | I06–10. Xác nhận lượng thực, 409 refresh lô/FEFO, 422 sửa lượng/hạn/nguyên nhân; hiển thị stock snapshot mới chỉ sau 201/200 replay; không sửa lịch sử. |
| **10 Inbox** · TV2 §7 UI-10: lọc chưa đọc/loại → dòng có thời điểm → Đã đọc/Mở | N01/N02/N03; LOT → I02, ITEM → S02, lời mời → A13/A14. Rỗng khác lỗi; nếu 404 không còn đích, bỏ dữ liệu cũ, lọc lại, không “mở từ bản cache”. |
| **11 Kế hoạch** · [mockup TV4](../ui/TV4_UI11.svg): ngày/tuần → bữa → nguồn món/khẩu phần → lưu nháp/xác nhận | D1–6. Chọn món từ UI-13/14 vẫn là bản nháp form; tạo D2 rồi xác nhận qua D4, PUT toàn bộ slots; stale tải kế hoạch, H4 đổi nguồn nếu ngừng; lỗi sinh không mất bản lưu. |
| **12 Thiếu & danh sách** · panel mới bên dưới **thay TV4 UI-12 và nhánh “đủ” cũ** | E1/E2, chọn NEW/MERGE, hiển thị tác động cũ/mới, không ghi trước xác nhận; version/fingerprint đổi phải xem chênh lệch; NO_SHORTAGE có thể vừa ẩn dòng nguồn, tải S02. |
| **13 Tra cứu/chi tiết** · wireframe bên dưới | R1/R2, đổi khẩu phần/date và hiển thị có/thiếu/không xác minh; rỗng đổi lọc; lỗi kho không thành 0, lịch sử đọc D3; chọn Đã nấu → I06, không tự trừ. |
| **14 Gợi ý AI** · wireframe và mockup kết quả bên dưới | A11 (chọn người), K01 (tùy chọn chuẩn), R3, R4, D2/D4 khi chính thức lưu plan tại UI-11. Không cho kết quả đang chờ/không xác minh tự lưu; 422 dọn candidate và liên kết UI-03 hướng tự cấp; 429 chờ, 503 thử lại chủ động; 200 fallback/rỗng phân biệt. |
| **15 Bộ sưu tập** · wireframe bên dưới | Tab R5 theo kind, R6 favorite actor, R7 popular scope; không rank. Version stale đọc lại; bản AI lưu về Cá nhân, nếu còn ở group chỉ thông báo liên kết chuyển scope do chính người dùng chọn. |
| **16 Báo cáo** · [bố cục TV4](../ui/TV4_UI16.svg): lọc → tab mua/dùng/lãng phí → bảng quá hạn hiện tại | F1. Giữ đơn vị/nhóm tách biệt, nguồn lỗi “Chưa tải được báo cáo”; khi 200 và kỳ rỗng có nhãn “Không có phát sinh trong kỳ”; quá hạn còn tồn luôn ghi `asOf` hiện tại, không nhập chung total. |
| **17 Dữ liệu nền** · [bộ hình TV5, tab UI17](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/ui/giao_dien/index.html): tab dữ liệu/đơn vị/quy đổi/quy tắc/công thức → list → chi tiết/preview | C01–14. Preview không lưu; 422 field sai, 409 đã tham chiếu cho phép chủ động chọn Ngừng; publish recheck ACTIVE, đã ngừng vẫn nhìn revision cũ. Không auto retry POST. |
| **18 Hàng đợi kiểm duyệt** · [mockup TV5](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/ui/giao_dien/png/12_UI18-KiemDuyet.png): hàng chờ → đoạn gắn cờ → chọn quyết định | M01–03; encode raw text, hiển thị version/ảnh hưởng; duyệt không công khai, lỗi chuẩn hóa giữ vụ mở, 409 tải detail trước khi quyết định. |
| **19 Tài khoản** · [bố cục TV1](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/UI/UI-19_Quan_tri_tai_khoan.svg): lọc → chi tiết → hành động | A19–25/A29. **Khóa**: dialog lý do, chỉ thu hồi phiên, không hiện kế nhiệm/đóng nhóm; **Vô hiệu hóa**: preview A29, hiển thị từng nhóm/kế nhiệm/ngừng, xác nhận riêng; 409 hiện lại preview và giữ lý do, không báo thành công sớm. |
| **20 Giám sát** · [bộ hình TV5, UI20](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/ui/giao_dien/index.html): khoảng đo → nguồn đo → danh sách cảnh báo → detail/note | O01–03; hiện nguồn thiếu/mốc cuối, PARTIAL khác MISSING, 0% chỉ khi có mẫu. Giữ nguyên/Đã nhận/Đã giải quyết; hai nút sau chỉ khi transition hợp lệ, giải quyết cần bằng chứng; 409 reload, 422 giữ form. Không nút chạy INT-01/sửa kho. |

### 6.2. Panel thay thế và các wireframe mới

Ký hiệu `[Nút]`, `( )` lựa chọn, `▾` danh sách chọn. UI-13–15 có hình dựng bằng PlantUML/Salt và bản chữ tương đương cho trình xem Markdown không render; mockup kết quả AI là bố cục tĩnh, không phải HTML/prototype. Ở bản hẹp các dòng dữ liệu xuống cột có nhãn riêng, nút chính không bị che; lỗi thay phần kết quả, không hiển thị bản cũ dưới lỗi 401/404/422 consent.

**UI-03 · Các nhóm được phép dùng ràng buộc (dưới form Hồ sơ):**

```text
Hồ sơ của tôi                                      Cá nhân ▾
[Khẩu vị]  [Dị ứng]  [Ràng buộc dinh dưỡng]      [Lưu hồ sơ]

Quyền dùng ràng buộc khi kiểm tra món ăn
Chỉ hệ thống dùng để kiểm tra. Thành viên không xem hồ sơ.
Gia đình A   Chưa cho phép           [Cho phép…]
Gia đình B   Đang cho phép            [Thu hồi…]

Hộp xác nhận: Thu hồi cho Gia đình B?
Các đề nghị đang chờ sẽ không dùng quyền cũ.    [Hủy] [Thu hồi]
```

Panel ghi bằng A27, tải A26/A05 khi đổi hoặc xung đột. Rỗng “Bạn chưa tham gia nhóm”; xác nhận/thu hồi không tự sửa hồ sơ của người khác. Lưu raw constraint hiển thị “Chờ chuẩn hóa — chưa dùng để kiểm tra dị ứng”, không cho UI-14 tự bỏ người chưa có consent.

**UI-12 · Đối chiếu phần thiếu và tác động ghi:**

```text
Nguyên liệu còn thiếu — Kế hoạch 20/11       Gia đình A ▾
Kho đối chiếu 10:04 · phiên bản 19         [Tính lại]
Đích: (•) Chợ cuối tuần            ( ) Danh sách mới

Cà chua 20/11       Cần 500 g   Có 500 g   Cần mua 0 g
Thay đổi nếu xác nhận
  Chợ cuối tuần: sẽ ẩn dòng nguồn Cà chua 200 g Chưa mua.
  Giữ nguyên dòng thêm tay và dòng Đã mua.

[Quay lại, không ghi]                         [Xác nhận ẩn dòng]
```

Nếu đủ từ đầu không có dòng cũ, tiêu đề “Đủ nguyên liệu; không cần tạo danh sách” (cho phép kết thúc không gọi E2; nếu đã yêu cầu xác nhận thì 200 NO_SHORTAGE không tạo list). Khi thiếu và đổi đích, hiện song song tên cũ `Ẩn 200 g` và tên mới `Đặt 200 g`; `Hủy` bỏ preview không chạm hai bên. 409 yêu cầu E1 mới và tô dấu phần chênh, không tự gửi E2.

**UI-13 · Tra và xem công thức (hai vùng trên desktop, trang chi tiết ở hẹp):**

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
Công thức | Gia đình A ▾
}
{^"Tìm và lọc"
"Tên món…           " | [Tìm]
[Chọn nguyên liệu…] | [] Theo đồ đang có
}
{+
Kết quả theo độ phủ | Công thức đang xem
Canh rau · Nấu được | Cà chua nướng
Cà chua nướng · Cần bổ sung | {[Khẩu phần 2] | [Ngày 20/11] | [Đối chiếu]}
[Xem món] | Cà chua: cần 500 g, có 200 g, thiếu 300 g
. | Hướng dẫn: 1. Rửa, cắt. 2. Nướng chín.
. | {[Đưa vào kế hoạch] | [Yêu thích] | [Đặt phổ biến]}
. | [Ghi đã dùng…]
}
}
@enduml
```

```text
Công thức                                          Gia đình A ▾
[Tìm tên món________] [Nguyên liệu ▾] [Tìm theo đồ đang có □]

a. Có thể nấu: Canh rau               [Xem]
b. Cần bổ sung: Cà chua nướng · 300 g  [Xem]

Cà chua nướng       [Khẩu phần 2] [Ngày nấu 20/11] [Đối chiếu]
Nguyên liệu          Cần          Có trong kho     Thiếu
Cà chua              500 g         200 g            300 g
Hướng dẫn            1. Rửa, cắt.  2. Nướng chín.
[Đưa vào kế hoạch]  [Yêu thích]  [Đặt phổ biến]  [Ghi đã dùng…]

Nếu kho không tải được: Có/Thiếu = Chưa xác minh. [Tải lại kho]
```

Đổi khẩu phần R2; khi chọn R6 lấy profile.version từ A05 nếu cần, R7 đọc cờ/version từ R5 (list POPULAR kèm cờ cho recipe đang xem qua query `recipeId`). Món không còn dùng mới từ D3: nhãn Lịch sử; không đưa vào plan mới. Không có kết quả: đổi bộ lọc hoặc nút mở UI-14 (không gọi AI ngầm). Chuyển dùng kho phải nhập/xác nhận FEFO.

**UI-14 · Wireframe nhập yêu cầu:**

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
Gợi ý món ăn | Gia đình A ▾
}
{^"Người ăn"
[X] Tôi | [] Thành viên B | [] Thành viên C
Ràng buộc được kiểm cho tất cả người đã chọn.
}
{^"Nhu cầu"
Khẩu phần | "2       "
Ngày nấu | "20/11       "
[X] Ưu tiên nguyên liệu sắp hết hạn
[Thêm tùy chọn chuẩn…]
}
[Quay lại] | [Nhận gợi ý]
}
@enduml
```

```text
Gợi ý món ăn                                       Gia đình A ▾
Người ăn [Tôi ✓] [Thành viên B □] [Thành viên C □]
Dùng ràng buộc của tất cả người đã chọn, không bỏ người thiếu quyền.
[Khẩu phần 2]    [Ngày dự kiến nấu 20/11]
[Ưu tiên nguyên liệu sắp hết hạn ✓]
[Tùy chọn: nguyên liệu ưu tiên/tránh và quy tắc chuẩn ▾]
[Quay lại]                                    [Nhận gợi ý]
```

**UI-14 · Mockup kết quả đại diện** (fixture R3 đã hậu kiểm, desktop; bản hẹp xếp Có/Thiếu dưới Cần và đặt nút cuối):

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
<b>Gợi ý món ăn</b> | Gia đình A · 2 khẩu phần
}
{^"Chế độ dự phòng · Đối chiếu kho lúc 10:04, ngày 20/11"
Dịch vụ AI chưa phản hồi. Kết quả từ thư viện nội bộ.
}
{^"Cà chua nướng · Cần bổ sung"
Ưu tiên dùng 200 g cà chua sắp hết hạn.
{#
Nguyên liệu | Cần | Có | Cần bổ sung
Cà chua | 500 g | 200 g | 300 g
}
[Mở cách nấu] | [Lưu bản cá nhân] | [Đưa vào kế hoạch]
}
Kiểm tra nhãn thực phẩm trước khi nấu.
[Sửa yêu cầu] | [Gợi ý lại]
}
@enduml
```

```text
Gợi ý món ăn                              Gia đình A · 2 khẩu phần
Chế độ dự phòng · Đối chiếu kho lúc 10:04, ngày 20/11
Dịch vụ AI chưa phản hồi. Món dưới đây từ thư viện nội bộ.
──────────────────────────────────────────────────────────────────
Cà chua nướng                                          Cần bổ sung
Ưu tiên: dùng 200 g cà chua sắp hết hạn.
                 Cần               Có              Cần bổ sung
Cà chua          500 g             200 g           300 g
[Mở cách nấu ▾]      [Lưu bản cá nhân]     [Đưa vào kế hoạch]
──────────────────────────────────────────────────────────────────
Đã đối chiếu theo thông tin khai báo. Kiểm tra nhãn trước khi nấu.
[Sửa yêu cầu]                                            [Gợi ý lại]
```

| Trạng thái UI-14 | Vùng kết quả / hành động |
|---|---|
| Loading | “Đang đối chiếu kho và kiểm tra món…”; nút gửi disabled, đổi scope/đóng sẽ bỏ response cũ. |
| 200 `OK` (AI hoặc fallback) | Nhãn đúng nguồn, mốc dữ liệu, có/thiếu và lý do; R4 hoặc mở UI-11 còn cần xác nhận riêng. |
| 200 `EMPTY_INVENTORY` / `NO_MATCH` | “Chưa có nguyên liệu khả dụng” → Kho/Tra công thức; hoặc “Không có món phù hợp với ràng buộc đã chọn” (giữ nhãn dự phòng nếu có), không đề nghị nới dị ứng. |
| 422 quyền/hồ sơ người ăn | “Chưa thể kiểm tra đủ người ăn. Người ăn có thể tự chọn cho phép trong Hồ sơ.” → UI-03 của **chính mình** hoặc hướng dẫn yêu cầu họ thao tác; không cho người gọi chỉnh hộ hay tự loại người, không trả candidate. |
| 429 / 503 / 404 | Chờ theo `Retry-After` / tải lại chủ động / dọn scope theo UF-05; không hiện lại ứng viên cũ như mới. |

**UI-15 · Bộ sưu tập:**

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
Bộ sưu tập | Gia đình A ▾
}
{/
Yêu thích của tôi | Phổ biến trong Gia đình A
}
{#
Tên món | Trạng thái | Thao tác
Cà chua nướng | Đang sử dụng | {[Xem] | [Bỏ đánh dấu]}
Súp bí | Ngừng sử dụng · Lịch sử | {[Xem bản cũ] | [Bỏ đánh dấu]}
}
{^"Hộp xác nhận khi lưu từ UI-14"
Lưu món vào phạm vi Cá nhân?
[Hủy] | [Lưu bản cá nhân]
}
}
@enduml
```

```text
Bộ sưu tập                                         Gia đình A ▾
[ Yêu thích của tôi ]   [ Phổ biến trong Gia đình A ]
Cà chua nướng              Thư viện · Đang sử dụng
[Xem công thức]                         [Bỏ cờ phổ biến]
Súp bí                     Lịch sử · Ngừng sử dụng
[Xem thông tin đã lưu]                  [Bỏ yêu thích]
--- Khi lưu từ gợi ý ---------------------------------------------
Lưu “Cà chua nướng” vào phạm vi Cá nhân? [Hủy] [Lưu bản cá nhân]
```

Các dòng minh họa hai tab, không hiện nút cờ scope ở mục không có quyền. Trống yêu thích gợi mở UI-13, trống phổ biến nhắc đây là cờ nhóm, không có “top”. Lưu chỉ gửi candidate ID, sau 201/200 có liên kết personal; nếu mất mạng có thể nhấn lưu cùng candidate sau đối soát, không nhân bản. 409 tải cờ/profile theo scope; recipe ngừng chỉ bỏ cờ/đọc lịch sử được phép, không đề nghị dùng mới.

### 6.3. Sơ đồ tổng ST-00 và UF-01–06

Mũi tên trang = chuyển route; mở panel/dialog chỉ là context con, đóng trả về trang cha; `→` ở cột tại chỗ không phải route mới. Các liên kết admin không có đường đến kho người dùng.

```plantuml
@startuml
skinparam defaultFontName Arial
rectangle "UI-01 Đăng ký" as R
rectangle "UI-02 Phiên" as S
rectangle "Shell người dùng\nUI-03 Hồ sơ · UI-04 Nhóm" as U
rectangle "Danh sách\nUI-05 → UI-06 → UI-07 dialog" as L
rectangle "Kho\nUI-08 → UI-09 dialog" as K
rectangle "UI-10 Inbox" as N
rectangle "Công thức\nUI-13 · UI-14 · UI-15" as D
rectangle "Kế hoạch\nUI-11 → UI-12 panel" as P
rectangle "UI-16 Báo cáo" as F
rectangle "Shell quản trị\nUI-17 · UI-18 · UI-19 · UI-20" as A
R --> S : 201 / đăng nhập
S --> U : USER
S --> A : ADMIN
U --> L : mặc định / nav
U --> K : nav
U --> N : nav
U --> D : nav
U --> P : nav
U --> F : nav
L --> K : chứng từ mở lô
N --> K : đích lô
D --> P : chọn món
D --> K : ghi đã dùng
P --> L : kết quả có đích
A --> S : logout / 401
U --> S : logout / 401
@enduml
```

| UF · đường chính theo UI/API | Phân nhánh, hủy/khôi phục và kiểu điều hướng |
|---|---|
| **UF-01** · UI-04 A09/A12/A14 → UI-05 S03 → UI-06 S00/S09/S10 → UI-07 S11 → UI-06 S02 hoặc mở UI-08 I02 | Dialog chuyển scope thấy nguồn phải tách, hủy không gửi; dialog mua hủy không ghi. Mạng mất giữ một key, 201 **hoặc 200 replay** trở về danh sách và cập nhật tại chỗ; mua 300 còn 200; 409 đối soát trước lệnh mới. |
| **UF-02** · INT-01 R01–03 nội bộ → UI-02 login → UI-10 N01,N02/N03 → UI-08 I02; UI-20 O01 theo dõi | N02 cập nhật tại chỗ; N03 mở trang lô hiện tại cả khi hạn đã đổi/đã dùng hết, 404 dọn mục/đọc lại inbox; không UI kích hoạt nền. |
| **UF-03** · UI-03 A26/27 → UI-14 R3 → UI-13 R2 nếu recipe có route, hoặc xem panel candidate tại UI-14 → UI-11 D2/D4 → UI-12 E1/E2 → UI-06 S02 | Fallback/rỗng không tự điều hướng; thiếu consent dọn kết quả và hướng dẫn; plan vẫn có thể chọn thư viện. 201 UPDATED hay 200 replay mở list có quyền; **200 NO_SHORTAGE** hiện thông báo đủ và reload list đã ẩn dòng nếu có, không mở list rỗng. 409 xem chênh lệch rồi xác nhận mới; hủy đổi đích không ghi; lỗi sinh không hủy plan. |
| **UF-04** · UI-13/UI-11 → UI-09 I06/I07 → UI-08 I02 → UI-09 I08/I09 → UI-16 F1 | 201/200 replay cập nhật kho tại chỗ; 409 version → tải lại đề xuất; 422 thiếu/hết hạn → sửa lượng/lô rồi mới gửi, không nhận “đã dùng” chỉ vì xem. F1 tab quá hạn `asOf`, 503 thử tải, không số 0 giả. |
| **UF-05** · A16/A17 commit ở tab khác → UI-06 S02/S11 hoặc UI-10 N03/I02 từ tab cũ → A07/A08 → Cá nhân | 404 vùng/đích hoặc 403 quyền thao tác: dọn cached scope/object, nội dung form/receipt nhạy cảm và pending view; gọi A07 để phân biệt scope vẫn còn hay phải về Cá nhân. Nếu phạm vi còn hợp lệ (chỉ đối tượng không thấy) quay trang danh sách/inbox an toàn; 401 về UI-02. Không vẽ lại dữ liệu cũ. |
| **UF-06** · UI-17 C01–14 ↔ UI-18 M01–03; UI-19 A19–25/A29; UI-20 O01–03 | Ba nhánh độc lập qua nav; detail/tabs cập nhật tại chỗ, có dialog ngừng/khóa/vô hiệu hóa. Chỉ vô hiệu hóa hiện preview kế nhiệm/ngừng. Chỉ ghi chú giữ status; lỗi nguồn metrics không `0%`. 409 tải mới case/alert/impact, không tự retry action. |
