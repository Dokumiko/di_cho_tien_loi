# Realization TV1

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chỉ mục realization](README.md) · [Class view](../Mo_Hinh_Lop/CD-01.md) · [API](../API_Backend.md) · [H1–H5](../Hop_Dong_Noi_Bo.md)

### 4.1. Tài khoản, nhóm và phân quyền

**Message map cho các sơ đồ mục này** (transaction/guard/audit theo H1/H5): `RegistrationService.register(input): RegistrationView` và `createUser(admin,input):AccountView` dùng `IdentityRepository.insertUser(tx,user):Id`, `insertPersonalScope(tx,accountId):Id`, `insertProfile(tx,accountId,displayName,scopeId):void` đúng FK. `AuthenticationService.login(input):SessionView`, `logout(sessionRef?):void`, `session(caller):SessionView` dùng `LoginLimiter.check(loginKey):void`, `IdentityRepository.lookupCredential(identifier):Credential?`, `verifyAndCreateSession(credential?,password):SessionView` (private: hash verify, dummy compare khi không thấy, kiểm lại account ACTIVE dưới khóa và insert ACCESS_SESSION một TX riêng; lỗi không tạo phiên). `ProfileService.getProfile/updateProfile/listProfileGrants/setGrant` nhận caller + input ở API trả Profile/Grant; `WorkspaceScopeService.listScopes/switchScope` trả ScopeSelection, lưu lastScopeId và tăng profile version khi đổi. `GroupService.createGroup/getGroup/listMembers/listGroupInvitations/invite/listInvitations/respondInvitation/cancelInvitation`, `MembershipService.removeMember/leaveGroup/transferLeader`, `AdminAccountService.listAccounts/getAccount/createAccount/updateAccount/lockAccount/unlockAccount/deactivateAccount/previewDeactivation` có chữ ký `(caller, pathIds..., DTO|query?) → response của Axx`; phần ghi nhận input có version theo §5.1. Các operation nội bộ còn lại:

| Lớp nhận | Operation và hậu điều kiện trong TX |
|---|---|
| `ProfileRepository` | `loadOwned(tx?,accountId):ProfileView`; `replaceConstraints(tx,accountId,expectedVersion,input):ProfileView`; `upsertGrant` H1. Thay xóa cần xác nhận; chuẩn hóa hoặc flag raw và cập nhật version/xác nhận trong cùng TX. |
| `GroupRepository` | `insertScope(tx,groupId):void`, `insertGroup(tx,group):void`, `activateMember(tx,groupId,accountId,asLeader):MemberView`, `saveInvitation(tx,invitation,expectedVersion?):InvitationView`; accept/decline/cancel kiểm đúng người/phiên bản/thời hạn. `applyMembershipDecision(tx,decision):GroupResult` cập nhật membership/role/group.version và reset last scope bị mất; group ngừng thì thu hồi mọi quyền active/lời mời đang chờ. `findAffectedMemberships(accountId,tx?): MembershipSummary[]` chỉ projection. |
| `AdminAccountService` | `applyDeactivationInTx(tx,admin,target,cmd):AccountStateResult` xử lý tất cả membership (kể cả không trưởng), kế nhiệm chọn ACTIVE sớm nhất theo `joinedAt,accountId`; gọi GroupRepository, ProfileService revoke và IOpenAssignmentPort. `IdentityRepository.setAccountStatus(tx,target,expectedVersion,desired):AccountView`, `revokeSessions(tx,target,at):Int`; `setAccountStatus` chỉ đổi khi được phép; giữ tài khoản quản trị duy nhất. Khóa không đụng membership/grant/leader/phân công; khi account LOCKED grant **không hiệu lực** trong lúc khóa. |

<a id="sq-01"></a>

**SQ-01 — Đăng ký (thay TV1 §5.1).** Hủy trước gửi là thao tác UI, không giữ khóa. Username/email chuẩn hóa trước UQ; trùng đồng thời ánh xạ field, không log mật khẩu.

```plantuml
@startuml
actor "Khách" as U
boundary AccountController as C
control RegistrationService as S
participant TransactionManager as T
participant IdentityRepository as R
U -> C : register(input)
C -> S : register(input)
alt định dạng / xác nhận mật khẩu sai
 S --> C : 422 fieldErrors (chưa mở TX)
else input hợp lệ
 S -> T : begin()
 S -> R : insertUser(tx,user)
 ref over S,R : Nếu bước trước thành công: insertPersonalScope rồi insertProfile
 alt trùng định danh hoặc lỗi bất kỳ bước ghi nào
  S -> T : rollback(tx)
  S --> C : 409 DUPLICATE_IDENTITY hoặc 503
 else cả ba bản ghi hợp lệ
  S -> T : commit(tx)
  S --> C : 201 RegistrationView; không phiên
 end
end
C --> U : hiện lỗi hoặc liên kết đăng nhập
@enduml
```

<a id="sq-02"></a>

**SQ-02 — Phiên (thay SQ-02/A02 và bổ sung 429).**

```plantuml
@startuml
actor "Người dùng" as U
boundary AccountController as C
control AuthenticationService as S
participant LoginLimiter as L
participant IdentityRepository as R
U -> C : login(input)
C -> S : login(input)
S -> L : check(loginKey)
alt vượt giới hạn
 S --> C : 429 + Retry-After
else trong giới hạn
 S -> R : lookupCredential(identifier)
 S -> S : verifyAndCreateSession(credential,password)
 alt sai / không hoạt động
  S --> C : 401 INVALID_CREDENTIALS
 else lỗi lưu phiên
  S --> C : 503; TX phiên rollback
 else phiên đã commit
  S --> C : 200 SessionView + Set-Cookie
 end
end
C --> U : đăng nhập hoặc sửa lỗi
@enduml
```

A04: `session` → `authenticate` + lấy scope còn quyền, không lưu; A03: `logout` thu hồi row của cookie đúng phiên (idempotent; cookie không còn hiệu lực không thu hồi phiên khác) trong TX, commit rồi 204. Mất mạng khi logout: dọn màn riêng, không nói đã thu hồi; chỉ thử lại chính cookie của lần đó nếu vẫn có, không đăng xuất phiên mới vô tình. Request sau 401 phải đăng nhập lại.

<a id="sq-03"></a>

**SQ-03 — Hồ sơ, phạm vi và consent (thay mô tả tích hợp TV1 SQ-03).**

| Bước | Thông điệp và nhánh kết thúc |
|---|---|
| 1 | UI-03 → ProfileController `getProfile` → ProfileService.`getProfile(caller)` → ProfileRepository.`loadOwned`; UI-03 cũng gọi `listScopes` của WorkspaceScopeService qua boundary. Đọc profile/grants chỉ của chính mình; chọn nhóm không nạp ràng buộc người khác. |
| 2 | UI-03 gửi `updateProfile` hoặc `setProfileGrant` → ProfileService.`updateProfile(caller,input)` / `.setGrant(caller,groupId,granted,expectedVersion)`; mở TX sau xác nhận, IAccessGuard.`authorize` theo phạm vi, so profile.version; `replaceConstraints` hoặc `upsertGrant` → `AuditPort.append` → commit → 200. Không quyền/version lỗi/lỗi ghi → rollback → 404/409/422/503; khi failed UI giữ nhập liệu không nhạy cảm tùy lỗi, không đánh dấu đã lưu/rút quyền. |
| 3 | UI chọn phạm vi → `switchScope` → WorkspaceScopeService.`switchScope(caller,input)` → guard scope + profile.version → lưu lastScopeId, tăng version khi đổi → commit → 200. Đọc UI mới bằng scope path; màn cũ dọn trước khi nạp màn mới. Mất quyền → rollback, GET danh sách scope và về cá nhân. Không chuyển dữ liệu. |

<a id="sq-04"></a>

**SQ-04 — Tạo nhóm, lời mời (thay TV1 §5.4).**

```plantuml
@startuml
actor "Thành viên" as U
boundary GroupController as C
control GroupService as S
participant TransactionManager as T
participant GroupRepository as R
participant InboxService as I
U -> C : createGroup / invite / respondInvitation / cancelInvitation
C -> S : cùng operation(caller,path,input)
S -> T : begin()
ref over S,R : Guard account + scope + vai trò/recipient + version
alt guard sai, lời mời hết hạn hoặc không được thấy
 S -> T : rollback(tx)
 S --> C : 404 / 403 / 409
else đủ quyền
 alt tạo nhóm
  S -> R : insertScope(tx,groupId)
  S -> R : insertGroup(tx,group)
  S -> R : activateMember(tx,groupId,creator,true)
 else mời mới
  S -> R : saveInvitation(tx,invitation,null)
  S -> I : notifyInvitation(tx,invitation)
 else chấp nhận / từ chối / hủy
  opt chỉ khi ACCEPT và còn hạn
   S -> R : activateMember(tx,groupId,recipient,false)
  end
  S -> R : saveInvitation(tx,invitation,expectedVersion)
 end
 alt bất kỳ write hoặc audit lỗi
  S -> T : rollback(tx)
  S --> C : lỗi, không cấp quyền
 else ghi thành công
  S -> T : commit(tx)
  S --> C : 200 / 201 theo A09-A15
 end
end
C --> U : dữ liệu mới hoặc sửa lỗi
@enduml
```

Trong nhóm bước ghi dừng tại lỗi đầu; `InboxService.notifyInvitation(tx,invitation):Id` ghi recipient và thông báo cùng TX. A12 trùng PENDING còn hạn hoặc đã là member → trả trạng thái hiện có 200 (không vào nhánh mời *mới*). Hạn được kiểm `now>=expiresAt` (7 ngày cấu hình); projection coi hết hạn ngay, mời mới chuyển row hết hạn thành EXPIRED trước insert mới dưới khóa. Lỗi nhận lời không cấp quyền. A10/A11/A28 đọc qua `authorize` cho mỗi request; A13 chỉ recipient, không mở dữ liệu nhóm.

<a id="sq-04b"></a>

**SQ-04B — Rời/loại/chuyển trưởng (thay TV1 §5.5).** Câu “chuyển quyền trước” của UC-04 thực hiện bằng **A18 riêng đã commit** rồi mới gửi A17; nếu hủy A18 thì không chuyển, nếu hủy A17 sau khi đã chuyển thì vẫn còn member, quyết định A18 không đảo. Đây là cách đơn giản theo SRS, không mở TX rồi đợi chọn.

```plantuml
@startuml
actor "Thành viên / trưởng nhóm" as U
boundary GroupController as C
control MembershipService as S
participant TransactionManager as T
participant IAccessGuard as G
participant GroupRepository as R
participant IOpenAssignmentPort as P
participant ProfileService as PS
alt hủy trước gửi
 note over U : Không request, không ghi
else đã xác nhận
 U -> C : transferLeader / leaveGroup / removeMember
 C -> S : cùng operation(caller,groupId,input)
 S -> T : begin()
 S -> G : authorize(caller,groupId,permission,tx)
 alt mất quyền/version hoặc trưởng còn người nhưng chưa chuyển
  S -> T : rollback(tx)
  S --> C : 404/403/409 hoặc 422 LEADER_TRANSFER_REQUIRED
 else quyết định hợp lệ
  ref over S,R : Trưởng duy nhất + confirmDeactivateGroup thì ngừng nhóm
  S -> R : applyMembershipDecision(tx,decision)
  opt rời, bị loại hoặc ngừng nhóm
   S -> P : clearOpenAssignments(tx,groupId,memberId)
   S -> PS : revokeForScopeInTx(tx,memberId,groupId,at)
  end
  alt một ghi hoặc audit lỗi
   S -> T : rollback(tx)
   S --> C : lỗi, giữ nguyên quyền và phân công
  else tất cả ghi được
   S -> T : commit(tx)
   S --> C : 200 GroupResult
  end
 end
 C --> U : màn hình nhóm hoặc về Cá nhân
end
@enduml
```

Trưởng cuối chưa xác nhận ⇒ 422 `CONFIRM_GROUP_CLOSE`/UI hỏi ngoài TX; hủy kết thúc. A18 chỉ đổi leader, kiểm đúng successor ACTIVE và group version; hạ cờ trưởng cũ trước bật cờ mới cùng TX. A17/A16 khóa và thu hồi grant dưới cùng scope; không thu hồi toàn bộ phiên của member còn quyền cá nhân.

<a id="sq-15"></a>

**SQ-15 — Tài khoản (thay nhánh ghi tích hợp TV1 §5.6; dùng quy tắc C7).**

| Thứ tự | Lời gọi/guard → kết quả |
|---|---|
| Mở trước TX | UI-19 → A19/A20, hoặc A29 (`previewDeactivation`) → AdminAccountService tương ứng → `requireAdmin` → GroupRepository.`findAffectedMemberships`; projection ứng viên kế nhiệm/đóng nhóm theo snapshot, tạo `impactFingerprint` (khóa/version của nhóm+member+eligibility, kết quả dự kiến). Chỉ hiện hộp tác động khi **vô hiệu hóa**. Hủy không ghi. |
| A21/A22 | AdminAccountService.`createAccount` → RegistrationService.`createUser` dùng SQ-01 + audit một TX; `.updateAccount` đổi username/email ở ACCOUNT, displayName tại USER_PROFILE, so `expectedVersion` ACCOUNT (nếu đổi displayName yêu cầu thêm `expectedProfileVersion` vì hai đối tượng), tăng version tương ứng; không sửa hồ sơ ăn/quyền admin. Trùng ⇒ 409, mọi ghi lỗi rollback. |
| A23–25 | AdminAccountService.`lockAccount/unlockAccount/deactivateAccount` → begin → `requireAdmin` + khóa target/account/scope liên quan, cấm target ADMIN; nếu đã đúng trạng thái trả 200 current sau xác thực (TX đọc, không audit lặp); DEACTIVATED không mở khóa. Lệnh mới so version, khi vô hiệu hóa so `impactFingerprint` và xác nhận. Bản xem khác → rollback 409 `IMPACT_CHANGED`, gọi A29 lại. |
| Ghi | LOCKED: `setAccountStatus` + `revokeSessions`; không thay leader/membership/assignment. UNLOCK: set ACTIVE, không phục hồi phiên cũ. DEACTIVATED: `applyDeactivationInTx` → `setAccountStatus`, `revokeSessions`, `applyMembershipDecision`, `clearOpenAssignments`, `revokeForScopeInTx`; reset ngữ cảnh/thu hồi quyền. Nếu không có member/account ACTIVE để kế nhiệm, ngừng nhóm, giữ lịch sử, gỡ phân công mở/thu hồi grant mọi người còn bị ảnh hưởng. Chèn audit chung. |
| Kết thúc | Bất kỳ guard/ghi lỗi → rollback toàn bộ rồi trả 4xx/503, không tiếp tới commit. Chỉ khi tất cả thành công → commit → 200 AccountStateResult, UI cập nhật/tải A20. Nếu mất phản hồi, tải bản hiện tại/audit, không tự phát quyết định mới. |

## Bảng bao phủ nhánh và hợp đồng bổ sung

| Use Case / nhánh | Nơi xử lý / ghi và lỗi |
|---|---|
| UC-01 chính, A1, E1–E3 | SQ-01: ba bản ghi một TX; hủy không gửi, trùng 409, không 201 nếu rollback. |
| UC-02 chính/A1/A2/E1–E3 | SQ-02: login hợp lệ, logout/revoke, hết phiên/locked, rate-limit 429. |
| UC-03 A1/A2/A3/A4 [BT-R01], E1/E2 | SQ-03 + H1: đọc chính chủ, đổi scope, raw chờ chuẩn hóa, cấp/thu hồi; version sai hoặc ngoài quyền dừng. |
| UC-04 A1–A3/E1–E2 | SQ-04 + A12–15/A28: mời, chấp nhận/từ chối/hủy, pending/hết hạn, không cấp grant tự động. |
| UC-04 A4–A6/E3 | SQ-04B: loại/rời/chuyển trưởng; gỡ phân công và grant cùng TX. |
| UC-15 A1–A4/E1–E3 | SQ-15 + bảng A19–29: tạo/sửa, khóa, mở, vô hiệu hóa; lặp đúng trạng thái no-op, lỗi tác động rollback. |

## Sơ đồ mở rộng và đối chiếu thông điệp

<a id="sq-03-uml"></a>

### SQ-03 · Hồ sơ và phạm vi

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người dùng" as U
boundary "ProfileController" as B
control "ProfileService" as S
participant "IAccessGuard" as A
participant "ProfileRepository" as R
participant "TransactionManager" as T
U -> B : getProfile / updateProfile / setProfileGrant
B -> S : getProfile / updateProfile / setGrant
alt đọc Hồ sơ/phạm vi/quyền
 ref over S,A : Xác thực USER chính chủ, chặn trước truy repo nếu không hợp lệ
 S -> R : loadOwned(caller.accountId)
 S --> B : 200 projection chính chủ hoặc 401
else xác nhận chỉnh/lưu grant
 S -> T : begin()
 ref over S,A : Kiểm Caller/whoami ở cùng TX, kiểm version hồ sơ khi ghi
 ref over S,A : Grant cần scope nhóm hiện có tư cách; không cấp hộ
 alt sai quyền, phiên bản hoặc chưa xác nhận xóa
  S -> T : rollback(tx)
  S --> B : 401/404/409/422
 else quyền và input hợp lệ
  S -> R : replaceConstraints hoặc upsertGrant trong tx
  alt ghi bất kỳ phần nào lỗi
   S -> T : rollback(tx)
   S --> B : 409/503
  else thành công
   S -> T : commit(tx)
   S --> B : 200 ProfileView hoặc GrantView
  end
 end
end
ref over B,S : A07/A08 do WorkspaceScopeService xử lý theo bảng ngay trên
B --> U : hiển thị hồ sơ hoặc hướng xử lý
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `getProfile / updateProfile / setProfileGrant` | `ProfileController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `getProfile / updateProfile / setGrant` | `ProfileService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `loadOwned(caller.accountId)` | `ProfileRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `replaceConstraints hoặc upsertGrant trong tx` | `ProfileRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sq-15-uml"></a>

### SQ-15 · Vô hiệu hóa trưởng nhóm

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Quản trị" as U
boundary "AdminAccountController" as B
control "AdminAccountService" as S
participant "IAccessGuard" as A
participant "IdentityRepository" as R
participant "TransactionManager" as T
participant "IOpenAssignmentPort" as I
U -> B : previewDeactivation(accountId)
B -> S : previewDeactivation(admin,accountId)
S -> A : requireAdmin(admin)
alt ngoài quyền
 S --> B : 401/403/404
 B --> U : Dừng, không lộ ImpactView
else xem trước thành công
 S --> B : ImpactView
 B --> U : hiển thị tác động, hủy thì không ghi
end
opt người dùng đã có preview hợp lệ và xác nhận
U -> B : deactivateAccount(cmd,expectedVersion,impactFingerprint)
B -> S : deactivateAccount(admin,accountId,cmd)
S -> T : begin()
S -> A : requireAdmin(admin,tx)
ref over S,R : Khóa target/account/scope, so version và tác động; cấm target ADMIN
alt guard lỗi hoặc tác động đã đổi
 S -> T : rollback(tx)
 S --> B : 403/404/409
else target đã vô hiệu hóa
 S -> T : commit(tx đọc)
 S --> B : 200 trạng thái đích, không ghi lại
else cần ghi thay đổi
 ref over S,R : chọn ACTIVE sớm nhất hoặc ngừng nhóm; thu hồi session/grant
 S -> I : clearOpenAssignments(tx,groupId,memberId)
 ref over S,R : Audit cùng tx; khóa A23 không làm nhánh tác động nhóm
 alt bất kỳ ghi nào lỗi
  S -> T : rollback(tx)
  S --> B : 409/503
 else commit đủ
  S -> T : commit(tx)
  S --> B : 200 AccountStateResult
 end
end
B --> U : tải A20 hoặc xem lại preview
end
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `previewDeactivation(accountId)` | `AdminAccountController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `previewDeactivation(admin,accountId)` | `AdminAccountService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `requireAdmin(admin)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `deactivateAccount(cmd,expectedVersion,impactFingerprint)` | `AdminAccountController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `deactivateAccount(admin,accountId,cmd)` | `AdminAccountService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `requireAdmin(admin,tx)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx đọc)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `clearOpenAssignments(tx,groupId,memberId)` | `IOpenAssignmentPort` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |



## Đối chiếu message từ boundary đến control

Chữ ký công khai của boundary là `operationId(HttpRequest):HttpResponse`; thẻ chứa mẫu request/response/lỗi. Bảng lớp nhận ở trên mô tả message phía trong tới repository/port, đặc biệt khi truyền `tx`.

| Message ở biên | Operation nhận | Realization / nhánh |
|---|---|---|
| [A01 `register`](../API/identity.md#a01) | `RegistrationService.register` | [SQ-01](#sq-01) · UC-01 chính/E1–E3 |
| [A02 `login`](../API/identity.md#a02) | `AuthenticationService.login` | [SQ-02](#sq-02) · UC-02 chính/A1–A2/E1–E3 |
| [A03 `logout`](../API/identity.md#a03) | `AuthenticationService.logout` | [SQ-02](#sq-02) · UC-02 chính/A1–A2/E1–E3 |
| [A04 `getSession`](../API/identity.md#a04) | `AuthenticationService.session` | [SQ-02](#sq-02) · UC-02 chính/A1–A2/E1–E3 |
| [A05 `getProfile`](../API/identity.md#a05) | `ProfileService.getProfile` | [SQ-03](#sq-03) · UC-03 A1/A3 |
| [A06 `updateProfile`](../API/identity.md#a06) | `ProfileService.updateProfile` | [SQ-03](#sq-03) · UC-03 A3/E1 |
| [A07 `listScopes`](../API/identity.md#a07) | `WorkspaceScopeService.listScopes` | [SQ-03](#sq-03) · UC-03 A2/E2 |
| [A08 `switchScope`](../API/identity.md#a08) | `WorkspaceScopeService.switchScope` | [SQ-03](#sq-03) · UC-03 A2/E2 |
| [K01 `lookupActiveOptions`](../API/identity.md#k01) | `CatalogQueryService.lookupActiveOptions` | [SQ-03](#sq-03) · UC-03 A3 và form dùng danh mục |
| [A26 `listProfileGrants`](../API/identity.md#a26) | `ProfileService.listProfileGrants` | [SQ-03](#sq-03) · UC-03 A4 [BT-R01] |
| [A27 `setProfileGrant`](../API/identity.md#a27) | `ProfileService.setGrant` | [SQ-03](#sq-03) · UC-03 A4 [BT-R01] |
| [A09 `createGroup`](../API/identity.md#a09) | `GroupService.createGroup` | [SQ-04](#sq-04) · UC-04 chính |
| [A10 `getGroup`](../API/identity.md#a10) | `GroupService.getGroup` | [SQ-04](#sq-04) · UC-04 chính/A1/A6 |
| [A11 `listMembers`](../API/identity.md#a11) | `GroupService.listMembers` | [SQ-04](#sq-04) · UC-04 A1/A6; UC-11 chọn người ăn |
| [A12 `invite`](../API/identity.md#a12) | `GroupService.invite` | [SQ-04](#sq-04) · UC-04 A1/E1 |
| [A13 `listInvitations`](../API/identity.md#a13) | `GroupService.listInvitations` | [SQ-04](#sq-04) · UC-04 A2/E2 |
| [A28 `listGroupInvitations`](../API/identity.md#a28) | `GroupService` | [SQ-04](#sq-04) · UC-04 A1/E1 |
| [A14 `respondInvitation`](../API/identity.md#a14) | `GroupService.respondInvitation` | [SQ-04](#sq-04) · UC-04 A2/A3/E2 |
| [A15 `cancelInvitation`](../API/identity.md#a15) | `GroupService.cancelInvitation` | [SQ-04](#sq-04) · UC-04 A3/E2 |
| [A16 `removeMember`](../API/identity.md#a16) | `MembershipService.removeMember` | [SQ-04B](#sq-04b) · UC-04 A4/E3 |
| [A17 `leaveGroup`](../API/identity.md#a17) | `MembershipService.leaveGroup` | [SQ-04B](#sq-04b) · UC-04 A5/E3 |
| [A18 `transferLeader`](../API/identity.md#a18) | `MembershipService.transferLeader` | [SQ-04B](#sq-04b) · UC-04 A6 |
| [A19 `listAccounts`](../API/identity.md#a19) | `AdminAccountService.listAccounts` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
| [A20 `getAccount`](../API/identity.md#a20) | `AdminAccountService.getAccount` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
| [A21 `createAccount`](../API/identity.md#a21) | `AdminAccountService.createAccount` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
| [A22 `updateAccount`](../API/identity.md#a22) | `AdminAccountService.updateAccount` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
| [A23 `lockAccount`](../API/identity.md#a23) | `AdminAccountService.lockAccount` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
| [A24 `unlockAccount`](../API/identity.md#a24) | `AdminAccountService.unlockAccount` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
| [A29 `previewDeactivation`](../API/identity.md#a29) | `AdminAccountService.previewDeactivation` | [SQ-15](#sq-15) · UC-15 A4/E2 |
| [A25 `deactivateAccount`](../API/identity.md#a25) | `AdminAccountService.deactivateAccount` | [SQ-15](#sq-15) · UC-15 chính/A1–A4/E1–E3 |
