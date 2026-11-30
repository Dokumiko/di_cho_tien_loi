# ST-00 và sáu user flow

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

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

**Ký hiệu:** mỗi bước `UI-nn` có thể là route hoặc panel/hộp thoại theo bảng ở trên; nhãn trên nhánh là điều kiện hoặc thao tác. Các action tự động/vùng nội bộ không phải Actor hoặc màn mới.

## UF-01 · E2E-01

```plantuml
@startuml
skinparam defaultFontName Arial
start
:UI-04 Nhóm và thành viên;
:UI-05 Tạo danh sách → UI-06 Chi tiết;
if (Đổi phạm vi hoặc giao mua?) then (Có)
  :S00 xem trước / S09 xác nhận / S10 phân công;
  note right: Hủy trước S09 không tách nguồn
endif
:Mở hộp UI-07; 
if (Xác nhận?) then (Có)
  :S11 gửi lượng thực, hạn, vị trí và key;
  if (Mất phản hồi?) then (Có)
    :Gửi lại đúng key/body;
  endif
  if (201/200 replay?) then (Có)
    :Tải S02; 300 g mua, còn 200 g mở;
    :Mở UI-08 nếu cần đối soát lô;
  else (Không)
    :409 tải lại hoặc 404 dọn dữ liệu;
  endif
else (Hủy)
  :Quay UI-06 không ghi;
endif
stop
@enduml
```

## UF-02 · E2E-02

```plantuml
@startuml
skinparam defaultFontName Arial
start
partition "Tác vụ nội bộ" {
  :INT-01 quét/dò task, khóa lô;
  if (Lô còn lượng, 0–3 ngày, chưa dedup?) then (Có)
    :Commit sự kiện + recipient + dedup;
    note right: Lỗi inbox rollback, task retry
  else (Không)
    :Không có thông báo mới;
  endif
}
:UI-02 đăng nhập → UI-10 N01;
:Đánh dấu đã đọc N02 tại chỗ hoặc mở N03;
if (Đích còn quyền?) then (Có)
  :UI-08 I02 lấy lô và hạn hiện tại;
else (Không)
  :Dọn mục/chi tiết cũ; tải lại inbox;
endif
stop
@enduml
```

## UF-03 · E2E-03

```plantuml
@startuml
skinparam defaultFontName Arial
start
:UI-03 người ăn tự cấp quyền nếu cần;
:UI-14 R3 chọn tất cả người ăn;
if (Có kết quả hậu kiểm?) then (AI hoặc thư viện)
  :Xem chi tiết candidate tại UI-14 hoặc R2 nếu có recipe;
  :UI-11 D2/D4 lưu plan;
  :UI-12 E1 chọn đích và xem tác động;
  if (Xác nhận?) then (Có)
    :E2 kiểm snapshot, quyền và key;
    if (409 dữ liệu đổi?) then (Có)
      :Gọi E1, tô chênh lệch và chờ xác nhận mới;
    elseif (201 hoặc 200?) then (Có)
      :UPDATED mở UI-06; NO_SHORTAGE báo đủ và tải dòng nguồn;
    else (Lỗi)
      :401/404 dọn scope; 422 sửa điều kiện; lỗi kết quả chưa rõ đối soát cùng key/body;
    endif
  else (Hủy)
    :Bỏ preview; không đổi list cũ/mới;
  endif
else (Rỗng hoặc lỗi)
  :Thông báo phù hợp; không tự loại người ăn;
  :Chủ động sửa yêu cầu hoặc tra UI-13;
endif
stop
@enduml
```

## UF-04 · E2E-04

```plantuml
@startuml
skinparam defaultFontName Arial
start
:UI-13 Công thức hoặc UI-11 kế hoạch;
:UI-09 I06 xem phân bổ FEFO;
if (Xác nhận lượng thực?) then (Có)
  :I07 kiểm từng lô và đường replay;
  if (409/422?) then (Có)
    :Tải lại FEFO hoặc sửa lượng; không báo đã dùng;
  elseif (201 hoặc 200?) then (Có)
    :UI-08 I02 hiển thị số dư hiện tại;
    :UI-09 I08 loại bỏ nếu cần, chọn đúng nguyên nhân;
    :UI-16 F1 đọc mua / dùng / bỏ / quá hạn tại asOf;
    note right: 503 báo chưa tải, không hiển thị số 0 giả
  else (Lỗi quyền/mạng/server)
    :401/404 dọn dữ liệu; mất phản hồi giữ key/body để đối soát;
  endif
else (Hủy)
  :Quay lại không ghi;
endif
stop
@enduml
```

## UF-05 · E2E-05

```plantuml
@startuml
skinparam defaultFontName Arial
start
:UI-04 A16/A17 đã commit ở tab khác;
:Tab cũ gọi S02/S11 hoặc N03 + I02;
if (401?) then (Có)
  :Dọn dữ liệu và về UI-02;
else (403/404)
  :Hủy trạng thái cũ, không hiện receipt cache;
  :A07 đọc phạm vi còn hợp lệ;
  if (Scope còn quyền?) then (Có)
    :Quay danh sách/inbox an toàn;
  else (Không)
    :A08 về Cá nhân;
  endif
endif
stop
@enduml
```

## UF-06 · E2E-06

```plantuml
@startuml
skinparam defaultFontName Arial
start
:UI-02 đăng nhập ADMIN;
switch (Mục điều hướng)
case (Dữ liệu / kiểm duyệt)
  :UI-17 preview và C11/C12/C13 theo mục;
  :UI-18 M03 kiểm version và handler; lỗi giữ vụ mở;
case (Tài khoản)
  :UI-19 chọn thao tác;
  if (Vô hiệu hóa?) then (Có)
    :A29 xem xét kế nhiệm/ngừng, rồi A25;
  else (Khóa)
    :A23 thu hồi phiên, giữ trưởng nhóm;
  endif
case (Giám sát)
  :UI-20 O01/O02, phân biệt thiếu nguồn;
  :O03 note-only hoặc đổi trạng thái có guard;
endswitch
:409 tải detail/preview mới; không tự gửi lại POST;
stop
@enduml
```
