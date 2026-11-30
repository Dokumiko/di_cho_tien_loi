# Chỉ mục sơ đồ UML và hình xuất

**TKCT-BT-1.0:** `CD-03` (thêm `AiRequestDiner`, `AiRequestRule`, `AiRequestExcludedFood` theo `[BT-R02]`) và `Patterns_SOLID` (tên implementation bản thử) được sửa nguồn `.puml` và render lại `.svg` bằng PlantUML 1.2026.2 + Graphviz; 38 sơ đồ còn lại giữ nguyên.

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

Mỗi SVG mở trực tiếp được. Nếu muốn sửa, sửa khối UML liên quan trong hồ sơ, rồi xuất lại `.puml`/`.svg` tương ứng. Bản `.puml` là nguồn đơn lẻ để dùng với PlantUML; không yêu cầu Astah. **Không** dùng hình cũ của TV5 cho các luồng đã được TKCT-BT-1.0 sửa.

| Mô hình | Nguồn hồ sơ | PlantUML | Bản xuất |
|---|---|---|---|
| Class tổng | [Class_Diagram.md](../Class_Diagram.md) | [`.puml`](uml/Class_Diagram-01.puml) | [SVG](svg/Class_Diagram-01.svg) |
| View phiên, hồ sơ và grant | [Class_Diagram.md](../Class_Diagram.md) | [`.puml`](uml/Class_Diagram-02.puml) | [SVG](svg/Class_Diagram-02.svg) |
| CD-01 | [Mo_Hinh_Lop/CD-01.md](../Mo_Hinh_Lop/CD-01.md) | [`.puml`](uml/CD-01.puml) | [SVG](svg/CD-01.svg) |
| CD-02 | [Mo_Hinh_Lop/CD-02.md](../Mo_Hinh_Lop/CD-02.md) | [`.puml`](uml/CD-02.puml) | [SVG](svg/CD-02.svg) |
| CD-03 | [Mo_Hinh_Lop/CD-03.md](../Mo_Hinh_Lop/CD-03.md) | [`.puml`](uml/CD-03.puml) | [SVG](svg/CD-03.svg) |
| CD-04 | [Mo_Hinh_Lop/CD-04.md](../Mo_Hinh_Lop/CD-04.md) | [`.puml`](uml/CD-04.puml) | [SVG](svg/CD-04.svg) |
| CD-05 | [Mo_Hinh_Lop/CD-05.md](../Mo_Hinh_Lop/CD-05.md) | [`.puml`](uml/CD-05.puml) | [SVG](svg/CD-05.svg) |
| Package_Diagram | [Package_Diagram.md](../Package_Diagram.md) | [`.puml`](uml/Package_Diagram.puml) | [SVG](svg/Package_Diagram.svg) |
| Patterns_SOLID | [Patterns_SOLID.md](../Patterns_SOLID.md) | [`.puml`](uml/Patterns_SOLID.puml) | [SVG](svg/Patterns_SOLID.svg) |
| SQ-01 — Đăng ký (thay TV1 §5.1 | [Sequence/TV1.md](../Sequence/TV1.md) | [`.puml`](uml/SEQ-TV1-01.puml) | [SVG](svg/SEQ-TV1-01.svg) |
| SQ-02 — Phiên (thay SQ-02/A02 và bổ sung 429). | [Sequence/TV1.md](../Sequence/TV1.md) | [`.puml`](uml/SEQ-TV1-02.puml) | [SVG](svg/SEQ-TV1-02.svg) |
| SQ-04 — Tạo nhóm, lời mời (thay TV1 §5.4). | [Sequence/TV1.md](../Sequence/TV1.md) | [`.puml`](uml/SEQ-TV1-03.puml) | [SVG](svg/SEQ-TV1-03.svg) |
| SQ-04B — Rời/loại/chuyển trưởng (thay TV1 §5.5 | [Sequence/TV1.md](../Sequence/TV1.md) | [`.puml`](uml/SEQ-TV1-04.puml) | [SVG](svg/SEQ-TV1-04.svg) |
| SQ-03 · Hồ sơ và phạm vi | [Sequence/TV1.md](../Sequence/TV1.md) | [`.puml`](uml/SEQ-TV1-05.puml) | [SVG](svg/SEQ-TV1-05.svg) |
| SQ-15 · Vô hiệu hóa trưởng nhóm | [Sequence/TV1.md](../Sequence/TV1.md) | [`.puml`](uml/SEQ-TV1-06.puml) | [SVG](svg/SEQ-TV1-06.svg) |
| SQ-07a — Thêm/sửa/tra cứu, mở từ inbox (thay TV2 §5.3 | [Sequence/TV2.md](../Sequence/TV2.md) | [`.puml`](uml/SEQ-TV2-01.puml) | [SVG](svg/SEQ-TV2-01.svg) |
| SQ-07b — Sử dụng (thay TV2 §5.4). | [Sequence/TV2.md](../Sequence/TV2.md) | [`.puml`](uml/SEQ-TV2-02.puml) | [SVG](svg/SEQ-TV2-02.svg) |
| SQ-05 · Danh sách và cộng tác | [Sequence/TV2.md](../Sequence/TV2.md) | [`.puml`](uml/SEQ-TV2-03.puml) | [SVG](svg/SEQ-TV2-03.svg) |
| SQ-06 · Xác nhận mua | [Sequence/TV2.md](../Sequence/TV2.md) | [`.puml`](uml/SEQ-TV2-04.puml) | [SVG](svg/SEQ-TV2-04.svg) |
| SQ-07c · Loại bỏ, đối chiếu và điều chỉnh | [Sequence/TV2.md](../Sequence/TV2.md) | [`.puml`](uml/SEQ-TV2-05.puml) | [SVG](svg/SEQ-TV2-05.svg) |
| SQ-INT · Nhắc hạn tự động | [Sequence/TV2.md](../Sequence/TV2.md) | [`.puml`](uml/SEQ-TV2-06.puml) | [SVG](svg/SEQ-TV2-06.svg) |
| SQ-11 — AI (thay cả TV3 §2.2.2 và A.8 | [Sequence/TV3.md](../Sequence/TV3.md) | [`.puml`](uml/SEQ-TV3-01.puml) | [SVG](svg/SEQ-TV3-01.svg) |
| SQ-12 — Bộ sưu tập (thay TV3 SQ-12 và A.5/A.6). | [Sequence/TV3.md](../Sequence/TV3.md) | [`.puml`](uml/SEQ-TV3-02.puml) | [SVG](svg/SEQ-TV3-02.svg) |
| SQ-10 · Tra cứu công thức | [Sequence/TV3.md](../Sequence/TV3.md) | [`.puml`](uml/SEQ-TV3-03.puml) | [SVG](svg/SEQ-TV3-03.svg) |
| SQ-09 — Sinh danh sách (thay TV4 §3.2.2 | [Sequence/TV4.md](../Sequence/TV4.md) | [`.puml`](uml/SEQ-TV4-01.puml) | [SVG](svg/SEQ-TV4-01.svg) |
| SQ-08 · Lưu kế hoạch | [Sequence/TV4.md](../Sequence/TV4.md) | [`.puml`](uml/SEQ-TV4-02.puml) | [SVG](svg/SEQ-TV4-02.svg) |
| SQ-13 · Đọc báo cáo thực phẩm | [Sequence/TV4.md](../Sequence/TV4.md) | [`.puml`](uml/SEQ-TV4-03.puml) | [SVG](svg/SEQ-TV4-03.svg) |
| SQ-14c — Publish (thay SD-14C). | [Sequence/TV5.md](../Sequence/TV5.md) | [`.puml`](uml/SEQ-TV5-01.puml) | [SVG](svg/SEQ-TV5-01.svg) |
| SQ-14d — Kiểm duyệt (thay SD-14D | [Sequence/TV5.md](../Sequence/TV5.md) | [`.puml`](uml/SEQ-TV5-02.puml) | [SVG](svg/SEQ-TV5-02.svg) |
| SQ-16b — Ghi nhận (thay SD-16B | [Sequence/TV5.md](../Sequence/TV5.md) | [`.puml`](uml/SEQ-TV5-03.puml) | [SVG](svg/SEQ-TV5-03.svg) |
| SD-14A · Xem trước và sửa dữ liệu nền | [Sequence/TV5.md](../Sequence/TV5.md) | [`.puml`](uml/SEQ-TV5-04.puml) | [SVG](svg/SEQ-TV5-04.svg) |
| SD-14B · Xóa hay ngừng sử dụng | [Sequence/TV5.md](../Sequence/TV5.md) | [`.puml`](uml/SEQ-TV5-05.puml) | [SVG](svg/SEQ-TV5-05.svg) |
| SQ-16a · Đọc giám sát | [Sequence/TV5.md](../Sequence/TV5.md) | [`.puml`](uml/SEQ-TV5-06.puml) | [SVG](svg/SEQ-TV5-06.svg) |
| ST-00 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/ST-00.puml) | [SVG](svg/ST-00.svg) |
| UF-01 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/UF-01.puml) | [SVG](svg/UF-01.svg) |
| UF-02 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/UF-02.puml) | [SVG](svg/UF-02.svg) |
| UF-03 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/UF-03.puml) | [SVG](svg/UF-03.svg) |
| UF-04 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/UF-04.puml) | [SVG](svg/UF-04.svg) |
| UF-05 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/UF-05.puml) | [SVG](svg/UF-05.svg) |
| UF-06 | [UI/Luong_Chuyen_Man_Hinh.md](../UI/Luong_Chuyen_Man_Hinh.md) | [`.puml`](uml/UF-06.puml) | [SVG](svg/UF-06.svg) |
