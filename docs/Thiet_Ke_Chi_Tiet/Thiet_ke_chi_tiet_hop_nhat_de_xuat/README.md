# Hồ sơ thiết kế chi tiết — Đi chợ tiện lợi

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

**TKCT-BT-1.0 · Bộ hiện vật thiết kế chi tiết của Nhóm 4.** Phạm vi 16 UC, INT-01 nội bộ và ST-01–42; không đưa ST-43/44 vào core. Bộ này cụ thể hóa [bản hợp nhất](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md), không thay đổi SRS/backlog hoặc khẳng định đã review chéo. M3/M4 còn mở.

## Đọc và sử dụng

| Đầu ra theo [phân công §5–8, §10–11](../../Phan_Cong_Cong_Viec_Thiet_Ke_Chi_Tiet.md) | Hiện vật |
|---|---|
| Package, phân công trách nhiệm và hướng phụ thuộc | [Package_Diagram.md](Package_Diagram.md) |
| Class tổng + view theo năm miền, chữ ký, persistent và trạng thái | [Class_Diagram.md](Class_Diagram.md) |
| Năm hợp đồng giao nhau, quyền/phiên, scheduler, AI provider | [Hop_Dong_Noi_Bo.md](Hop_Dong_Noi_Bo.md) |
| 19 realization, bảng bao phủ A/E và operation nhận message | [Sequence/README.md](Sequence/README.md), [mã UML và SVG](So_Do/README.md) |
| Hợp đồng HTTP, 92 operation và ví dụ request/success/error | [API_Backend.md](API_Backend.md), [thẻ API](API/README.md) |
| Repository, Facade và ma trận SOLID | [Patterns_SOLID.md](Patterns_SOLID.md) |
| Quy chuẩn, đặc tả UI-01–20, 6 mockup đại diện, desktop/hẹp cho luồng mua | [UI_UX.md](UI_UX.md), [bộ đặc tả](UI/README.md), [HTML và ảnh](UI/index.html) |
| Sơ đồ chuyển màn hình ST-00 và UF-01–06 | [UI/Luong_Chuyen_Man_Hinh.md](UI/Luong_Chuyen_Man_Hinh.md) |
| Truy vết yêu cầu, Story, thiết kế và ca kiểm; Q1–Q7, P1/P2, CV-01–16 và đoạn đồng bộ | [Truy_Vet.md](Truy_Vet.md), [Quyet_Dinh.md](Quyet_Dinh.md) |
| Walkthrough E2E-01–06, AI-T01–08 và thiết kế thử theo slide 08 | [Kiem_Chung_Thiet_Ke.md](Kiem_Chung_Thiet_Ke.md) |

## Quy ước đọc

- **Hành vi:** SRS/backlog là căn cứ yêu cầu; TKCT-BT-1.0 đặc tả lựa chọn thiết kế, đặc biệt `[BT-R01]` về quyền dùng ràng buộc là quy tắc áp dụng riêng cho bản thử. Nếu một bài cá nhân dùng lớp hoặc schema khác, theo cột thay thế trong [Class_Diagram.md](Class_Diagram.md#mo-hinh). Ví dụ trong hồ sơ không thêm endpoint, trạng thái hay quyền.
- **Quy tắc riêng bản thử:** `[BT-R01]` (quyền dùng ràng buộc), `[BT-R02]` (lược đồ hậu kiểm AI, 49 bảng) và `[BT-R03]` (S00/A29/K01 chỉ đọc) là các điểm khác SRS/CSDL gốc, nêu ở [Quyet_Dinh.md](Quyet_Dinh.md#dong-bo); tệp gốc không bị sửa.
- **Các số mục §1–9** trong phần văn bản kế thừa trỏ theo mục của TKCT-BT-1.0 gốc. Dùng bảng trên để đi đến tệp chuyên đề. ASTAH không bắt buộc; `.puml`/SVG sửa hoặc xem được trong [So_Do](So_Do/README.md).
- **Hình UI:** mở [UI/index.html](UI/index.html) cục bộ. Đây là bản vẽ HTML/CSS tĩnh, dữ liệu giả và nút minh họa, không gọi API. Tên tệp theo mã UI; PNG là ảnh chụp bản vẽ, không phải bằng chứng ứng dụng đã chạy.
- **Cách trình bày tham khảo TV5:** [lớp/sequence](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/01_Thiet_Ke_Lop_Sequence_UC14_UC16.md), [API](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/02_API_UC14_UC16.md), [UI/UX](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/03_UI_UX.md). Áp dụng Boundary/Control/Entity và message → operation (slide 04/06), control–event–function và chuyển màn hình (05), ánh xạ lớp persistent (07), phân lớp/biên/ca UC (08), không sao chép các hợp đồng cũ đã bị TKCT-BT-1.0 thay.

<a id="kiem-tra"></a>

## Kiểm tra gói hiện vật

- Đối chiếu chỉ mục với phân công và backlog Excel: **19 realization** (16 UC, UC-07 tách ba phần, cộng INT-01), **42 story**, **20 nhóm UI**, **92 operation HTTP** có mã/tên/method–path duy nhất. Không có endpoint kích hoạt INT-01.
- Kiểm bằng Markdown parser và HTML parser: **1.636 lượt liên kết/đích ảnh** và neo tương đối mở được theo cấu trúc dự án. Parse **235 khối JSON** và tệp fixture; đối chiếu kiểu UUID, ngày giờ, decimal, version, error envelope và mẫu trọng yếu (mua 300 g, `NO_SHORTAGE`, AI có/thiếu, ghi chú chỉ tăng version). Không phải kiểm schema hoặc gọi API thật.
- Render **40 nguồn PlantUML → 40 SVG**; mở mẫu lớp/sequence/flow trong Chromium. Các sơ đồ rộng như SQ-11 nên mở SVG riêng để phóng to. Đã mở thư viện HTML và xem **9 PNG** chụp từ bản vẽ tĩnh: 6 desktop và 3 bản rộng 390 px cho UI-06/07/08.
- Kiểm tra lại ở bản **TKCT-BT-1.0**: **1.460 liên kết tương đối & neo `#anchor` Markdown**, liên kết HTML, **241 khối JSON** + `API/fixtures.json` và **40 tệp SVG** (trong đó `CD-03.svg` và `Patterns_SOLID.svg` đã render lại bằng PlantUML 1.2026.2 + GraphViz 2.44.1) đều hợp lệ cú pháp (`0` lỗi).

Không có backend/DB/provider thật, OpenAPI hay kết quả chạy phần mềm; test ở đây là thiết kế/fixture. Hợp đồng H1–H5 có hiệu lực cho bản thử; xác nhận của bên cấp/bên nhận và review chéo của nhóm gốc (M3/M4) vẫn mở.
