# Tài khoản, nhóm và quyền

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chuẩn và DTO](../API_Backend.md#api-identity) · [Fixture](fixtures.json). Mỗi ví dụ độc lập. `Path ID` là ngữ cảnh request, không phải body. Cookie/CSRF/headers dùng theo H5.

<a id="a01"></a>

## A01 · `register`

**`POST /api/v1/auth/register`** · [Realization SQ-01](../Sequence/TV1.md#sq-01) · UI 01  
**Lớp nhận:** `RegistrationService.register` · **Truy vết:** ST-01 · UC-01 chính/E1–E3.

Không tự đăng nhập; email/username trùng không commit.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Công khai · Register → 201 `{accountId,status:ACTIVE,personalScopeId,nextAction:LOGIN}`; 409 `DUPLICATE_IDENTITY` kèm field, 422 mật khẩu/định dạng; SQ-01; không phiên..

**Mẫu request:** `POST /api/v1/auth/register`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "displayName": "Thành viên A",
  "username": "thanhvien-a",
  "email": "a@example.invalid",
  "password": "fixture-pass-1",
  "confirmPassword": "fixture-pass-1"
}
```

**Thành công mẫu · 201** (`Registered` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "status": "ACTIVE",
  "personalScopeId": "60000000-0000-4000-8000-000000000002",
  "nextAction": "LOGIN"
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "DUPLICATE_IDENTITY",
  "message": "Email hoặc tên đăng nhập đã được dùng.",
  "correlationId": "demo-a01",
  "fieldErrors": [
    {
      "field": "email",
      "code": "INVALID",
      "message": "Email hoặc tên đăng nhập đã được dùng."
    }
  ]
}
```

<a id="a02"></a>

## A02 · `login`

**`POST /api/v1/auth/login`** · [Realization SQ-02](../Sequence/TV1.md#sq-02) · UI 02  
**Lớp nhận:** `AuthenticationService.login` · **Truy vết:** ST-02 · UC-02 chính/A1–A2/E1–E3.

Đăng nhập ghi phiên, đăng xuất thu hồi, kiểm phiên chỉ đọc.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Công khai · `{identifier,password}` → 200 SessionView + cookie; 401 chung/429; chỉ ghi phiên, chọn scope gần nhất còn quyền..

**Mẫu request:** `POST /api/v1/auth/login`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "identifier": "thanhvien-a",
  "password": "fixture-pass-1"
}
```

**Thành công mẫu · 200** (`Session` trong [fixtures.json](fixtures.json))

```json
{
  "account": {
    "accountId": "60000000-0000-4000-8000-000000000001",
    "displayName": "Thành viên A",
    "role": "USER",
    "status": "ACTIVE"
  },
  "expiresAt": "2026-11-20T06:04:00Z",
  "csrfToken": "fixture-csrf",
  "currentScopeId": "60000000-0000-4000-8000-000000000002",
  "scopes": [
    {
      "scopeId": "60000000-0000-4000-8000-000000000002",
      "type": "PERSONAL",
      "label": "Cá nhân"
    },
    {
      "scopeId": "60000000-0000-4000-8000-000000000003",
      "type": "GROUP",
      "label": "Gia đình A"
    }
  ]
}
```

**Lỗi đáng chú ý · 429**

```json
{
  "code": "RATE_LIMITED",
  "message": "Vui lòng chờ trước khi thử lại.",
  "correlationId": "demo-a02"
}
```

<a id="a03"></a>

## A03 · `logout`

**`POST /api/v1/auth/logout`** · [Realization SQ-02](../Sequence/TV1.md#sq-02) · UI 02  
**Lớp nhận:** `AuthenticationService.logout` · **Truy vết:** ST-02 · UC-02 chính/A1–A2/E1–E3.

Đăng nhập ghi phiên, đăng xuất thu hồi, kiểm phiên chỉ đọc.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Phiên cookie cùng origin (nếu đã mất phiên, no-op khi same-origin) · — → 204; revoke row và clear cookie; mất mạng không hứa đã revoke..

**Mẫu request:** `POST /api/v1/auth/logout`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 204**

Không body.

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-a03"
}
```

<a id="a04"></a>

## A04 · `getSession`

**`GET /api/v1/auth/session`** · [Realization SQ-02](../Sequence/TV1.md#sq-02) · UI Shell  
**Lớp nhận:** `AuthenticationService.session` · **Truy vết:** ST-02 · UC-02 chính/A1–A2/E1–E3.

Đăng nhập ghi phiên, đăng xuất thu hồi, kiểm phiên chỉ đọc.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Phiên · — → 200 SessionView; 401 hết hạn/locked; chỉ đọc..

**Mẫu request:** `GET /api/v1/auth/session`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Session` trong [fixtures.json](fixtures.json))

```json
{
  "account": {
    "accountId": "60000000-0000-4000-8000-000000000001",
    "displayName": "Thành viên A",
    "role": "USER",
    "status": "ACTIVE"
  },
  "expiresAt": "2026-11-20T06:04:00Z",
  "csrfToken": "fixture-csrf",
  "currentScopeId": "60000000-0000-4000-8000-000000000002",
  "scopes": [
    {
      "scopeId": "60000000-0000-4000-8000-000000000002",
      "type": "PERSONAL",
      "label": "Cá nhân"
    },
    {
      "scopeId": "60000000-0000-4000-8000-000000000003",
      "type": "GROUP",
      "label": "Gia đình A"
    }
  ]
}
```

**Lỗi đáng chú ý · 401**

```json
{
  "code": "UNAUTHENTICATED",
  "message": "Vui lòng đăng nhập lại.",
  "correlationId": "demo-a04"
}
```

<a id="a05"></a>

## A05 · `getProfile`

**`GET /api/v1/me/profile`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03  
**Lớp nhận:** `ProfileService.getProfile` · **Truy vết:** ST-03 · UC-03 A1/A3.

Hồ sơ chính chủ; đổi scope không di chuyển dữ liệu.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Chính chủ USER · — → 200 ProfileView / ProfileWrite → 200 ProfileView; 409 version, 422 chưa xác nhận xóa; profile+1, flag/audit cùng TX..

**Mẫu request:** `GET /api/v1/me/profile`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Profile` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "displayName": "Thành viên A",
  "constraints": [],
  "constraintsConfirmedAt": "2026-11-20T03:04:00Z",
  "version": 2,
  "grants": []
}
```

**Lỗi đáng chú ý · 401**

```json
{
  "code": "UNAUTHENTICATED",
  "message": "Vui lòng đăng nhập lại.",
  "correlationId": "demo-a05"
}
```

<a id="a06"></a>

## A06 · `updateProfile`

**`PUT /api/v1/me/profile`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03  
**Lớp nhận:** `ProfileService.updateProfile` · **Truy vết:** ST-03 · UC-03 A3/E1.

Hồ sơ chính chủ; đổi scope không di chuyển dữ liệu.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Chính chủ USER · — → 200 ProfileView / ProfileWrite → 200 ProfileView; 409 version, 422 chưa xác nhận xóa; profile+1, flag/audit cùng TX..

**Mẫu request:** `PUT /api/v1/me/profile`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "displayName": "Thành viên A",
  "constraints": [],
  "confirmConstraints": true
}
```

**Thành công mẫu · 200** (`Profile` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "displayName": "Thành viên A",
  "constraints": [],
  "constraintsConfirmedAt": "2026-11-20T03:04:00Z",
  "version": 2,
  "grants": []
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-a06"
}
```

<a id="a07"></a>

## A07 · `listScopes`

**`GET /api/v1/me/scopes`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03/Shell  
**Lớp nhận:** `WorkspaceScopeService.listScopes` · **Truy vết:** ST-04 · UC-03 A2/E2.

Hồ sơ chính chủ; đổi scope không di chuyển dữ liệu.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Chính chủ USER · — / `{scopeId,expectedVersion}` → 200 ScopeSelection; 404 scope, 409 profile; A08 ghi lastScope, không chuyển dữ liệu..

**Mẫu request:** `GET /api/v1/me/scopes`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`ScopeSelection` trong [fixtures.json](fixtures.json))

```json
{
  "currentScopeId": "60000000-0000-4000-8000-000000000003",
  "scopes": [
    {
      "scopeId": "60000000-0000-4000-8000-000000000002",
      "type": "PERSONAL",
      "label": "Cá nhân"
    },
    {
      "scopeId": "60000000-0000-4000-8000-000000000003",
      "type": "GROUP",
      "label": "Gia đình A"
    }
  ],
  "profileVersion": 2
}
```

**Lỗi đáng chú ý · 401**

```json
{
  "code": "UNAUTHENTICATED",
  "message": "Vui lòng đăng nhập lại.",
  "correlationId": "demo-a07"
}
```

<a id="a08"></a>

## A08 · `switchScope`

**`PUT /api/v1/me/current-scope`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03/Shell  
**Lớp nhận:** `WorkspaceScopeService.switchScope` · **Truy vết:** ST-04 · UC-03 A2/E2.

Hồ sơ chính chủ; đổi scope không di chuyển dữ liệu.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Chính chủ USER · — / `{scopeId,expectedVersion}` → 200 ScopeSelection; 404 scope, 409 profile; A08 ghi lastScope, không chuyển dữ liệu..

**Mẫu request:** `PUT /api/v1/me/current-scope`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "scopeId": "60000000-0000-4000-8000-000000000003",
  "expectedVersion": 1
}
```

**Thành công mẫu · 200** (`ScopeSelection` trong [fixtures.json](fixtures.json))

```json
{
  "currentScopeId": "60000000-0000-4000-8000-000000000003",
  "scopes": [
    {
      "scopeId": "60000000-0000-4000-8000-000000000002",
      "type": "PERSONAL",
      "label": "Cá nhân"
    },
    {
      "scopeId": "60000000-0000-4000-8000-000000000003",
      "type": "GROUP",
      "label": "Gia đình A"
    }
  ],
  "profileVersion": 2
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-a08"
}
```

<a id="k01"></a>

## K01 · `lookupActiveOptions`

**Nhãn `[BT-R03]`:** thao tác chỉ đọc hỗ trợ tra danh mục dùng mới; không thêm UC/Story, không đọc kho/hồ sơ.

**`GET /api/v1/catalog/options`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03/05–09/13–14  
**Lớp nhận:** `CatalogQueryService.lookupActiveOptions` · **Truy vết:** ST-03, ST-09, ST-16, ST-27 · UC-03 A3 và form dùng danh mục.

Chỉ các mục dùng mới; không trả số dư hay hồ sơ.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Phiên USER · `kind` bắt buộc, q/page, `foodId?` và `scopeId?` cho conversion (có `scopeId` thì kèm đơn vị tự tạo của phạm vi đó, mục của chính phạm vi có `isCustom: true`; không có quyền thì 404), `categoryId?` cho food → 200 `Page<Option>`; 422 loại/food sai, 503 nguồn; chỉ danh mục dùng mới, không đọc kho/hồ sơ..

**Mẫu request:** `GET /api/v1/catalog/options?kind=FOOD&q=c%C3%A0`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`demo-options` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "id": "60000000-0000-4000-8000-000000000004",
      "label": "Cà chua",
      "categoryId": "60000000-0000-4000-8000-000000000005"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-k01",
  "fieldErrors": [
    {
      "field": "kind",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="a26"></a>

## A26 · `listProfileGrants`

**`GET /api/v1/me/profile/grants`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03  
**Lớp nhận:** `ProfileService.listProfileGrants` · **Truy vết:** ST-03 · UC-03 A4 [BT-R01].

Chỉ chủ hồ sơ cấp hoặc thu hồi; không trả ràng buộc của người khác.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Chính chủ USER · — → 200 `{items:GrantView[],profileVersion}` (chỉ nhóm hiện có quyền, có thể gồm no-row null) / `{granted:Boolean,expectedVersion}` → 200 GrantView; 404 nhóm, 409 version; H1, tăng grant/profile khi đổi..

**Mẫu request:** `GET /api/v1/me/profile/grants`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`demo-grants` trong [fixtures.json](fixtures.json))

```json
{
  "items": [],
  "profileVersion": 2
}
```

**Lỗi đáng chú ý · 401**

```json
{
  "code": "UNAUTHENTICATED",
  "message": "Vui lòng đăng nhập lại.",
  "correlationId": "demo-a26"
}
```

<a id="a27"></a>

## A27 · `setProfileGrant`

**`PUT /api/v1/me/profile/grants/{groupId}`** · [Realization SQ-03](../Sequence/TV1.md#sq-03) · UI 03  
**Lớp nhận:** `ProfileService.setGrant` · **Truy vết:** ST-03 · UC-03 A4 [BT-R01].

Chỉ chủ hồ sơ cấp hoặc thu hồi; không trả ràng buộc của người khác.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Chính chủ USER · — → 200 `{items:GrantView[],profileVersion}` (chỉ nhóm hiện có quyền, có thể gồm no-row null) / `{granted:Boolean,expectedVersion}` → 200 GrantView; 404 nhóm, 409 version; H1, tăng grant/profile khi đổi..

**Mẫu request:** `PUT /api/v1/me/profile/grants/{groupId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "granted": true,
  "expectedVersion": 4
}
```

**Thành công mẫu · 200** (`grant` trong [fixtures.json](fixtures.json))

```json
{
  "scopeId": "20000000-0000-4000-8000-000000000001",
  "granted": true,
  "grantVersion": 1,
  "profileVersion": 5,
  "grantedAt": "2026-11-18T01:02:00Z",
  "revokedAt": null
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-a27"
}
```

<a id="a09"></a>

## A09 · `createGroup`

**`POST /api/v1/groups`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04  
**Lớp nhận:** `GroupService.createGroup` · **Truy vết:** ST-05 · UC-04 chính.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): USER · `{name,description?:String≤2000}` → 201 GroupView; 422 tên; tạo scope trước group/member cùng TX..

**Mẫu request:** `POST /api/v1/groups`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "name": "Gia đình A"
}
```

**Thành công mẫu · 201** (`Group` trong [fixtures.json](fixtures.json))

```json
{
  "groupId": "60000000-0000-4000-8000-000000000003",
  "name": "Gia đình A",
  "description": null,
  "status": "ACTIVE",
  "version": 1,
  "currentUserIsLeader": true
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-a09",
  "fieldErrors": [
    {
      "field": "name",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="a10"></a>

## A10 · `getGroup`

**`GET /api/v1/scopes/{scopeId}/group`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04/14  
**Lớp nhận:** `GroupService.getGroup` · **Truy vết:** ST-05, ST-06, ST-07 · UC-04 chính/A1/A6.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Member hiện tại · — → 200 GroupView / page → 200 `Page<MemberView>` (joinedAt, ID); 404 không thấy; chỉ đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/group`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Group` trong [fixtures.json](fixtures.json))

```json
{
  "groupId": "60000000-0000-4000-8000-000000000003",
  "name": "Gia đình A",
  "description": null,
  "status": "ACTIVE",
  "version": 1,
  "currentUserIsLeader": true
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-a10"
}
```

<a id="a11"></a>

## A11 · `listMembers`

**`GET /api/v1/scopes/{scopeId}/group/members`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04/14  
**Lớp nhận:** `GroupService.listMembers` · **Truy vết:** ST-06, ST-07, ST-28 · UC-04 A1/A6; UC-11 chọn người ăn.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Member hiện tại · — → 200 GroupView / page → 200 `Page<MemberView>` (joinedAt, ID); 404 không thấy; chỉ đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/group/members?page=1&pageSize=20`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`members` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "accountId": "20000000-0000-4000-8000-000000000002",
      "displayName": "Thành viên A",
      "joinedAt": "2026-11-18T01:00:00Z",
      "isLeader": true,
      "membershipStatus": "ACTIVE",
      "version": 1
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-18T01:01:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-a11"
}
```

<a id="a12"></a>

## A12 · `invite`

**`POST /api/v1/scopes/{scopeId}/group/invitations`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04  
**Lớp nhận:** `GroupService.invite` · **Truy vết:** ST-06 · UC-04 A1/E1.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Leader · `{recipientIdentifier,expectedVersion}` (version nhóm) → 201 InvitationView hoặc 200 `{alreadyMember:true}`/InvitationView hiện có; 422 người nhận không hợp lệ, 409 version; tạo inbox cùng TX, PENDING chưa cấp quyền; tăng version group khi ghi..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/group/invitations`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "recipientIdentifier": "a@example.invalid",
  "expectedVersion": 1
}
```

**Thành công mẫu · 201** (`Invitation` trong [fixtures.json](fixtures.json))

```json
{
  "invitationId": "60000000-0000-4000-8000-000000000013",
  "groupId": "60000000-0000-4000-8000-000000000003",
  "groupName": "Gia đình A",
  "recipientId": "60000000-0000-4000-8000-000000000001",
  "status": "PENDING",
  "expiresAt": "2026-11-25T03:04:00Z",
  "version": 1
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-a12"
}
```

<a id="a13"></a>

## A13 · `listInvitations`

**`GET /api/v1/me/invitations`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04/10  
**Lớp nhận:** `GroupService.listInvitations` · **Truy vết:** ST-06 · UC-04 A2/E2.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Đúng recipient / leader · status?,page → 200 `Page<InvitationView>` mới nhất trước; 404 group A28; không tự thêm membership..

**Mẫu request:** `GET /api/v1/me/invitations`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`invitations` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "invitationId": "20000000-0000-4000-8000-000000000003",
      "groupId": "20000000-0000-4000-8000-000000000001",
      "groupName": "Gia đình A",
      "recipientId": "20000000-0000-4000-8000-000000000004",
      "status": "PENDING",
      "expiresAt": "2026-11-25T01:00:00Z",
      "version": 1
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-18T01:01:00Z"
}
```

**Lỗi đáng chú ý · 401**

```json
{
  "code": "UNAUTHENTICATED",
  "message": "Vui lòng đăng nhập lại.",
  "correlationId": "demo-a13"
}
```

<a id="a28"></a>

## A28 · `listGroupInvitations`

**`GET /api/v1/scopes/{scopeId}/group/invitations`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04/10  
**Lớp nhận:** `GroupService` · **Truy vết:** ST-06 · UC-04 A1/E1.

Phiên trưởng nhóm hiện hành; không cấp quyền chỉ vì xem lời mời.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Đúng recipient / leader · status?,page → 200 `Page<InvitationView>` mới nhất trước; 404 group A28; không tự thêm membership..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/group/invitations`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`invitations` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "invitationId": "20000000-0000-4000-8000-000000000003",
      "groupId": "20000000-0000-4000-8000-000000000001",
      "groupName": "Gia đình A",
      "recipientId": "20000000-0000-4000-8000-000000000004",
      "status": "PENDING",
      "expiresAt": "2026-11-25T01:00:00Z",
      "version": 1
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-18T01:01:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-a28"
}
```

<a id="a14"></a>

## A14 · `respondInvitation`

**`POST /api/v1/invitations/{invitationId}/response`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04/10  
**Lớp nhận:** `GroupService.respondInvitation` · **Truy vết:** ST-06 · UC-04 A2/A3/E2.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Đúng recipient · `{decision:ACCEPT\|REJECT,expectedVersion}` → 200 InvitationView; 409 `INVITATION_NOT_PENDING` kể cả hết hạn/đã hủy (lệch version 409); chấp nhận ghi membership và status cùng TX, tăng group version; không cấp grant tự động..

**Mẫu request:** `POST /api/v1/invitations/{invitationId}/response`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "decision": "ACCEPT",
  "expectedVersion": 1
}
```

**Thành công mẫu · 200** (`Accepted` trong [fixtures.json](fixtures.json))

```json
{
  "invitationId": "60000000-0000-4000-8000-000000000013",
  "groupId": "60000000-0000-4000-8000-000000000003",
  "groupName": "Gia đình A",
  "recipientId": "60000000-0000-4000-8000-000000000001",
  "status": "ACCEPTED",
  "expiresAt": "2026-11-25T03:04:00Z",
  "version": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "INVITATION_NOT_PENDING",
  "message": "Lời mời đã hết hạn hoặc được xử lý.",
  "correlationId": "demo-a14"
}
```

<a id="a15"></a>

## A15 · `cancelInvitation`

**`DELETE /api/v1/scopes/{scopeId}/group/invitations/{invitationId}`** · [Realization SQ-04](../Sequence/TV1.md#sq-04) · UI 04  
**Lớp nhận:** `GroupService.cancelInvitation` · **Truy vết:** ST-06 · UC-04 A3/E2.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Leader · `?expectedVersion=...` (invitation) → 200 InvitationView `CANCELLED`; 409 hết hạn/đã xử lý/version; tăng invitation/group, audit..

**Mẫu request:** `DELETE /api/v1/scopes/{scopeId}/group/invitations/{invitationId}?expectedVersion=1`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Cancelled` trong [fixtures.json](fixtures.json))

```json
{
  "invitationId": "60000000-0000-4000-8000-000000000013",
  "groupId": "60000000-0000-4000-8000-000000000003",
  "groupName": "Gia đình A",
  "recipientId": "60000000-0000-4000-8000-000000000001",
  "status": "CANCELLED",
  "expiresAt": "2026-11-25T03:04:00Z",
  "version": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "INVITATION_NOT_PENDING",
  "message": "Lời mời đã hết hạn hoặc được xử lý.",
  "correlationId": "demo-a15"
}
```

<a id="a16"></a>

## A16 · `removeMember`

**`DELETE /api/v1/scopes/{scopeId}/group/members/{accountId}`** · [Realization SQ-04B](../Sequence/TV1.md#sq-04b) · UI 04  
**Lớp nhận:** `MembershipService.removeMember` · **Truy vết:** ST-07, ST-11 · UC-04 A4/E3.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Leader · `?expectedVersion=...` (group) → 200 GroupResult; 409 version/422 không tự loại trưởng; gỡ phân công/grant/reset theo TX-05..

**Mẫu request:** `DELETE /api/v1/scopes/{scopeId}/group/members/{accountId}?expectedVersion=1`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Removed` trong [fixtures.json](fixtures.json))

```json
{
  "groupId": "60000000-0000-4000-8000-000000000003",
  "version": 2,
  "groupStatus": "ACTIVE",
  "leaderAccountId": "60000000-0000-4000-8000-000000000021",
  "affectedLists": [],
  "nextScopeId": null,
  "memberStatus": "REMOVED"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-a16"
}
```

<a id="a17"></a>

## A17 · `leaveGroup`

**`POST /api/v1/scopes/{scopeId}/group/leave`** · [Realization SQ-04B](../Sequence/TV1.md#sq-04b) · UI 04  
**Lớp nhận:** `MembershipService.leaveGroup` · **Truy vết:** ST-07 · UC-04 A5/E3.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Member / leader · `{expectedVersion,confirmDeactivateGroup:Boolean=false}` / `{expectedVersion,successorAccountId,confirmed:true}` → 200 GroupResult; 422 `LEADER_TRANSFER_REQUIRED`/`CONFIRM_GROUP_CLOSE`/successor không ACTIVE; 409 version; SQ-04B..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/group/leave`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1
}
```

**Thành công mẫu · 200** (`Left` trong [fixtures.json](fixtures.json))

```json
{
  "groupId": "60000000-0000-4000-8000-000000000003",
  "version": 2,
  "groupStatus": "ACTIVE",
  "leaderAccountId": "60000000-0000-4000-8000-000000000021",
  "affectedLists": [],
  "nextScopeId": "60000000-0000-4000-8000-000000000002",
  "memberStatus": "LEFT"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "LEADER_TRANSFER_REQUIRED",
  "message": "Hãy chuyển quyền trưởng nhóm trước khi rời.",
  "correlationId": "demo-a17"
}
```

<a id="a18"></a>

## A18 · `transferLeader`

**`POST /api/v1/scopes/{scopeId}/group/transfer-leader`** · [Realization SQ-04B](../Sequence/TV1.md#sq-04b) · UI 04  
**Lớp nhận:** `MembershipService.transferLeader` · **Truy vết:** ST-07 · UC-04 A6.

PENDING không cho vào nhóm; membership/grant/assignment nguyên tử ở nhánh rời hoặc loại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): Member / leader · `{expectedVersion,confirmDeactivateGroup:Boolean=false}` / `{expectedVersion,successorAccountId,confirmed:true}` → 200 GroupResult; 422 `LEADER_TRANSFER_REQUIRED`/`CONFIRM_GROUP_CLOSE`/successor không ACTIVE; 409 version; SQ-04B..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/group/transfer-leader`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "successorAccountId": "60000000-0000-4000-8000-000000000021",
  "confirmed": true
}
```

**Thành công mẫu · 200** (`GroupResult` trong [fixtures.json](fixtures.json))

```json
{
  "groupId": "60000000-0000-4000-8000-000000000003",
  "version": 2,
  "groupStatus": "ACTIVE",
  "leaderAccountId": "60000000-0000-4000-8000-000000000021",
  "affectedLists": [],
  "nextScopeId": null
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-a18",
  "fieldErrors": [
    {
      "field": "successorAccountId",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="a19"></a>

## A19 · `listAccounts`

**`GET /api/v1/admin/accounts`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.listAccounts` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · q/status/page → `Page<AccountView>` / — → AccountView + `activeSessionCount` (chỉ số đếm, không token); 200; 404 thiếu target; không có kho/constraint..

**Mẫu request:** `GET /api/v1/admin/accounts?q=thanh&page=1&pageSize=20`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`AccountPage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "accountId": "60000000-0000-4000-8000-000000000001",
      "displayName": "Thành viên A",
      "username": "thanhvien-a",
      "email": "a@example.invalid",
      "role": "USER",
      "status": "ACTIVE",
      "version": 1,
      "profileVersion": 1
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-a19"
}
```

<a id="a20"></a>

## A20 · `getAccount`

**`GET /api/v1/admin/accounts/{accountId}`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.getAccount` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · q/status/page → `Page<AccountView>` / — → AccountView + `activeSessionCount` (chỉ số đếm, không token); 200; 404 thiếu target; không có kho/constraint..

**Mẫu request:** `GET /api/v1/admin/accounts/{accountId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`AccountDetail` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "displayName": "Thành viên A",
  "username": "thanhvien-a",
  "email": "a@example.invalid",
  "role": "USER",
  "status": "ACTIVE",
  "version": 1,
  "profileVersion": 1,
  "activeSessionCount": 0
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-a20"
}
```

<a id="a21"></a>

## A21 · `createAccount`

**`POST /api/v1/admin/accounts`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.createAccount` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · `{displayName,username,email,initialPassword}` → 201 AccountView; 409 định danh đã dùng, 422 mật khẩu; USER+scope+profile+audit, không tự cấp admin; đối soát theo định danh khi mất phản hồi..

**Mẫu request:** `POST /api/v1/admin/accounts`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "displayName": "Thành viên A",
  "username": "thanhvien-a",
  "email": "a@example.invalid",
  "initialPassword": "fixture-pass-1"
}
```

**Thành công mẫu · 201** (`Account` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "displayName": "Thành viên A",
  "username": "thanhvien-a",
  "email": "a@example.invalid",
  "role": "USER",
  "status": "ACTIVE",
  "version": 1,
  "profileVersion": 1
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "DUPLICATE_IDENTITY",
  "message": "Email hoặc tên đăng nhập đã được dùng.",
  "correlationId": "demo-a21",
  "fieldErrors": [
    {
      "field": "username",
      "code": "INVALID",
      "message": "Email hoặc tên đăng nhập đã được dùng."
    }
  ]
}
```

<a id="a22"></a>

## A22 · `updateAccount`

**`PATCH /api/v1/admin/accounts/{accountId}`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.updateAccount` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · `{expectedVersion,username?,email?,displayName?,expectedProfileVersion?}` (ít nhất 1 trường thay; expectedProfileVersion bắt buộc nếu đổi displayName) → 200 AccountView; 409 version/định danh; SQ-15, không đổi vai trò/password/constraint..

**Mẫu request:** `PATCH /api/v1/admin/accounts/{accountId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "displayName": "Thành viên A mới",
  "expectedProfileVersion": 1
}
```

**Thành công mẫu · 200** (`demo-edited` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "displayName": "Thành viên A mới",
  "username": "thanhvien-a",
  "email": "a@example.invalid",
  "role": "USER",
  "status": "ACTIVE",
  "version": 1,
  "profileVersion": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-a22"
}
```

<a id="a23"></a>

## A23 · `lockAccount`

**`POST /api/v1/admin/accounts/{accountId}/lock`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.lockAccount` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · `{expectedVersion,reason}` / `{expectedVersion}` → 200 AccountStateResult; 403 bảo vệ admin duy nhất; 409 state/version; revoke phiên khi khóa, không tính tác động nhóm, không mở DEACTIVATED..

**Mẫu request:** `POST /api/v1/admin/accounts/{accountId}/lock`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "reason": "Yêu cầu của người dùng"
}
```

**Thành công mẫu · 200** (`Locked` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "status": "LOCKED",
  "version": 2
}
```

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-a23"
}
```

<a id="a24"></a>

## A24 · `unlockAccount`

**`POST /api/v1/admin/accounts/{accountId}/unlock`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.unlockAccount` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · `{expectedVersion,reason}` / `{expectedVersion}` → 200 AccountStateResult; 403 bảo vệ admin duy nhất; 409 state/version; revoke phiên khi khóa, không tính tác động nhóm, không mở DEACTIVATED..

**Mẫu request:** `POST /api/v1/admin/accounts/{accountId}/unlock`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 2
}
```

**Thành công mẫu · 200** (`Unlocked` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "status": "ACTIVE",
  "version": 3
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-a24"
}
```

<a id="a29"></a>

## A29 · `previewDeactivation`

**Nhãn `[BT-R03]`:** thao tác chỉ đọc hỗ trợ bước xác nhận tác động nhóm của UC-15; không ghi, không thêm UC/Story.

**`GET /api/v1/admin/accounts/{accountId}/deactivation-preview`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.previewDeactivation` · **Truy vết:** ST-38 · UC-15 A4/E2.

Preview chỉ đọc; fingerprint phát hiện tác động đã đổi.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · — → 200 ImpactView / `{expectedVersion,reason,confirmGroupImpact:true,impactFingerprint}` → 200 AccountStateResult; 409 `IMPACT_CHANGED`/version, 403 bảo vệ admin duy nhất; TX-05, giữ lịch sử..

**Mẫu request:** `GET /api/v1/admin/accounts/{accountId}/deactivation-preview`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Impact` trong [fixtures.json](fixtures.json))

```json
{
  "groupActions": [
    {
      "groupId": "60000000-0000-4000-8000-000000000003",
      "action": "TRANSFER_LEADER",
      "successorAccountId": "60000000-0000-4000-8000-000000000021"
    }
  ],
  "impactFingerprint": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-a29"
}
```

<a id="a25"></a>

## A25 · `deactivateAccount`

**`POST /api/v1/admin/accounts/{accountId}/deactivate`** · [Realization SQ-15](../Sequence/TV1.md#sq-15) · UI 19  
**Lớp nhận:** `AdminAccountService.deactivateAccount` · **Truy vết:** ST-38 · UC-15 chính/A1–A4/E1–E3.

Bảo vệ ADMIN duy nhất; đổi account chỉ khi đủ điều kiện, không tự thử POST lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-identity)): ADMIN · — → 200 ImpactView / `{expectedVersion,reason,confirmGroupImpact:true,impactFingerprint}` → 200 AccountStateResult; 409 `IMPACT_CHANGED`/version, 403 bảo vệ admin duy nhất; TX-05, giữ lịch sử..

**Mẫu request:** `POST /api/v1/admin/accounts/{accountId}/deactivate`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "reason": "Yêu cầu của người dùng",
  "confirmGroupImpact": true,
  "impactFingerprint": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
}
```

**Thành công mẫu · 200** (`Deactivated` trong [fixtures.json](fixtures.json))

```json
{
  "accountId": "60000000-0000-4000-8000-000000000001",
  "status": "DEACTIVATED",
  "version": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "IMPACT_CHANGED",
  "message": "Ảnh hưởng lên nhóm đã thay đổi. Xem lại trước khi xác nhận.",
  "correlationId": "demo-a25"
}
```
