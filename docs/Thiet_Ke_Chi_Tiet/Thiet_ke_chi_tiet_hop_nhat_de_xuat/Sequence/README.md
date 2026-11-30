# Chỉ mục 19 use-case realization

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

<a id="sequence"></a>

## 4. Use-case realization: 19 kịch bản tối thiểu

Mỗi dòng là **một kịch bản tối thiểu**; chữ a/b… bên trong UC-04/14/16 là view con, không đếm thêm. Nhánh A/E theo SRS §4 (không theo tên cục bộ V2). Bảng API §5 xác định đầu vào/đầu ra của message đầu. Tên `C` là boundary: mỗi API có operation public bằng `operationId(request:HttpRequest):HttpResponse`, dấu chấm được thể hiện bằng tên namespace, không phải hai lời gọi. Khi dùng sequence dạng bảng, cột bước đọc trên xuống; `→` là gọi operation của lớp nhận, `⇒` là kết quả. Guard lỗi dừng ở dòng đó, không rơi xuống bước thành công.

| # | UC / hiện vật chuẩn | Các nhánh đọc cùng hiện vật và API |
|---:|---|---|
| 1 | [UC-01 · SQ-01](TV1.md#sq-01) | Chính, A1/E1–E3; A01. |
| 2 | [UC-02 · SQ-02](TV1.md#sq-02) | Chính, A1–A2/E1–E3; A02–04, FN-01/429. |
| 3 | [UC-03 · SQ-03](TV1.md#sq-03); [UML SQ-03](TV1.md#sq-03-uml) | Chính, A1–A3/E1–E2 và A4 [BT-R01]; A05–08/A26–27, tra rule/food K01. |
| 4 | [UC-04 · SQ-04](TV1.md#sq-04); [Nhánh rời/loại/chuyển](TV1.md#sq-04b) | Chính, A1–A6/E1–E3; A09–18/A28. |
| 5 | [UC-05 · SQ-05](TV2.md#sq-05) | A1–5/A8, E1–3; S00–10; A6/A7 sang mua, A9 sang đối soát, không đảo cờ. |
| 6 | [UC-06 · SQ-06](TV2.md#sq-06) | A1–4/E1–4; S11/TX-01. |
| 7 | [UC-07 · SQ-07a](TV2.md#sq-07a) | Thêm/sửa/tra cứu, A1/A2/A7–8/E1–3; I01–05/I11/N01–03. |
| 8 | [UC-07 · SQ-07b](TV2.md#sq-07b) | Sử dụng, A3–4/E1–3; I06–07. |
| 9 | [UC-07 · SQ-07c](TV2.md#sq-07c) | Loại bỏ/điều chỉnh/đối soát, A2/A5–6/E1–3; I08–10. |
| 10 | [UC-08 · SQ-08](TV4.md#sq-08); [UML SQ-08](TV4.md#sq-08-uml) | A1–5/E1–3; D1–6. |
| 11 | [UC-09 · SQ-09](TV4.md#sq-09) | A1–4/E1–3; E1/E2 (mã API). |
| 12 | [UC-10 · SQ-10](TV3.md#sq-10); [UML SQ-10](TV3.md#sq-10-uml) | A1–5/E1–3; R1–2, không kết quả là **E1**. |
| 13 | [UC-11 · SQ-11](TV3.md#sq-11) | A1–3/E1–4, H1; R3. |
| 14 | [UC-12 · SQ-12](TV3.md#sq-12) | A1–4/E1–3; R4–7. |
| 15 | [UC-13 · SQ-13](TV4.md#sq-13); [UML SQ-13](TV4.md#sq-13-uml) | A1–4/E1–3; F1. |
| 16 | [UC-14 · SQ-14c](TV5.md#sq-14c); [SD-14A](TV5.md#sd-14a-uml), [SD-14B](TV5.md#sd-14b-uml), [Kiểm duyệt](TV5.md#sq-14d) | A1–6/E1–3; C01–14/M01–03. |
| 17 | [UC-15 · SQ-15](TV1.md#sq-15); [UML SQ-15](TV1.md#sq-15-uml) | A1–4/E1–3; A19–25/A29. |
| 18 | [UC-16 · SQ-16a](TV5.md#sq-16a); [UML đọc](TV5.md#sq-16a-uml), [Ghi cảnh báo](TV5.md#sq-16b) | A1–4/E1–3; O01–03. |
| 19 | [INT-01 · SQ-INT](TV2.md#sq-int); [UML INT](TV2.md#sq-int-uml) | Tác vụ nội bộ R01–03 của TV2 §6.5, không HTTP kích hoạt; UI-10/20 chỉ đọc kết quả. |

[Bảng truy vết](../Truy_Vet.md) · [Hợp đồng](../Hop_Dong_Noi_Bo.md) · [Hình UML đã xuất](../So_Do/README.md).
