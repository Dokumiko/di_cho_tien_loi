# Danh sách, kho và inbox

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chuẩn và DTO](../API_Backend.md#api-stock) · [Fixture](fixtures.json). Mỗi ví dụ độc lập. `Path ID` là ngữ cảnh request, không phải body. Cookie/CSRF/headers dùng theo H5.

<a id="s01"></a>

## S01 · `listLists`

**`GET /api/v1/scopes/{scopeId}/shopping-lists`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 05/06  
**Lớp nhận:** `ShoppingService.listLists` · **Truy vết:** ST-08 · UC-05 A1.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Filter/page / item filter → 200 Page hoặc ShoppingListView; scope read. S02 polling 2s, 404 list ngoài/ẩn; đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/shopping-lists`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`EmptyPage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [],
  "page": 1,
  "pageSize": 20,
  "total": 0,
  "capturedAt": "2026-11-18T01:00:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-s01"
}
```

<a id="s02"></a>

## S02 · `getList`

**`GET /api/v1/scopes/{scopeId}/shopping-lists/{listId}`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 05/06  
**Lớp nhận:** `ShoppingService.getList` · **Truy vết:** ST-12 · UC-05 A1/E3.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Filter/page / item filter → 200 Page hoặc ShoppingListView; scope read. S02 polling 2s, 404 list ngoài/ẩn; đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/shopping-lists/{listId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`ShoppingListView` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "name": "Chợ hôm nay",
  "periodType": "DAY",
  "startDate": "2026-11-18",
  "endDate": "2026-11-18",
  "status": "DRAFT",
  "version": 1,
  "capturedAt": "2026-11-18T01:00:00Z",
  "items": [
    {
      "itemId": "10000000-0000-4000-8000-000000000004",
      "foodId": null,
      "enteredName": "Rau nhà trồng",
      "categoryId": "10000000-0000-4000-8000-000000000008",
      "quantity": "500.000000",
      "conversionId": "10000000-0000-4000-8000-000000000001",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "purchaseState": "UNPURCHASED",
      "sourcePlanId": null,
      "needDate": null,
      "assignedTo": null,
      "version": 1,
      "lotId": null
    }
  ]
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-s02"
}
```

<a id="s03"></a>

## S03 · `createList`

**`POST /api/v1/scopes/{scopeId}/shopping-lists`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 05/06  
**Lớp nhận:** `ShoppingService.createList` · **Truy vết:** ST-08, ST-09 · UC-05 chính/E1/E2.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · CreateList/EditList/ListVersion+confirmed → 201 ListWriteResult /200 ListWriteResult /200 HiddenResult; version+audit; 422 kỳ/lượng/đơn vị, 409 stale, không thay mua..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "name": "Chợ hôm nay",
  "periodType": "DAY",
  "startDate": "2026-11-18",
  "endDate": "2026-11-18",
  "items": [
    {
      "foodId": null,
      "enteredName": "Rau nhà trồng",
      "categoryOverrideId": null,
      "quantity": "500",
      "conversionId": "10000000-0000-4000-8000-000000000001"
    }
  ]
}
```

**Thành công mẫu · 201** (`CreatedListResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 1
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-s03",
  "fieldErrors": [
    {
      "field": "items[0].quantity",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="s04"></a>

## S04 · `updateList`

**`PATCH /api/v1/scopes/{scopeId}/shopping-lists/{listId}`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 05/06  
**Lớp nhận:** `ShoppingService.updateList` · **Truy vết:** ST-13 · UC-05 A2.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · CreateList/EditList/ListVersion+confirmed → 201 ListWriteResult /200 ListWriteResult /200 HiddenResult; version+audit; 422 kỳ/lượng/đơn vị, 409 stale, không thay mua..

**Mẫu request:** `PATCH /api/v1/scopes/{scopeId}/shopping-lists/{listId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "name": "Chợ chiều",
  "periodType": "DAY",
  "startDate": "2026-11-18",
  "endDate": "2026-11-18"
}
```

**Thành công mẫu · 200** (`ListWriteResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-s04"
}
```

<a id="s05"></a>

## S05 · `hideList`

**`POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/hide`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 05/06  
**Lớp nhận:** `ShoppingService.hideList` · **Truy vết:** ST-13 · UC-05 A8.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · CreateList/EditList/ListVersion+confirmed → 201 ListWriteResult /200 ListWriteResult /200 HiddenResult; version+audit; 422 kỳ/lượng/đơn vị, 409 stale, không thay mua..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/hide`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "confirmed": true
}
```

**Thành công mẫu · 200** (`HiddenResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2,
  "isHidden": true
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-s05"
}
```

<a id="s06"></a>

## S06 · `addItem`

**`POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 06  
**Lớp nhận:** `ShoppingService.addItem` · **Truy vết:** ST-08, ST-09 · UC-05 A2.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · AddItem/EditItem/ItemVersion+confirmed → 201/200/200 ItemWriteResult; 409 stale, dòng đã mua/khóa nguồn trùng; tăng list/item và tính trạng thái..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "foodId": null,
  "enteredName": "Rau nhà trồng",
  "categoryOverrideId": null,
  "quantity": "500",
  "conversionId": "10000000-0000-4000-8000-000000000001"
}
```

**Thành công mẫu · 201** (`ItemWriteResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2,
  "itemId": "10000000-0000-4000-8000-000000000004"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-s06",
  "fieldErrors": [
    {
      "field": "quantity",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="s07"></a>

## S07 · `updateItem`

**`PATCH /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 06  
**Lớp nhận:** `ShoppingService.updateItem` · **Truy vết:** ST-09, ST-13 · UC-05 A2/E3.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · AddItem/EditItem/ItemVersion+confirmed → 201/200/200 ItemWriteResult; 409 stale, dòng đã mua/khóa nguồn trùng; tăng list/item và tính trạng thái..

**Mẫu request:** `PATCH /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "expectedItemVersion": 1,
  "foodId": null,
  "enteredName": "Rau nhà trồng",
  "categoryOverrideId": null,
  "quantity": "600",
  "conversionId": "10000000-0000-4000-8000-000000000001"
}
```

**Thành công mẫu · 200** (`ItemWriteResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2,
  "itemId": "10000000-0000-4000-8000-000000000004"
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "ALREADY_PURCHASED",
  "message": "Dòng đã mua chỉ được đối soát qua kho.",
  "correlationId": "demo-s07"
}
```

<a id="s08"></a>

## S08 · `hideItem`

**`POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}/hide`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 06  
**Lớp nhận:** `ShoppingService.hideItem` · **Truy vết:** ST-13 · UC-05 A2/A8.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · AddItem/EditItem/ItemVersion+confirmed → 201/200/200 ItemWriteResult; 409 stale, dòng đã mua/khóa nguồn trùng; tăng list/item và tính trạng thái..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}/hide`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "expectedItemVersion": 1,
  "confirmed": true
}
```

**Thành công mẫu · 200** (`ItemWriteResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2,
  "itemId": "10000000-0000-4000-8000-000000000004"
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "ALREADY_PURCHASED",
  "message": "Dòng đã mua chỉ được đối soát qua kho.",
  "correlationId": "demo-s08"
}
```

<a id="s00"></a>

## S00 · `previewListScopeChange`

**Nhãn `[BT-R03]`:** thao tác chỉ đọc hỗ trợ xác nhận tách nguồn kế hoạch (UC-05 A3/A4); không ghi, không thêm UC/Story.

**`POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/scope-preview`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 06  
**Lớp nhận:** `ShoppingService.previewListScopeChange` · **Truy vết:** ST-10 · UC-05 A3/A4.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): H1 authorizeShare, chưa purchase. `{targetScopeId}` → 200 `{listId,version,targetScopeId,detachItems:[{itemId,enteredName,quantity,unitId}]}`; / ChangeScope → 200 ScopeWriteResult; 409 `PURCHASE_SCOPE_LOCKED`/version; 422 `DETACH_CONFIRMATION_REQUIRED` nếu còn dòng và chưa xác nhận; S00 không ghi, S09 TX-05..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/scope-preview`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "targetScopeId": "60000000-0000-4000-8000-000000000003"
}
```

**Thành công mẫu · 200** (`demo-scopeImpact` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "60000000-0000-4000-8000-000000000010",
  "version": 1,
  "targetScopeId": "60000000-0000-4000-8000-000000000003",
  "detachItems": [
    {
      "itemId": "60000000-0000-4000-8000-000000000023",
      "enteredName": "Cà chua",
      "quantity": "200",
      "unitId": "60000000-0000-4000-8000-000000000005"
    }
  ]
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "PURCHASE_SCOPE_LOCKED",
  "message": "Danh sách đã có giao dịch mua, không thể đổi phạm vi.",
  "correlationId": "demo-s00"
}
```

<a id="s09"></a>

## S09 · `changeListScope`

**`POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/scope`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 06  
**Lớp nhận:** `ShoppingService.changeListScope` · **Truy vết:** ST-10 · UC-05 A3/A4.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): H1 authorizeShare, chưa purchase. `{targetScopeId}` → 200 `{listId,version,targetScopeId,detachItems:[{itemId,enteredName,quantity,unitId}]}`; / ChangeScope → 200 ScopeWriteResult; 409 `PURCHASE_SCOPE_LOCKED`/version; 422 `DETACH_CONFIRMATION_REQUIRED` nếu còn dòng và chưa xác nhận; S00 không ghi, S09 TX-05..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/scope`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "targetScopeId": "10000000-0000-4000-8000-000000000002",
  "confirmDetachPlanSources": true
}
```

**Thành công mẫu · 200** (`ScopeWriteResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2,
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "detachedItemIds": [
    "10000000-0000-4000-8000-000000000004"
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "DETACH_CONFIRMATION_REQUIRED",
  "message": "Xem các dòng bị tách và xác nhận.",
  "correlationId": "demo-s09",
  "fieldErrors": [
    {
      "field": "confirmDetachPlanSources",
      "code": "INVALID",
      "message": "Xem các dòng bị tách và xác nhận."
    }
  ]
}
```

<a id="s10"></a>

## S10 · `assignItem`

**`PUT /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}/assignee`** · [Realization SQ-05](../Sequence/TV2.md#sq-05) · UI 06  
**Lớp nhận:** `ShoppingService.assignItem` · **Truy vết:** ST-11 · UC-05 A5.

Guard scope/list/item; không sửa dòng mua; chia sẻ chỉ khi chưa mua, xác nhận tách nguồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Member có quyền ghi group · AssignItem → 200 ItemWriteResult; null gỡ, 422 invalid assignee, 409 stale, thông báo + assignment nguyên tử; không cấm người khác mua..

**Mẫu request:** `PUT /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}/assignee`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "expectedItemVersion": 1,
  "assigneeId": "10000000-0000-4000-8000-000000000003"
}
```

**Thành công mẫu · 200** (`ItemWriteResult` trong [fixtures.json](fixtures.json))

```json
{
  "listId": "10000000-0000-4000-8000-000000000007",
  "version": 2,
  "itemId": "10000000-0000-4000-8000-000000000004"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-s10",
  "fieldErrors": [
    {
      "field": "assigneeId",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="s11"></a>

## S11 · `confirmPurchase`

**`POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/purchases`** · [Realization SQ-06](../Sequence/TV2.md#sq-06) · UI 07  
**Lớp nhận:** `ShoppingService.confirmPurchase` · **Truy vết:** ST-14, ST-15 · UC-06 chính/A1–A4/E1–E4.

TX-01 một lô; cùng key nhận 200 cùng receipt sau kiểm quyền hiện tại. Sau commit có thể mất response: gửi cùng body/key; 201 mới, 200 replay, không tạo lô thứ hai.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi, list đúng ID · PurchaseCommand + key → 201/200 replay ChangeReceipt; 422 hạn/lượng/vượt; 409 version/key; TX-01..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/purchases` · `Idempotency-Key: demo-s11`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedListVersion": 1,
  "itemId": "10000000-0000-4000-8000-000000000004",
  "expectedItemVersion": 1,
  "actualQuantity": "300",
  "conversionId": "10000000-0000-4000-8000-000000000001",
  "expiryDate": "2026-11-20",
  "storageLocation": "Ngăn mát",
  "confirmExcess": false,
  "confirmed": true
}
```

**Thành công mẫu · 201** (`ChangeReceipt` trong [fixtures.json](fixtures.json))

```json
{
  "changeId": "10000000-0000-4000-8000-000000000010",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "type": "PURCHASE_IN",
  "committedAt": "2026-11-18T01:00:00Z",
  "lines": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "itemId": "10000000-0000-4000-8000-000000000011",
      "quantityDelta": "300.000000",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "lotVersionAfter": 1
    }
  ]
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "IDEMPOTENCY_MISMATCH",
  "message": "Khóa đã dùng với nội dung khác.",
  "correlationId": "demo-s11"
}
```

<a id="i01"></a>

## I01 · `listLots`

**`GET /api/v1/scopes/{scopeId}/lots`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 08/10  
**Lớp nhận:** `InventoryService.listLots` · **Truy vết:** ST-18 · UC-07 A1.

Từng lô độc lập; hướng dẫn chỉ tham khảo, chỉnh hạn không đổi lượng.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc · LotFilter/page / — / — → 200 Page/LotView/StorageGuide; không đổi kho, 404 ngoài quyền..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/lots?q=rau&state=EXPIRING`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`EmptyPage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [],
  "page": 1,
  "pageSize": 20,
  "total": 0,
  "capturedAt": "2026-11-18T01:00:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-i01"
}
```

<a id="i02"></a>

## I02 · `getLot`

**`GET /api/v1/scopes/{scopeId}/lots/{lotId}`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 08/10  
**Lớp nhận:** `InventoryService.getLot` · **Truy vết:** ST-17, ST-18, ST-19 · UC-07 A1/A8.

Từng lô độc lập; hướng dẫn chỉ tham khảo, chỉnh hạn không đổi lượng.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc · LotFilter/page / — / — → 200 Page/LotView/StorageGuide; không đổi kho, 404 ngoài quyền..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/lots/{lotId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`LotView` trong [fixtures.json](fixtures.json))

```json
{
  "lotId": "10000000-0000-4000-8000-000000000006",
  "foodId": null,
  "enteredName": "Rau nhà trồng",
  "categoryId": "10000000-0000-4000-8000-000000000008",
  "quantity": "300.000000",
  "unitId": "10000000-0000-4000-8000-000000000009",
  "standardQuantity": "300.000000",
  "standardUnitId": "10000000-0000-4000-8000-000000000009",
  "conversionId": "10000000-0000-4000-8000-000000000001",
  "expiryDate": "2026-11-21",
  "storageLocation": "Ngăn mát",
  "version": 2,
  "state": "EXPIRING",
  "lastChangeType": "PURCHASE_IN",
  "createdAt": "2026-11-18T01:00:00Z",
  "capturedAt": "2026-11-18T01:05:00Z",
  "businessDate": "2026-11-18"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-i02"
}
```

<a id="i03"></a>

## I03 · `getStorageGuide`

**`GET /api/v1/scopes/{scopeId}/lots/{lotId}/storage-guide`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 08/10  
**Lớp nhận:** `InventoryService.getStorageGuide` · **Truy vết:** ST-22 · UC-07 A7.

Từng lô độc lập; hướng dẫn chỉ tham khảo, chỉnh hạn không đổi lượng.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc · LotFilter/page / — / — → 200 Page/LotView/StorageGuide; không đổi kho, 404 ngoài quyền..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/lots/{lotId}/storage-guide`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`StorageGuide` trong [fixtures.json](fixtures.json))

```json
{
  "text": null,
  "source": "NONE",
  "referenceOnly": true
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-i03"
}
```

<a id="i04"></a>

## I04 · `addLot`

**`POST /api/v1/scopes/{scopeId}/lots`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 08  
**Lớp nhận:** `InventoryService.addLot` · **Truy vết:** ST-16 · UC-07 chính.

Từng lô độc lập; hướng dẫn chỉ tham khảo, chỉnh hạn không đổi lượng.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · ManualLot+key / EditLot → 201/200 replay ChangeReceipt /200 LotView; 422 hết hạn thiếu xác nhận/lý do hoặc food không chuẩn; 409 stale; kho+version/task..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/lots` · `Idempotency-Key: demo-i04`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "foodId": "10000000-0000-4000-8000-000000000005",
  "enteredName": "Cà chua",
  "categoryOverrideId": null,
  "quantity": "500",
  "conversionId": "10000000-0000-4000-8000-000000000001",
  "expiryDate": "2026-11-20",
  "storageLocation": "Ngăn mát",
  "confirmExpired": false,
  "reasonNote": null
}
```

**Thành công mẫu · 201** (`demo-manual` trong [fixtures.json](fixtures.json))

```json
{
  "changeId": "60000000-0000-4000-8000-000000000048",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "type": "MANUAL_IN",
  "committedAt": "2026-11-18T01:00:00Z",
  "lines": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "itemId": null,
      "quantityDelta": "500.000000",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "lotVersionAfter": 1
    }
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "EXPIRED_CONFIRMATION_REQUIRED",
  "message": "Cần xác nhận và lý do nhập lô quá hạn.",
  "correlationId": "demo-i04",
  "fieldErrors": [
    {
      "field": "confirmExpired",
      "code": "INVALID",
      "message": "Cần xác nhận và lý do nhập lô quá hạn."
    }
  ]
}
```

<a id="i05"></a>

## I05 · `editLot`

**`PATCH /api/v1/scopes/{scopeId}/lots/{lotId}`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 08  
**Lớp nhận:** `InventoryService.editLot` · **Truy vết:** ST-17 · UC-07 A2.

Từng lô độc lập; hướng dẫn chỉ tham khảo, chỉnh hạn không đổi lượng.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · ManualLot+key / EditLot → 201/200 replay ChangeReceipt /200 LotView; 422 hết hạn thiếu xác nhận/lý do hoặc food không chuẩn; 409 stale; kho+version/task..

**Mẫu request:** `PATCH /api/v1/scopes/{scopeId}/lots/{lotId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expiryDate": "2026-11-21",
  "storageLocation": "Ngăn mát",
  "confirmExpired": false,
  "reasonNote": null,
  "expectedVersion": 1
}
```

**Thành công mẫu · 200** (`LotView` trong [fixtures.json](fixtures.json))

```json
{
  "lotId": "10000000-0000-4000-8000-000000000006",
  "foodId": null,
  "enteredName": "Rau nhà trồng",
  "categoryId": "10000000-0000-4000-8000-000000000008",
  "quantity": "300.000000",
  "unitId": "10000000-0000-4000-8000-000000000009",
  "standardQuantity": "300.000000",
  "standardUnitId": "10000000-0000-4000-8000-000000000009",
  "conversionId": "10000000-0000-4000-8000-000000000001",
  "expiryDate": "2026-11-21",
  "storageLocation": "Ngăn mát",
  "version": 2,
  "state": "EXPIRING",
  "lastChangeType": "PURCHASE_IN",
  "createdAt": "2026-11-18T01:00:00Z",
  "capturedAt": "2026-11-18T01:05:00Z",
  "businessDate": "2026-11-18"
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-i05"
}
```

<a id="i06"></a>

## I06 · `previewUse`

**`POST /api/v1/scopes/{scopeId}/use-preview`** · [Realization SQ-07b](../Sequence/TV2.md#sq-07b) · UI 09  
**Lớp nhận:** `InventoryService.previewUse` · **Truy vết:** ST-20 · UC-07 A3–A4/E2–E3.

I06 không ghi; I07 kiểm tất cả version/lượng trước append TX-02.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc/ghi · UseNeed / UseCommand+key → 200 UseProposal /201/200 replay ChangeReceipt. Chỉ I07 TX-02; 409 version/key, 422 không đủ/hết hạn; không trừ nửa chừng..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/use-preview`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "needs": [
    {
      "foodId": "10000000-0000-4000-8000-000000000005",
      "quantity": "200",
      "conversionId": "10000000-0000-4000-8000-000000000001"
    }
  ]
}
```

**Thành công mẫu · 200** (`UseProposal` trong [fixtures.json](fixtures.json))

```json
{
  "inventoryVersion": 1,
  "capturedAt": "2026-11-18T01:00:00Z",
  "businessDate": "2026-11-18",
  "allocations": [],
  "lots": [],
  "shortages": [
    {
      "foodId": "10000000-0000-4000-8000-000000000005",
      "quantity": "200.000000",
      "unitId": "10000000-0000-4000-8000-000000000009"
    }
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "CONVERSION_UNAVAILABLE",
  "message": "Chọn đơn vị có quy đổi tương thích.",
  "correlationId": "demo-i06",
  "fieldErrors": [
    {
      "field": "needs[0].conversionId",
      "code": "INVALID",
      "message": "Chọn đơn vị có quy đổi tương thích."
    }
  ]
}
```

<a id="i07"></a>

## I07 · `confirmUse`

**`POST /api/v1/scopes/{scopeId}/uses`** · [Realization SQ-07b](../Sequence/TV2.md#sq-07b) · UI 09  
**Lớp nhận:** `InventoryService.confirmUse` · **Truy vết:** ST-20 · UC-07 A3–A4/E2–E3.

I06 không ghi; I07 kiểm tất cả version/lượng trước append TX-02.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc/ghi · UseNeed / UseCommand+key → 200 UseProposal /201/200 replay ChangeReceipt. Chỉ I07 TX-02; 409 version/key, 422 không đủ/hết hạn; không trừ nửa chừng..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/uses` · `Idempotency-Key: demo-i07`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "allocations": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "expectedLotVersion": 1,
      "quantity": "200"
    }
  ],
  "expectedInventoryVersion": 1,
  "confirmed": true
}
```

**Thành công mẫu · 201** (`demo-used` trong [fixtures.json](fixtures.json))

```json
{
  "changeId": "60000000-0000-4000-8000-000000000049",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "type": "USE",
  "committedAt": "2026-11-18T01:10:00Z",
  "lines": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "itemId": null,
      "quantityDelta": "-200.000000",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "lotVersionAfter": 2
    }
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "INSUFFICIENT_STOCK",
  "message": "Tải lại và xác nhận lượng thực dùng.",
  "correlationId": "demo-i07",
  "fieldErrors": [
    {
      "field": "allocations[0].quantity",
      "code": "INVALID",
      "message": "Tải lại và xác nhận lượng thực dùng."
    }
  ]
}
```

<a id="i08"></a>

## I08 · `discard`

**`POST /api/v1/scopes/{scopeId}/discards`** · [Realization SQ-07c](../Sequence/TV2.md#sq-07c) · UI 09  
**Lớp nhận:** `InventoryService.discard` · **Truy vết:** ST-21 · UC-07 A5.

Loại bỏ/điều chỉnh không sửa chứng từ mua; đọc theo scope hiện tại. Fixture dùng ngày nghiệp vụ 22/11 cho lô hạn 20/11; không dùng ngày mua 18/11 cho lệnh EXPIRED_DISCARD.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · DiscardCommand/CorrectionCommand + key → 201/200 replay ChangeReceipt; 422 reason hoặc lượng; 409 version/key; TX-02 riêng loại..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/discards` · `Idempotency-Key: demo-i08`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "allocations": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "expectedLotVersion": 2,
      "quantity": "100"
    }
  ],
  "reason": "EXPIRED_DISCARD",
  "reasonNote": "Đã quá hạn ghi trên lô",
  "confirmed": true
}
```

**Thành công mẫu · 201** (`demo-discard` trong [fixtures.json](fixtures.json))

```json
{
  "changeId": "60000000-0000-4000-8000-000000000050",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "type": "EXPIRED_DISCARD",
  "committedAt": "2026-11-22T01:00:00Z",
  "lines": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "itemId": null,
      "quantityDelta": "-100.000000",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "lotVersionAfter": 3
    }
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-i08",
  "fieldErrors": [
    {
      "field": "reason",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="i09"></a>

## I09 · `correct`

**`POST /api/v1/scopes/{scopeId}/corrections`** · [Realization SQ-07c](../Sequence/TV2.md#sq-07c) · UI 09  
**Lớp nhận:** `InventoryService.correct` · **Truy vết:** ST-17 · UC-07 A6.

Loại bỏ/điều chỉnh không sửa chứng từ mua; đọc theo scope hiện tại. Lượng nhập là số dư đích trong đơn vị của lô, không phải delta có dấu.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope ghi · DiscardCommand/CorrectionCommand + key → 201/200 replay ChangeReceipt; 422 reason hoặc lượng; 409 version/key; TX-02 riêng loại..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/corrections` · `Idempotency-Key: demo-i09`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "lotId": "10000000-0000-4000-8000-000000000006",
  "targetBalance": "250",
  "reasonNote": "Đối soát lượng nhập thiếu 50 g",
  "confirmed": true,
  "expectedVersion": 3
}
```

**Thành công mẫu · 201** (`demo-correct` trong [fixtures.json](fixtures.json))

```json
{
  "changeId": "60000000-0000-4000-8000-000000000051",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "type": "CORRECTION",
  "committedAt": "2026-11-22T01:10:00Z",
  "lines": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "itemId": null,
      "quantityDelta": "50.000000",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "lotVersionAfter": 4
    }
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-i09",
  "fieldErrors": [
    {
      "field": "reasonNote",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="i10"></a>

## I10 · `getChange`

**`GET /api/v1/scopes/{scopeId}/stock-changes/{changeId}`** · [Realization SQ-07c](../Sequence/TV2.md#sq-07c) · UI 08/09  
**Lớp nhận:** `InventoryService.getChange` · **Truy vết:** ST-17, ST-21 · UC-07 A5–A6/A8 và UC-05 A9.

Loại bỏ/điều chỉnh không sửa chứng từ mua; đọc theo scope hiện tại. Dùng chứng từ cũ đã commit, không trả số tồn hiện thời.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc · —/page → 200 ChangeReceipt/Page; 404 ngoài quyền kể cả receipt cũ, lịch sử không bị xóa..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/stock-changes/{changeId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`ChangeReceipt` trong [fixtures.json](fixtures.json))

```json
{
  "changeId": "10000000-0000-4000-8000-000000000010",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "type": "PURCHASE_IN",
  "committedAt": "2026-11-18T01:00:00Z",
  "lines": [
    {
      "lotId": "10000000-0000-4000-8000-000000000006",
      "itemId": "10000000-0000-4000-8000-000000000011",
      "quantityDelta": "300.000000",
      "unitId": "10000000-0000-4000-8000-000000000009",
      "lotVersionAfter": 1
    }
  ]
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-i10"
}
```

<a id="i11"></a>

## I11 · `listLotChanges`

**`GET /api/v1/scopes/{scopeId}/lots/{lotId}/changes`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 08/09  
**Lớp nhận:** `InventoryService.listLotChanges` · **Truy vết:** ST-17, ST-21 · UC-07 A5–A6/A8 và UC-05 A9.

Loại bỏ/điều chỉnh không sửa chứng từ mua; đọc theo scope hiện tại. Lịch sử theo lotVersionAfter giảm dần rồi changeId tăng dần, lọc quyền trước phân trang.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Scope đọc · —/page → 200 ChangeReceipt/Page; 404 ngoài quyền kể cả receipt cũ, lịch sử không bị xóa..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/lots/{lotId}/changes?page=1&pageSize=20`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`demo-changes` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "changeId": "10000000-0000-4000-8000-000000000010",
      "scopeId": "10000000-0000-4000-8000-000000000002",
      "type": "PURCHASE_IN",
      "committedAt": "2026-11-18T01:00:00Z",
      "lines": [
        {
          "lotId": "10000000-0000-4000-8000-000000000006",
          "itemId": "10000000-0000-4000-8000-000000000011",
          "quantityDelta": "300.000000",
          "unitId": "10000000-0000-4000-8000-000000000009",
          "lotVersionAfter": 1
        }
      ]
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-18T01:05:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-i11"
}
```

<a id="n01"></a>

## N01 · `listInbox`

**`GET /api/v1/notifications`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 10  
**Lớp nhận:** `InboxService.listInbox` · **Truy vết:** ST-06, ST-19 · UC-07 A8; UC-04 A1/A2; INT-01.

Kiểm recipient và đích trước khi trả; không mở dữ liệu cũ ngoài quyền.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Recipient phiên + target guard H1 · filter/page / — / — → 200 Page<InboxEntry>/ReadResult/NotificationTarget; N02 write-once readAt; 404 khi không còn quyền đích..

**Mẫu request:** `GET /api/v1/notifications?unreadOnly=true`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`EmptyPage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [],
  "page": 1,
  "pageSize": 20,
  "total": 0,
  "capturedAt": "2026-11-18T01:00:00Z"
}
```

**Lỗi đáng chú ý · 401**

```json
{
  "code": "UNAUTHENTICATED",
  "message": "Vui lòng đăng nhập lại.",
  "correlationId": "demo-n01"
}
```

<a id="n02"></a>

## N02 · `markNotificationRead`

**`PUT /api/v1/notifications/{notificationId}/read`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 10  
**Lớp nhận:** `InboxService.markNotificationRead` · **Truy vết:** ST-06, ST-19 · UC-07 A8; UC-04 A1/A2; INT-01.

Kiểm recipient và đích trước khi trả; không mở dữ liệu cũ ngoài quyền.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Recipient phiên + target guard H1 · filter/page / — / — → 200 Page<InboxEntry>/ReadResult/NotificationTarget; N02 write-once readAt; 404 khi không còn quyền đích..

**Mẫu request:** `PUT /api/v1/notifications/{notificationId}/read`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`ReadResult` trong [fixtures.json](fixtures.json))

```json
{
  "notificationId": "10000000-0000-4000-8000-000000000012",
  "readAt": "2026-11-18T01:05:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-n02"
}
```

<a id="n03"></a>

## N03 · `openNotification`

**`GET /api/v1/notifications/{notificationId}/target`** · [Realization SQ-07a](../Sequence/TV2.md#sq-07a) · UI 10  
**Lớp nhận:** `InboxService.openNotification` · **Truy vết:** ST-06, ST-19 · UC-07 A8; UC-04 A1/A2; INT-01.

Kiểm recipient và đích trước khi trả; không mở dữ liệu cũ ngoài quyền.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-stock)): Recipient phiên + target guard H1 · filter/page / — / — → 200 Page<InboxEntry>/ReadResult/NotificationTarget; N02 write-once readAt; 404 khi không còn quyền đích..

**Mẫu request:** `GET /api/v1/notifications/{notificationId}/target`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`NotificationTarget` trong [fixtures.json](fixtures.json))

```json
{
  "kind": "LOT",
  "objectId": "10000000-0000-4000-8000-000000000006",
  "scopeId": "10000000-0000-4000-8000-000000000002",
  "listId": null
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-n03"
}
```
