# Đơn vị tự tạo

[Hồ sơ thiết kế](../README.md) · [Tài liệu hệ thống §3.2](../../../Tai_Lieu_He_Thong.md) · bổ sung 25/12/2026 theo góp ý của giảng viên (đơn vị thực phẩm phải linh hoạt).

Người dùng tạo đơn vị của nhà mình (bó, vỉ, mớ…) trong phạm vi đang xem; quản trị viên không quản lý. Cần đăng nhập, `Origin` hợp lệ, `X-CSRF-Token` và quyền ghi trong phạm vi; không có quyền thì 404. Lớp nhận: `CustomUnitController` → `CustomUnitService` → `PostgresCustomUnitRepository`. Danh sách đơn vị để chọn lấy từ [K01](identity.md) với `kind=CONVERSION&scopeId=…`.

<a id="u01"></a>

## U01 · Tạo đơn vị

**`POST /api/v1/scopes/{scopeId}/units`** · UI-06, UI-07, UI-08

```json
{ "name": "Bó" }
```

Tên dài 1–30 ký tự, có ít nhất một chữ cái, chỉ gồm chữ, số, dấu cách và `. / ( ) -`. Mỗi phạm vi có tối đa 50 đơn vị tự tạo.

**201** đơn vị mới; **200** khi phạm vi đã có đơn vị cùng tên (kể cả đơn vị hệ thống), trả lại đơn vị đó:

```json
{
  "id": "7d0c…", "label": "Bó (bo-1a2b3c4d5e6f)",
  "fromUnitId": "1a2b…", "standardUnitId": "1a2b…",
  "dimensionCode": "COUNT_U1A2B3C4D5E6F", "isCustom": true
}
```

**Lỗi:** 404 không có quyền · 409 `UNIT_LIMIT_REACHED` · 422 tên không hợp lệ.

<a id="u02"></a>

## U02 · Xoá đơn vị

**`DELETE /api/v1/scopes/{scopeId}/units/{unitId}`** · UI-06, UI-07, UI-08

**204** đã xoá. **Lỗi:** 404 không có đơn vị này trong phạm vi, hoặc là đơn vị hệ thống · 409 `UNIT_IN_USE` còn món, lô hoặc công thức đang dùng.
