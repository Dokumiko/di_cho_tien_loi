# Hướng dẫn demo: Đi chợ tiện lợi

Kịch bản trình diễn khoảng 15 phút, dùng dữ liệu mẫu của `npm run seed:demo`.

## 1. Tài khoản mẫu

Mật khẩu = tên đăng nhập + `123`.

| Tên đăng nhập | Mật khẩu | Vai trò |
|---|---|---|
| `admin` | `admin123` | Quản trị viên |
| `truongnhom` | `truongnhom123` | Trưởng nhóm "Gia đình Minh Anh" |
| `thanhvien` | `thanhvien123` | Thành viên cùng nhóm |
| `canhan` | `canhan123` | Tài khoản cá nhân, có lời mời vào nhóm đang chờ |

Chỉ dùng trên DB phát triển. `seed:demo` đặt lại mật khẩu `admin` thành `admin123` mỗi lần chạy.

## 2. Chuẩn bị

1. Bật Docker (container `dctl-pg`), có tệp `.env`.
2. Chạy `demo.bat`. Script tự build, nạp dữ liệu mẫu, chạy server và mở trình duyệt. Nếu Tailscale đang chạy, script mở thêm địa chỉ `https://<máy>.ts.net:8443` cho điện thoại.
3. Mở thêm một cửa sổ ẩn danh để đăng nhập người thứ hai cùng lúc.
4. Dữ liệu mẫu tính theo ngày chạy seed. Nếu demo vào ngày khác, chạy lại `npm run seed:demo` để hạn sử dụng tính lại theo hôm nay.

## 3. Kịch bản

### Phần 1: Nhóm gia đình và phân quyền (`truongnhom`)

1. Đăng nhập `truongnhom` / `truongnhom123`. Ở thanh bên, chọn phạm vi **Gia đình Minh Anh**. Ý chính: dữ liệu tách theo phạm vi Cá nhân hoặc Nhóm.
2. **Nhóm gia đình**: nhóm có 2 thành viên và 1 lời mời đang chờ gửi cho `canhan`.
3. **Hồ sơ & Dị ứng**: có "Hải sản có vỏ" (bắt buộc) và "Không ăn cay" (ưu tiên), đã cho nhóm xem. AI sẽ dùng dữ liệu này ở Phần 4.

### Phần 2: Đi chợ, phân công và nhập kho (2 cửa sổ)

1. `truongnhom`: vào **Danh sách mua**, mở **"Đi chợ cuối tuần nhà Minh Anh"** (đang đi chợ).
   - Thịt bò thăn và Mắm ruốc Huế giao cho `thanhvien`.
   - Bông cải xanh và Sườn heo non giao cho `truongnhom`.
   - Đậu phụ non chưa giao cho ai.
2. Giao "Đậu phụ non" cho `thanhvien`.
3. Cửa sổ ẩn danh: đăng nhập `thanhvien` / `thanhvien123`. Vào **Thông báo**, có thông báo "Bạn được phân công mua: Thịt bò thăn".
4. `thanhvien` bấm **Đã mua** ở "Thịt bò thăn", nhập số lượng thực mua và hạn sử dụng. Nhập ít hơn số cần (ví dụ 300 g trên 500 g): phần còn thiếu tự tách thành dòng mới.
5. `truongnhom` tải lại trang: mục đã cập nhật. Vào **Kho thực phẩm**: có lô thịt bò mới. Ý chính: một lần bấm vừa ghi nhận mua vừa nhập kho, trong một giao dịch.
6. Tùy chọn: hai cửa sổ cùng sửa một mục. Người lưu sau được báo xung đột và danh sách tự tải lại.

### Phần 3: Kho FEFO và nhắc hạn (`truongnhom`, phạm vi Gia đình)

1. **Kho thực phẩm**:
   - Sắp hết hạn: Trứng gà ta, Đậu phụ trắng (còn 1 ngày), Cà chua chín (còn 2 ngày).
   - Đã quá hạn: Rau muống, Cá hồi phi lê.
   - Còn hạn dài: Gạo trắng ST25 (60 ngày).
2. Ghi một lần **dùng** thực phẩm (ví dụ trứng). Hệ thống lấy từ lô hết hạn sớm nhất trước (FEFO).
3. **Loại bỏ** lô Rau muống đã quá hạn.
4. **Thông báo**: có thông báo "Sắp hết hạn: Cà chua chín (còn 2 ngày)". Ý chính: hệ thống tự quét lúc 17h mỗi ngày, gom thông báo đẩy và không gửi từ 22h đến 6h.

### Phần 4: Thực đơn, tính thiếu và gợi ý AI

1. **Kế hoạch bữa ăn**: kế hoạch tuần của gia đình đã chốt, có bữa trưa và tối hôm nay, bữa trưa ngày mai.
2. **Tính nguyên liệu thiếu**: trừ dần tồn kho theo FEFO, chỉ tính lô còn hạn đến ngày nấu. Xem trước, rồi xác nhận sinh danh sách đi chợ (tạo mới hoặc gộp vào "Dự trù tuần tới").
3. **Công thức & Gợi ý → Gợi ý AI**:
   - Mặc định chỉ dùng đồ trong kho. Món dùng đồ sắp hết hạn được xếp lên trước.
   - Bật "Cho phép gợi ý món cần mua thêm nguyên liệu": mỗi món có thể cần mua thêm tối đa 3 nguyên liệu.
   - Ý chính: không món nào chứa hải sản có vỏ, và dữ liệu gửi AI không có tên, email hay mã định danh.
4. **Bộ sưu tập**: món yêu thích và món phổ biến.

### Phần 5: Báo cáo (`truongnhom`)

**Báo cáo thực phẩm**: biểu đồ mua, dùng và bỏ theo kỳ, tách theo đơn vị đo (không cộng gam với cái), kèm danh sách lô quá hạn.

### Phần 6: Lời mời vào nhóm (`canhan`)

1. Cửa sổ ẩn danh: đăng xuất, đăng nhập `canhan` / `canhan123`. Đây là tài khoản ăn chay. **Thông báo** có lời mời vào nhóm Gia đình Minh Anh.
2. **Nhóm gia đình** → chấp nhận lời mời. Chuyển phạm vi sang nhóm: thấy chung danh sách và kho.
3. Tùy chọn: `truongnhom` xóa `canhan` khỏi nhóm. `canhan` tải lại trang: dữ liệu nhóm hiện như không tồn tại. Hệ thống trả "không tồn tại", không phải "cấm truy cập", để không lộ dữ liệu.

### Phần 7: Quản trị (`admin`)

1. Đăng nhập `admin` / `admin123`.
2. **Kiểm duyệt**: 2 mục người dùng tự nhập đang chờ: mặt hàng "Mắm ruốc Huế nhà làm" và ràng buộc "Không ăn hành tỏi ngũ vị tân". Duyệt một mục, xử lý mục còn lại.
3. **Dữ liệu nền**: danh mục thực phẩm, đơn vị, thư viện công thức.
4. **Tài khoản**: khóa `canhan`, thử đăng nhập lại bằng `canhan` để thấy bị chặn, rồi mở khóa.
5. **Giám sát**: tỷ lệ lỗi, thời gian phản hồi, tỷ lệ AI phải dùng dự phòng, các lượt nhắc hạn.

### Phần 8 (tùy chọn): Điện thoại, PWA và thông báo đẩy

1. Điện thoại cài Tailscale, đăng nhập cùng tailnet với máy tính.
2. Mở **đúng địa chỉ `demo.bat` in ra, gõ đủ `https://`**, ví dụ `https://<máy>.ts.net:8443`.
3. Thêm app ra màn hình chính, rồi bật thông báo trong **Hồ sơ**. Chi tiết ở mục 9.7 của `Tai_Lieu_He_Thong.md`.

## 4. Sự cố thường gặp

| Hiện tượng | Nguyên nhân | Cách xử lý |
|---|---|---|
| Điện thoại tải về tệp `document`, màn hình trắng | Mở bằng `http://` hoặc gõ thiếu `https://`. Cổng 8443 chỉ nhận HTTPS nên Tailscale trả lỗi 400 không kèm kiểu nội dung, và trình duyệt coi đó là tệp tải xuống. | Gõ đủ `https://<máy>.ts.net:8443`. Xóa tệp `document` vừa tải. |
| Không mở được trang trên điện thoại | Điện thoại chưa bật Tailscale hoặc khác tailnet | Bật Tailscale trên điện thoại, đăng nhập cùng tài khoản |
| Mở được nhưng không đăng nhập được | Mở bằng `localhost` trong khi server đang chạy với địa chỉ Tailscale | Trên mọi thiết bị, dùng địa chỉ `https://…ts.net:8443` |
| Hạn sử dụng trong dữ liệu mẫu bị lệch | Seed chạy từ ngày trước | Chạy lại `npm run seed:demo` |
| Dữ liệu tạo thêm khi tập vẫn còn | Seed không xóa dữ liệu bạn tạo thêm | Tạo lại DB dev rồi seed lại |
