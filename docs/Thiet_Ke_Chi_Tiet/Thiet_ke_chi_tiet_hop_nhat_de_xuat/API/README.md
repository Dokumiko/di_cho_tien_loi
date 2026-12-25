# Ví dụ và bảng ánh xạ API

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Hợp đồng HTTP và danh mục 92 operation](../API_Backend.md#http) (cộng 3 operation Web Push P01–P03 bổ sung sau, xem [push.md](push.md)) là nơi tra chuẩn cookie/CSRF, lỗi, kiểu/giới hạn và DTO theo từng nhóm. Mỗi thẻ bên dưới đưa một request, một response thành công và một lỗi chính; các biến thể khác theo hợp đồng và realization. Ví dụ độc lập, không dùng bí mật/dữ liệu thật và không chạy nối tiếp tất cả như một fixture tích hợp. Các ID/`fingerprint` minh họa kiểu dữ liệu, server vẫn tự sinh/kiểm thực tế. `204` không body; `expectedVersion` trên DELETE là query. Không có public API cho INT-01.

| Nhóm | Đặc tả và ví dụ chi tiết |
|---|---|
| A01–A29, K01 | [Tài khoản, nhóm và quyền](identity.md) |
| U01–U02 | [Đơn vị tự tạo](unit.md) |
| S00–S11, I01–I11, N01–N03 | [Danh sách, kho và inbox](stock.md) |
| R1–R7 | [Công thức, AI và bộ sưu tập](recipe.md) |
| D1–D6, E1–E2, F1 | [Kế hoạch, sinh danh sách và báo cáo](plan.md) |
| C01–C14, M01–M03, O01–O03 | [Quản trị dữ liệu và giám sát](admin.md) |
| P01–P03 (bổ sung 10/12/2026) | [Thông báo đẩy PWA](push.md) |

[Tập JSON mẫu](fixtures.json) phục vụ đối chiếu, không phải schema OpenAPI hay dữ liệu seed. [H1–H5 và giao diện nội bộ](../Hop_Dong_Noi_Bo.md) tách khỏi HTTP.
