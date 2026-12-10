# Hợp đồng API backend

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

<a id="http"></a>

## 5. Hợp đồng HTTP dùng để lập trình

**Áp dụng toàn bộ các bảng:** base `/api/v1`; `S=/scopes/{scopeId}`, `G=S/group` (chỉ scope GROUP), `L=S/shopping-lists`, `P=S/meal-plans`, `R=S/recipes`, `AD=/admin`. Mọi path ID UUID; cookie/CSRF theo H5; path scope + FK không cấp quyền. Input không khai báo bị từ chối (không nhận actor/hash/status server tự đặt). JSON camelCase, UTF-8, timestamp UTC `Z`, ngày ISO `YYYY-MM-DD` theo `Asia/Ho_Chi_Minh`. `Qty` decimal **chuỗi** không exponent, miền lưu H2; DAY cùng ngày, WEEK 1–7 ngày kể hai đầu; `V≥1` trừ nullable kỳ vọng cờ chưa có. `Name` trim 1–200, `Code` 1–64 chuẩn hóa; `Reason` 1–1000 nếu không ghi khác; mật khẩu 8–72 bytes UTF-8, hash theo H5, không trim (quy ước kỹ thuật H5, băm Argon2id); email chuẩn hóa và validate cú pháp, username 3–64 ký tự chữ/số/`._-`, không có `@`. Các giới hạn chuỗi do server kiểm. `Page<T>{items:T[],page:Int,pageSize:Int,total:Int,capturedAt:Instant}` với `page=1`,`pageSize=20`, tối đa 100; lọc quyền **trước** count/page; sort allowlist, thêm ID ổn định. `q` ≤200, không dấu/hoa thường khi áp dụng. Không body nếu ghi `—`; GET/DELETE chỉ query, không JSON payload. 201 tạo có `Location` trỏ tài nguyên đọc được khi có route đọc (ví dụ change/recipe/plan); 204 không body; kết quả PUT/POST cập nhật 200 trừ trường hợp bảng ghi khác. Server response không nhận `latest` có thể lộ quyền cũ; UI GET lại khi cần.

**Cấu hình bản thử (Q7; quy tắc riêng xem [Quyet_Dinh.md](Quyet_Dinh.md#dong-bo)):** cookie `dctl_sid` (`COOKIE_SECURE=false` khi dev http, `true` khi HTTPS; `TRUST_PROXY=false` mặc định, `loopback` sau reverse proxy cục bộ); login A02 tối đa 5 lần thất bại/300 s; AI R3 tối đa 10 yêu cầu/60 s theo (accountId, scopeId) → 429 + `Retry-After`; timeout provider 10000 ms. Nhãn: `[BT-R01]` A26/A27; `[BT-R02]` metadata hậu kiểm AI ở R3/R4; `[BT-R03]` S00, A29, K01 (chỉ đọc hỗ trợ xác nhận/tra cứu); `[BT-R04]` P01–P03 (PWA Web Push, tổng 95 route `/api/v1`).

| HTTP | Code mẫu → xử lý UI |
|---|---|
| 400 | `MALFORMED_REQUEST` (JSON/UUID/kiểu không parse, thiếu key bắt buộc) → sửa form/cấu hình gửi, không retry tự động. |
| 401 | `UNAUTHENTICATED` hoặc `INVALID_CREDENTIALS` → dọn cache riêng/đến UI-02; màn login giữ identifier, xóa mật khẩu. |
| 403 / 404 | `FORBIDDEN` khi thiếu quyền thao tác trên vùng đã thấy, `NOT_FOUND` chung cho thiếu/ngoài quyền. Dọn tab/cached object; re-fetch A07 khi scope hoặc đối tượng nhóm không còn như UF-05. Không nêu đối tượng tồn tại. |
| 409 | `VERSION_CONFLICT`, `IDEMPOTENCY_MISMATCH`, `PREVIEW_CHANGED` hoặc code chuyên biệt → không ghi đè; đọc lại, hiển thị khác biệt; không tự đổi version/key. |
| 422 | `VALIDATION_FAILED` hoặc code chuyên biệt → hiện lỗi theo trường, focus trường đầu; nếu hard/grant thiếu, không render kết quả cũ, mời xác nhận lại. |
| 429 | `RATE_LIMITED` + `Retry-After` → đếm chờ, cho thử lại theo chủ động, không thêm lần gọi AI. |
| 503 / mạng | `SERVICE_UNAVAILABLE` hoặc `..._SOURCE_UNAVAILABLE` → trạng thái không đọc được / kết quả ghi chưa rõ, không vẽ 0 hoặc báo thành công. Với key: gửi lại nguyên request; không key: đối soát qua GET/audit trước khi người dùng quyết định gửi mới. |

```json
{"code":"VALIDATION_FAILED","message":"Số lượng phải lớn hơn 0.","fieldErrors":[{"field":"items[0].quantity","code":"POSITIVE_REQUIRED","message":"Nhập số lượng dương."}],"correlationId":"demo-01"}
```

`Error{code:String,message:String,fieldErrors?:[{field:String,code:String,message:String}],correlationId:String}` phẳng. Các lỗi dưới đây là bổ sung cho lỗi chung theo quyền/kiểu/nguồn, không cho phép bỏ guard. Bảng gắn `UI` và `A/E` vào §4/6/7; control nhận đúng DTO, operation ở §4. Dùng schema chung + giá trị mẫu tại mỗi nhóm; ID trong ví dụ JSON là fixture giả hợp lệ.

<a id="api-identity"></a>

### 5.1. Tài khoản, hồ sơ, nhóm và quản trị tài khoản

**DTO dùng chung:** `Register{displayName,username,email,password,confirmPassword}`, `AccountView{accountId,displayName,username,email,role,status,version,profileVersion}` chỉ chính chủ/admin theo projection; `SafeAccount{accountId,displayName,role,status}` cho phiên. `SessionView{account:SafeAccount,expiresAt,csrfToken,currentScopeId:Id?,scopes:ScopeOption[]}`, `ScopeOption{scopeId,type:PERSONAL|GROUP,label}` và `ScopeSelection{currentScopeId,scopes,profileVersion}`. ADMIN mặc định chuyển khu quản trị, `currentScopeId=null` nếu không phạm vi; không dùng A07 để suy quyền admin kho. `ProfileView{accountId,displayName,constraints:[{constraintId,ruleId?,rawValue?,strength}],constraintsConfirmedAt?,version,grants:GrantView[]}` (owner-only); input `ProfileWrite{expectedVersion,displayName,constraints:[{ruleId?,rawValue?,strength}],confirmConstraints:Boolean,confirmRemoval:Boolean=false}`; mỗi dòng có ruleId hoặc rawValue (≤2000), allergy luôn HARD; raw chưa map giữ và flag, trả warning nghiệp vụ qua trường `constraintsConfirmedAt`/trạng thái xác minh, không dùng raw cho AI. Xác nhận bộ rỗng ghi nhận đã xem, không chứng nhận an toàn. `GroupView{groupId,name,description?,status,version,currentUserIsLeader}`; `MemberView{accountId,displayName,joinedAt,isLeader,membershipStatus,version}` chỉ thành viên hiện hành trong group; `InvitationView{invitationId,groupId,groupName,status,expiresAt,version}` thêm `recipientId` cho leader/recipient, không trả email ngoài mục đích. `GroupResult{groupId,version,groupStatus,memberStatus?:ACTIVE|LEFT|REMOVED,leaderAccountId:Id?,affectedLists:Id[],nextScopeId:Id?}`. `AccountStateResult{accountId,status,version}` dùng cả no-op, UI tải A20; `ImpactView{groupActions:[{groupId,action:TRANSFER_LEADER|DEACTIVATE_GROUP,successorAccountId:Id?}],impactFingerprint:String}`.

| Mã · operationId | Method/path | Quyền · input → success; lỗi đặc trưng/ghi | UI |
|---|---|---|---|
| A01 `register` | POST `/auth/register` | Công khai · Register → 201 `{accountId,status:ACTIVE,personalScopeId,nextAction:LOGIN}`; 409 `DUPLICATE_IDENTITY` kèm field, 422 mật khẩu/định dạng; SQ-01; không phiên. | 01 |
| A02 `login` | POST `/auth/login` | Công khai · `{identifier,password}` → 200 SessionView + cookie; 401 chung/429; chỉ ghi phiên, chọn scope gần nhất còn quyền. | 02 |
| A03 `logout` | POST `/auth/logout` | Phiên cookie cùng origin (nếu đã mất phiên, no-op khi same-origin) · — → 204; revoke row và clear cookie; mất mạng không hứa đã revoke. | 02 |
| A04 `getSession` | GET `/auth/session` | Phiên · — → 200 SessionView; 401 hết hạn/locked; chỉ đọc. | Shell |
| A05 `getProfile` / A06 `updateProfile` | GET / PUT `/me/profile` | Chính chủ USER · — → 200 ProfileView / ProfileWrite → 200 ProfileView; 409 version, 422 chưa xác nhận xóa; profile+1, flag/audit cùng TX. | 03 |
| A07 `listScopes` / A08 `switchScope` | GET `/me/scopes` / PUT `/me/current-scope` | Chính chủ USER · — / `{scopeId,expectedVersion}` → 200 ScopeSelection; 404 scope, 409 profile; A08 ghi lastScope, không chuyển dữ liệu. | 03/Shell |
| K01 `lookupActiveOptions` **[BT-R03]** | GET `/catalog/options` | Phiên USER · `kind` bắt buộc, q/page, `foodId?` cho conversion, `categoryId?` cho food → 200 `Page<Option>`; 422 loại/food sai, 503 nguồn; chỉ danh mục dùng mới, không đọc kho/hồ sơ. | 03/05–09/13–14 |
| A26 `listProfileGrants` / A27 `setProfileGrant` **[BT-R01]** | GET `/me/profile/grants` / PUT `/me/profile/grants/{groupId}` | Chính chủ USER · — → 200 `{items:GrantView[],profileVersion}` (chỉ nhóm hiện có quyền, có thể gồm no-row null) / `{granted:Boolean,expectedVersion}` → 200 GrantView; 404 nhóm, 409 version; H1, tăng grant/profile khi đổi. | 03 |
| A09 `createGroup` | POST `/groups` | USER · `{name,description?:String≤2000}` → 201 GroupView; 422 tên; tạo scope trước group/member cùng TX. | 04 |
| A10 `getGroup` / A11 `listMembers` | GET `G` / GET `G/members` | Member hiện tại · — → 200 GroupView / page → 200 `Page<MemberView>` (joinedAt, ID); 404 không thấy; chỉ đọc. | 04/14 |
| A12 `invite` | POST `G/invitations` | Leader · `{recipientIdentifier,expectedVersion}` (version nhóm) → 201 InvitationView hoặc 200 `{alreadyMember:true}`/InvitationView hiện có; 422 người nhận không hợp lệ, 409 version; tạo inbox cùng TX, PENDING chưa cấp quyền; tăng version group khi ghi. | 04 |
| A13 `listInvitations` / A28 `listGroupInvitations` | GET `/me/invitations` / GET `G/invitations` | Đúng recipient / leader · status?,page → 200 `Page<InvitationView>` mới nhất trước; 404 group A28; không tự thêm membership. | 04/10 |
| A14 `respondInvitation` | POST `/invitations/{invitationId}/response` | Đúng recipient · `{decision:ACCEPT\|REJECT,expectedVersion}` → 200 InvitationView; 409 `INVITATION_NOT_PENDING` kể cả hết hạn/đã hủy (lệch version 409); chấp nhận ghi membership và status cùng TX, tăng group version; không cấp grant tự động. | 04/10 |
| A15 `cancelInvitation` | DELETE `G/invitations/{invitationId}` | Leader · `?expectedVersion=...` (invitation) → 200 InvitationView `CANCELLED`; 409 hết hạn/đã xử lý/version; tăng invitation/group, audit. | 04 |
| A16 `removeMember` | DELETE `G/members/{accountId}` | Leader · `?expectedVersion=...` (group) → 200 GroupResult; 409 version/422 không tự loại trưởng; gỡ phân công/grant/reset theo TX-05. | 04 |
| A17 `leaveGroup` / A18 `transferLeader` | POST `G/leave` / POST `G/transfer-leader` | Member / leader · `{expectedVersion,confirmDeactivateGroup:Boolean=false}` / `{expectedVersion,successorAccountId,confirmed:true}` → 200 GroupResult; 422 `LEADER_TRANSFER_REQUIRED`/`CONFIRM_GROUP_CLOSE`/successor không ACTIVE; 409 version; SQ-04B. | 04 |
| A19 `listAccounts` / A20 `getAccount` | GET `AD/accounts` / GET `AD/accounts/{accountId}` | ADMIN · q/status/page → `Page<AccountView>` / — → AccountView + `activeSessionCount` (chỉ số đếm, không token); 200; 404 thiếu target; không có kho/constraint. | 19 |
| A21 `createAccount` | POST `AD/accounts` | ADMIN · `{displayName,username,email,initialPassword}` → 201 AccountView; 409 định danh đã dùng, 422 mật khẩu; USER+scope+profile+audit, không tự cấp admin; đối soát theo định danh khi mất phản hồi. | 19 |
| A22 `updateAccount` | PATCH `AD/accounts/{accountId}` | ADMIN · `{expectedVersion,username?,email?,displayName?,expectedProfileVersion?}` (ít nhất 1 trường thay; expectedProfileVersion bắt buộc nếu đổi displayName) → 200 AccountView; 409 version/định danh; SQ-15, không đổi vai trò/password/constraint. | 19 |
| A23 `lockAccount` / A24 `unlockAccount` | POST `AD/accounts/{accountId}/lock` / `/unlock` trên cùng resource | ADMIN · `{expectedVersion,reason}` / `{expectedVersion}` → 200 AccountStateResult; 403 bảo vệ admin duy nhất; 409 state/version; revoke phiên khi khóa, không tính tác động nhóm, không mở DEACTIVATED. | 19 |
| A29 `previewDeactivation` **[BT-R03]** / A25 `deactivateAccount` | GET `AD/accounts/{accountId}/deactivation-preview` / POST `AD/accounts/{accountId}/deactivate` | ADMIN · — → 200 ImpactView / `{expectedVersion,reason,confirmGroupImpact:true,impactFingerprint}` → 200 AccountStateResult; 409 `IMPACT_CHANGED`/version, 403 bảo vệ admin duy nhất; TX-05, giữ lịch sử. | 19 |

**Tra giá trị chuẩn cho form:** `CatalogOptionsController.lookupActiveOptions` → `CatalogQueryService.lookupActiveOptions(caller,query):Page<Option>` → `CatalogLookup.listActiveOptions(kind,filter,page,tx?):Page<Option>`; `kind=FOOD|CATEGORY|CONVERSION|DIETARY_RULE`; `Option{id,label,categoryId?,fromUnitId?,standardUnitId?,dimensionCode?,ruleKind?}` dùng ID của loại tương ứng. Conversion chỉ chọn revision hiện hành tới đích chuẩn, có thể lọc tương thích theo food/lô ở UI; form chữ tự do không suy ra conversion. Ví dụ `?kind=FOOD&q=cà` → page chứa `{id:<UUID>,label:"Cà chua",categoryId:<UUID>}` hoặc rỗng; 422 kind không có; read-only không version cạnh tranh, vẫn recheck active khi ghi. Đây là tra danh mục hỗ trợ UC hiện hành, không thêm UC/Story.

**Mẫu thay phần A10/A11/A13/A15 của TV1.** Ví dụ A15 gọi `?expectedVersion=1`, response 200 như entry dưới với version=2 và status CANCELLED; stale trả 409 `INVITATION_NOT_PENDING` (kèm `correlationId`), đọc A28; A10/A11 mất membership trả 404 `NOT_FOUND`; A13 người chưa có lời mời trả Page rỗng, phiên mất 401. A27 body `{"granted":true,"expectedVersion":4}` → Grant trong fixture; thu hồi cùng profileVersion cũ → 409 không ghi.

```json
{
  "group":{"groupId":"20000000-0000-4000-8000-000000000001","name":"Gia đình A","description":null,"status":"ACTIVE","version":3,"currentUserIsLeader":true},
  "members":{"items":[{"accountId":"20000000-0000-4000-8000-000000000002","displayName":"Thành viên A","joinedAt":"2026-11-18T01:00:00Z","isLeader":true,"membershipStatus":"ACTIVE","version":1}],"page":1,"pageSize":20,"total":1,"capturedAt":"2026-11-18T01:01:00Z"},
  "invitations":{"items":[{"invitationId":"20000000-0000-4000-8000-000000000003","groupId":"20000000-0000-4000-8000-000000000001","groupName":"Gia đình A","recipientId":"20000000-0000-4000-8000-000000000004","status":"PENDING","expiresAt":"2026-11-25T01:00:00Z","version":1}],"page":1,"pageSize":20,"total":1,"capturedAt":"2026-11-18T01:01:00Z"},
  "grant":{"scopeId":"20000000-0000-4000-8000-000000000001","granted":true,"grantVersion":1,"profileVersion":5,"grantedAt":"2026-11-18T01:02:00Z","revokedAt":null},
  "rateLimited":{"code":"RATE_LIMITED","message":"Đã thử quá nhiều lần. Vui lòng chờ trước khi thử lại.","correlationId":"demo-login"}
}
```

Mẫu trên là bộ fixture, từng giá trị con là body riêng. Trường hợp A12 xác định người đã tham gia nhưng không tiết lộ hồ sơ: `{alreadyMember:true}`; 404 cho ngoài group. Mẫu nhập đăng ký/login/nhóm/admin còn lại theo TV1 §6.3 về **giá trị minh họa**; khi thử thay mọi `"uuid"` bằng UUID fixture; schema/route/mã ở bảng này thắng (nhất là A08/A12/A22/A25). Lệnh A29 khi đã DEACTIVATED có thể trả tác động rỗng (A25 cùng trạng thái trả 200, không chuyển hai lần).

<a id="api-stock"></a>

### 5.2. Danh sách, kho và inbox

**Định nghĩa bằng tham chiếu có override:** TV2 §6.2–6.4 là schema/fixture của S01–11/I01–11/N01–03 (gồm từng filter, giới hạn, success mẫu và lỗi cho mỗi operation), trừ: Error theo §5 (đổi `error.fields[k]` sang phần tử `fieldErrors`), tất cả quyền/cookie H1/H5; `expectedLotVersion` của body I05/I09 đổi tên `expectedVersion` (I06/I07/I08 alloc giữ nguyên); collection page theo §5. `foodId=null` trong mẫu ManualLot TV2 chỉ cho nội dung tự do được đánh dấu **khi chỉnh/đối soát lô nhập từ danh sách**, không dùng cho lệnh nhập tay mới: I04 bắt `foodId` ACTIVE theo ST-16, thay fixture ManualLot bằng foodId `10000000-0000-4000-8000-000000000005`; tên lưu phải khớp chuẩn hoặc tên hiển thị do server chiếu, không tính nếu chưa map. I02 trả mốc `capturedAt` và `businessDate` trong body thêm vào LotView để hiện thời điểm; I05 trả tương tự. `S00` preview có type riêng. Việc gắn cờ nội dung áp dụng khi dòng tự do được phép ghi, không thế chỗ validate đơn vị/food của I04.

| Mã · operationId | Method/path | Input → success · quyền, khác biệt và ghi | UI |
|---|---|---|---|
| S01 `listLists` / S02 `getList` | GET `L` / `L/{listId}` | Filter/page / item filter → 200 Page hoặc ShoppingListView; scope read. S02 polling 2s, 404 list ngoài/ẩn; đọc. | 05/06 |
| S03 `createList` / S04 `updateList` / S05 `hideList` | POST `L` / PATCH `L/{listId}` / POST `L/{listId}/hide` | Scope ghi · CreateList/EditList/ListVersion+confirmed → 201 ListWriteResult /200 ListWriteResult /200 HiddenResult; version+audit; 422 kỳ/lượng/đơn vị, 409 stale, không thay mua. | 05/06 |
| S06 `addItem` / S07 `updateItem` / S08 `hideItem` | POST `L/{listId}/items` / PATCH `L/{listId}/items/{itemId}` / POST `L/{listId}/items/{itemId}/hide` | Scope ghi · AddItem/EditItem/ItemVersion+confirmed → 201/200/200 ItemWriteResult; 409 stale, dòng đã mua/khóa nguồn trùng; tăng list/item và tính trạng thái. | 06 |
| S00 `previewListScopeChange` **[BT-R03]** / S09 `changeListScope` | POST `L/{listId}/scope-preview` / POST `L/{listId}/scope` | H1 authorizeShare, chưa purchase. `{targetScopeId}` → 200 `{listId,version,targetScopeId,detachItems:[{itemId,enteredName,quantity,unitId}]}`; / ChangeScope → 200 ScopeWriteResult; 409 `PURCHASE_SCOPE_LOCKED`/version; 422 `DETACH_CONFIRMATION_REQUIRED` nếu còn dòng và chưa xác nhận; S00 không ghi, S09 TX-05. | 06 |
| S10 `assignItem` | PUT `L/{listId}/items/{itemId}/assignee` | Member có quyền ghi group · AssignItem → 200 ItemWriteResult; null gỡ, 422 invalid assignee, 409 stale, thông báo + assignment nguyên tử; không cấm người khác mua. | 06 |
| S11 `confirmPurchase` | POST `L/{listId}/purchases` | Scope ghi, list đúng ID · PurchaseCommand + key → 201/200 replay ChangeReceipt; 422 hạn/lượng/vượt; 409 version/key; TX-01. | 07 |
| I01 `listLots` / I02 `getLot` / I03 `getStorageGuide` | GET `S/lots` / `S/lots/{lotId}` / `S/lots/{lotId}/storage-guide` | Scope đọc · LotFilter/page / — / — → 200 Page/LotView/StorageGuide; không đổi kho, 404 ngoài quyền. | 08/10 |
| I04 `addLot` / I05 `editLot` | POST `S/lots` / PATCH `S/lots/{lotId}` | Scope ghi · ManualLot+key / EditLot → 201/200 replay ChangeReceipt /200 LotView; 422 hết hạn thiếu xác nhận/lý do hoặc food không chuẩn; 409 stale; kho+version/task. | 08 |
| I06 `previewUse` / I07 `confirmUse` | POST `S/use-preview` / POST `S/uses` | Scope đọc/ghi · UseNeed / UseCommand+key → 200 UseProposal /201/200 replay ChangeReceipt. Chỉ I07 TX-02; 409 version/key, 422 không đủ/hết hạn; không trừ nửa chừng. | 09 |
| I08 `discard` / I09 `correct` | POST `S/discards` / POST `S/corrections` | Scope ghi · DiscardCommand/CorrectionCommand + key → 201/200 replay ChangeReceipt; 422 reason hoặc lượng; 409 version/key; TX-02 riêng loại. | 09 |
| I10 `getChange` / I11 `listLotChanges` | GET `S/stock-changes/{changeId}` / `S/lots/{lotId}/changes` | Scope đọc · —/page → 200 ChangeReceipt/Page; 404 ngoài quyền kể cả receipt cũ, lịch sử không bị xóa. | 08/09 |
| N01 `listInbox` / N02 `markNotificationRead` / N03 `openNotification` | GET `/notifications` / PUT `/notifications/{notificationId}/read` / GET `/notifications/{notificationId}/target` | Recipient phiên + target guard H1 · filter/page / — / — → 200 Page<InboxEntry>/ReadResult/NotificationTarget; N02 write-once readAt; 404 khi không còn quyền đích. | 10 |
| P01 `getPushPublicKey` / P02 `subscribePush` / P03 `unsubscribePush` **[BT-R04]** | GET `/push/public-key` / POST `/push/subscriptions` / POST `/push/subscriptions/remove` | Phiên đăng nhập (P02/P03 kiểm `Origin` + `X-CSRF-Token`) · — / `{endpoint,keys:{p256dh,auth},expirationTime?}` / `{endpoint}` → 200 `{publicKey}` / 204 / 204; 422 allowlist host chống SSRF, 503 `PUSH_NOT_CONFIGURED`; giới hạn 10 đăng ký/tài khoản (cắt bản cũ nhất). Chi tiết tại [API/push.md](API/push.md). | 10 |

`ShoppingService.previewListScopeChange(caller,scopeId,listId,targetScopeId):ScopeChangePreview` mới; mô phỏng điều kiện S09 dưới snapshot không ghi; hủy chỉ dọn preview. Ví dụ gửi target scope như S09, response có dòng 200 g cần tách, S09 dùng version đã xem; 409 nếu có mua xen vào, không tách nửa chừng. Phần mua lấy fixture `PurchaseCommand` và `ChangeReceipt` TV2 §6.4: `201` trước, `200` cùng body/IDs khi key giống; sau đó S02 hiển thị 200 g Chưa mua. Khi I07 một lô stale, lỗi `{"code":"VERSION_CONFLICT","message":"Kho đã thay đổi. Tải lại đề xuất trước khi xác nhận.","correlationId":"demo-use"}`; lỗi nghiệp vụ lượng/expiry là 422, không thay HTTP 409.

#### Từ điển DTO/filters đã tích hợp

Miền enum dùng trong class/DTO (mã API, không phải trạng thái nghiệp vụ mới): `PeriodType={DAY,WEEK}`, `ListStatus={DRAFT,SHOPPING,COMPLETED}`, `LotState={VALID,EXPIRING,EXPIRED,USED_UP,DISCARDED}` tương ứng Còn hạn/Sắp hết hạn/Đã hết hạn/Đã dùng hết/Đã loại bỏ. `ChangeType={PURCHASE_IN,MANUAL_IN,USE,EXPIRED_DISCARD,OTHER_DISCARD,CORRECTION}`, `NotificationType={EXPIRY,ASSIGNMENT,INVITATION}`, `TaskStatus={PENDING,DONE}`, `RunStatus={RUNNING,SUCCEEDED,PARTIAL,FAILED}`, `TriggerType={SCHEDULED,LOT_CHANGED,RETRY}` đúng schema DB. `RequestState={IDLE,LOADING,SUBMITTING,SUCCESS,ERROR,UNKNOWN_RESULT}` chỉ trạng thái kỹ thuật UI.

`PageQuery{page:Int=1,pageSize:Int=20}`; filter list có periodType/status/fromDate/toDate, filter item có categoryId/assignedTo/purchaseState, LotFilter có q/categoryId/location/state/expiryFrom/expiryTo, InboxFilter có unreadOnly/type; mọi bộ lọc ngoài page đều optional, ID là UUID, state/type theo enum, location là chuỗi ≤200, date ISO và khoảng ngày hợp lệ. Không cho query field tùy ý. `SafeAudit` và `ModerationTarget` chỉ dùng các trường schema AUDIT_EVENT/MODERATION_CASE của DB §5.6: actor/scope/target/version/action hoặc rawValue tối thiểu, correlationId; không thêm payload hồ sơ. Access/Catalog ports là hợp đồng yêu cầu phía TV2, chưa là implementation của chủ module.

Kiểu dùng lại: `Id=UUID`, `Qty=chuỗi decimal không exponent`, `Date=YYYY-MM-DD`, `Instant=RFC3339 UTC`, `Name=chuỗi trim 1..200`, `Reason=chuỗi trim 1..1000`. Dấu `?` dưới đây cho phép null, trường có `=...` có mặc định; các trường khác bắt buộc. Qty nhập có thể đến 12 số lẻ để tính rồi chốt 6 số theo V-QD05; UI hiển thị lại lượng chốt, server từ chối lượng chốt 0/tràn. Không dùng chuỗi rỗng thay null. Danh sách dòng 1..100 mỗi request; quá giới hạn trả 422, có thể xác nhận thành nhiều lần riêng, không âm thầm cắt bớt.

| Schema | Trường và validation |
|---|---|
| FoodInput | `foodId:Id?`, `enteredName:Name`, `categoryOverrideId:Id?`, `quantity:Qty>0`, `conversionId:Id`. foodId null ⇒ phân loại mặc định Khác và flag kiểm duyệt; tên raw không tự thành thực phẩm chuẩn. Mã chuẩn phải đang dùng cho nhập mới; revision cũ vẫn đọc trong lịch sử. |
| CreateList | `name:Name`, `periodType:DAY\|WEEK`, `startDate:Date`, `endDate:Date`, `items:FoodInput[1..100]`. DAY cùng ngày, WEEK 1..7 ngày. Chỉ tạo dòng tay, không nhận sourcePlanId từ UI. |
| EditList | `expectedListVersion:Int`, `name:Name`, `periodType`, `startDate`, `endDate`; không nhận status/scope/isHidden tự do. |
| ListVersion / ItemVersion | `expectedListVersion:Int`; ItemVersion thêm `expectedItemVersion:Int`. Hide request thêm `confirmed:true`; đây là command xác nhận, không stored field mới. |
| AddItem / EditItem | FoodInput + expectedListVersion; EditItem thêm expectedItemVersion. Chỉ phần chưa mua; nguồn plan/needDate giữ nguyên. Dòng còn nguồn kế hoạch bắt buộc foodId chuẩn khác null và needDate hợp lệ theo DB §5.3; không đổi sang tên tự do trong khi vẫn giữ nguồn. Sửa food/unit/quantity phải giữ khóa nghiệp vụ phần mở duy nhất theo DB §5.3; nếu trùng thì từ chối 409 để người dùng đối soát, không tự gộp hoặc cộng dồn. UI cảnh báo lần sinh lại có thể thay phần nhu cầu nguồn theo kế hoạch; không sửa dòng đã mua. |
| ChangeScope | `expectedListVersion:Int`, `targetScopeId:Id`, `confirmDetachPlanSources:Boolean=false`. Server tính các dòng cần tách dưới khóa; lỗi 422 trả `fields.confirmDetachPlanSources`, không chuyển nửa list. Không tin danh sách ID nguồn do client tự liệt kê. |
| AssignItem | `expectedListVersion:Int`, `expectedItemVersion:Int`, `assigneeId:Id?` (null=gỡ). Chỉ dòng mở, nhóm ACTIVE; recipient phải account/membership ACTIVE. Giao lại cùng người với version hiện tại trả no-op, không tăng version/tạo thông báo lặp. |
| PurchaseCommand | `expectedListVersion:Int`, `itemId:Id`, `expectedItemVersion:Int`, `actualQuantity:Qty>0`, `conversionId:Id`, `expiryDate:Date`, `storageLocation:Name`, `confirmExcess:Boolean=false`, `confirmed:true`. Kho đích cố định bằng scope list; hạn≥ngày mua hiện tại ở lần ghi mới. Một lần mua một dòng nguồn, một lô; mua phần còn lại bằng request mới. |
| ManualLot | FoodInput với `foodId` bắt buộc ACTIVE + `expiryDate:Date`, `storageLocation:Name`, `confirmExpired:Boolean=false`, `reasonNote:Reason?`. Hạn quá khứ cần confirmExpired=true và lý do đối soát. Mỗi key mới tạo một lô riêng; không có PurchaseLine. |
| EditLot | `expectedVersion:Int`, `expiryDate:Date`, `storageLocation:Name`, `confirmExpired:Boolean=false`, `reasonNote:Reason?`. Hạn quá khứ cần xác nhận/lý do; không quantity/food/conversion. |
| UseNeed | `needs:[{foodId:Id,quantity:Qty>0,conversionId:Id}]`. Phạm vi 1..100, gộp cùng food/đơn vị chuẩn; dùng ngày hiện tại server, không ngày tùy ý để né hạn. Đầu vào từ công thức chỉ là đề xuất, chưa ghi. |
| Allocation | `lotId:Id`, `expectedLotVersion:Int`, `quantity:Qty>0` trong đơn vị gốc lô đã hiển thị cho người dùng. Không trùng lotId; không tin delta âm do client. |
| UseCommand | `allocations:Allocation[1..100]`, `confirmed:true`; `expectedInventoryVersion:Int?` bắt buộc nếu xác nhận từ UseProposal. Sửa snapshot ⇒ 409 để preview lại, không tự thay lô. USE thủ công theo ID vẫn kiểm từng lô/version/hạn. |
| DiscardCommand | `allocations:Allocation[1..100]`, `reason:EXPIRED_DISCARD\|OTHER_DISCARD`, `reasonNote:Reason`, `confirmed:true`. Một request một nguyên nhân; không cho gửi USE/PURCHASE_IN. |
| CorrectionCommand | `lotId:Id`, `expectedVersion:Int`, `targetBalance:Qty>=0`, `reasonNote:Reason`, `confirmed:true`; targetBalance trong đơn vị gốc. Delta phải khác 0. Không đổi chứng từ mua. |
| ListSummary | `listId:Id,name,periodType,startDate,endDate,status:DRAFT\|SHOPPING\|COMPLETED,version:Int`. Nhãn UI theo GT-04. |
| ItemView | `itemId:Id,foodId:Id?,enteredName,categoryId:Id,quantity:Qty,conversionId:Id,unitId:Id,purchaseState:UNPURCHASED\|PURCHASED,sourcePlanId:Id?,needDate:Date?,assignedTo:Id?,version:Int,lotId:Id?`. PURCHASED có lotId; status dẫn xuất, không cột mới. |
| ShoppingListView | ListSummary + `scopeId:Id,items:ItemView[],capturedAt:Instant`. Dòng ẩn không nằm trong danh sách thường; chứng từ lịch sử qua getChange. |
| ListWriteResult | `listId:Id,version:Int` (phiên bản sau ghi); frontend tiếp S02 tại scope kết quả. ChangeScope thêm `scopeId:Id,detachedItemIds:Id[]`; ghi item thêm `itemId:Id`. Đây là projection của kết quả service, không schema entity mới. |
| HiddenResult | `listId:Id,version:Int,isHidden:true`. Không xóa purchase, không gửi state CANCELLED. |
| ChangeReceipt | `changeId:Id,scopeId:Id,type:ChangeType,committedAt:Instant,lines:[{lotId:Id,itemId:Id?,quantityDelta:Qty,unitId:Id,lotVersionAfter:Int}]`. Không trả balance hiện tại dưới danh nghĩa receipt cũ. Mua itemId là dòng thực mua (mới nếu tách), khác itemId nguồn có thể còn mở. |
| UseProposal | `inventoryVersion:Int,capturedAt:Instant,businessDate:Date,allocations:Allocation[],shortages:[{foodId:Id,quantity:Qty,unitId:Id}]`. Allocation đủ version và đơn vị gốc qua LotView kèm `lots:LotView[]`; thiếu thì cho giảm nhu cầu/chọn lô, không tự mua. |
| StorageGuide | `text:String?,source:FOOD\|CATEGORY\|GENERAL\|NONE,referenceOnly:true`. Không có hướng dẫn ⇒ text=null/source=NONE; không báo lỗi hoặc tự gia hạn. |
| InboxEntry | `notificationId:Id,type,title,body,createdAt:Instant,readAt:Instant?,target:NotificationTarget`; target kiểm quyền hiện tại trước lộ nội dung. |
| NotificationTarget | `kind:LOT\|ITEM\|INVITATION,objectId:Id,scopeId:Id?,listId:Id?`; LOT/ITEM cần scopeId; ITEM thêm listId để gọi S02 rồi chọn objectId là item. LOT/INVITATION có listId=null; INVITATION có scopeId=null, chỉ điều hướng tới lời mời riêng của recipient, không cấp quyền kho. |
| ReadResult | `notificationId:Id,readAt:Instant`; đánh dấu lặp giữ readAt đầu, không tăng version lô. |

`LotView{lotId,foodId?,enteredName,categoryId,quantity,unitId,standardQuantity?,standardUnitId?,conversionId,expiryDate,storageLocation,version,state,lastChangeType,createdAt}`. I02/I05 thêm `capturedAt,businessDate` theo TKCT-BT-1.0. `quantity` trong đơn vị gốc; giá trị chuẩn nullable khi không thể quy đổi, không quên cảnh báo. `GrantView{scopeId,granted,grantVersion:V?,profileVersion:V,grantedAt:Instant?,revokedAt:Instant?}` trong H1, không chứa raw constraint.

<a id="api-recipe"></a>

### 5.3. Tra cứu, gợi ý và bộ sưu tập

**DTO:** `RecipeSummary{recipeId,recipeVersionId,title,baseServings,status,sourceKind,coverageRatio:Qty?,canCookNow:Boolean?,ingredients:IngredientCheck[]}`. `IngredientCheck{foodId:Id,standardUnitId:Id,foodName,unitLabel,requiredQuantity:Qty?,availableQuantity:Qty?,missingQuantity:Qty?,availability:ENOUGH|INSUFFICIENT|UNKNOWN}`; trường null khi không đủ dữ liệu, không 0 giả. `RecipeView` thêm `servings,steps:String[],cookDate,inventoryCheckStatus:COMPLETED|FAILED,inventoryVersion:V?,capturedAt:Instant?,warnings:String[]`. `RecipeSearchView=Page<RecipeSummary> + {inventoryCheckStatus,inventoryVersion?,warnings[]}`. `SuggestCommand{dinerIds:Id[1..100],servings:Qty>0,cookDate?:Date,prioritizeExpiry:Boolean=false,preferFoodIds?:Id[],excludeFoodIds?:Id[],additionalRules?:[{ruleId,strength:HARD|SOFT}]}`; các mảng optional mặc định `[]`, mỗi mảng ≤100 không trùng; cookDate mặc định ngày hiện tại, không trước hôm nay. `SuggestionView{requestId:Id?,sourceKind:AI|FALLBACK|null,usedFallback:Boolean,resultCode:OK|EMPTY_INVENTORY|NO_MATCH,inventoryVersion:V,capturedAt,cookDate,candidates:[{candidateId,sourceKind,title,baseServings,servings,steps,ingredients,reason:Name?,checkedAt}],warnings:String[]}`. Chỉ ứng viên ACCEPTED ở response (không trả profile grant stamp/rejected/raw payload). `SavedRecipe{recipeId,recipeVersionId,scopeId,title}`; `FlagView{recipeId,marked:Boolean,version:V?}` (profile V khi favorite, null nếu cờ scope chưa có). `CollectionItem{recipeId,recipeVersionId,title,status,marked,version:V?}`. Không tạo bản sao chỉ vì favorite.

| Mã · operationId | Method/path | Quyền · input → success; lỗi và ghi | UI |
|---|---|---|---|
| R1 `searchRecipes` | GET `R` | Scope đọc · q,foodIds? (CSV UUID ≤100),useInventory?=false,servings? (nếu không có dùng khẩu phần gốc từng món),cookDate?,page → 200 RecipeSearchView; 503 nguồn kho khi filter dựa kho, rỗng E1; chỉ đọc. | 13 |
| R2 `getRecipe` | GET `R/{recipeId}` | Scope đọc · servings?,cookDate? → 200 RecipeView; 404 ngoài quyền/không dùng mới nếu ngừng, chỉ đọc; từ plan lấy dish/projection qua D3 để thấy lịch sử chính xác, không ép GET bản active. | 13 |
| R3 `suggestRecipes` | POST `R/suggestions` | Scope `AI_SUGGEST` · SuggestCommand → 200 SuggestionView, kể cả fallback/rỗng; 422 `DINER_CONSTRAINTS_UNAVAILABLE`, 429, 503 nguồn; không key, chỉ metadata H4/SQ-11. | 14 |
| R4 `saveCandidate` | POST `R/saved-candidates` | Caller đã yêu cầu/còn quyền · `{candidateId,confirmed:true}` → 201 SavedRecipe; 200 cùng owner/candidate; 422 `RECIPE_UNAVAILABLE`/grant, 404 ngoài quyền; TX riêng, chỉ personal. | 14/15 |
| R5 `listRecipeCollection` | GET `R/collection` | Scope/recipe đọc · kind=FAVORITE hoặc POPULAR, recipeId?, page → 200 Page<CollectionItem>; favorite theo account, popular theo scope. Nếu có recipeId, kiểm quyền recipe và trả đúng trạng thái đích (kể cả false/chưa cờ); version là profile hoặc version cờ/null theo FlagView. Không có filter thì chỉ liệt kê món đã đánh dấu; rỗng hợp lệ, ngoài quyền 404. | 15 |
| R6 `setRecipeFavorite` | PUT `R/{recipeId}/favorite` | Phiên + quyền recipe · `{marked:Boolean,expectedVersion:V}` (profile) → 200 FlagView; 409 stale, no toggle; favorite không thêm scope vào khóa. | 13/15 |
| R7 `setRecipePopular` | PUT `R/{recipeId}/popular` | Scope ghi + quyền recipe · `{marked:Boolean,expectedVersion:V?}` → 200 FlagView; 409 stale, khóa `(scope,recipe)`, không thay favorite. | 13/15 |

UI-14 trước hoặc sau submit không nhận phán đoán của provider. Xem chi tiết **candidate** bằng dữ liệu đã hậu kiểm trong kết quả UI-14; không biến candidateId thành recipeId hay link GET R2. UI hạn chế lưu cache kết quả; mở lại context dùng yêu cầu mới; mọi lệnh save/plan recheck H4. Fixture (nhánh dự phòng do timeout, cần 500 g, có 200 g; cửa sổ và thời gian UTC hợp lệ):

```json
{
  "request":{"dinerIds":["20000000-0000-4000-8000-000000000002"],"servings":"2","cookDate":"2026-11-20","prioritizeExpiry":true},
  "response":{"requestId":"30000000-0000-4000-8000-000000000001","sourceKind":"FALLBACK","usedFallback":true,"resultCode":"OK","inventoryVersion":5,"capturedAt":"2026-11-20T03:04:00Z","cookDate":"2026-11-20","candidates":[{"candidateId":"30000000-0000-4000-8000-000000000002","sourceKind":"FALLBACK","title":"Cà chua nướng","baseServings":"2","servings":"2","steps":["Rửa, cắt và nướng cà chua."],"ingredients":[{"foodId":"30000000-0000-4000-8000-000000000003","standardUnitId":"30000000-0000-4000-8000-000000000004","foodName":"Cà chua","unitLabel":"g","requiredQuantity":"500","availableQuantity":"200","missingQuantity":"300","availability":"INSUFFICIENT"}],"reason":"Dùng 200 g cà chua sắp hết hạn","checkedAt":"2026-11-20T03:04:00Z"}],"warnings":["Chế độ dự phòng"]},
  "error":{"code":"DINER_CONSTRAINTS_UNAVAILABLE","message":"Chưa thể xác minh ràng buộc của đủ người ăn. Kiểm tra quyền và hồ sơ rồi gửi lại.","correlationId":"demo-ai"},
  "save":{"candidateId":"30000000-0000-4000-8000-000000000002","confirmed":true},
  "markPopular":{"marked":true,"expectedVersion":null}
}
```

R1 rỗng = page items `[]` + inventoryCheckStatus phù hợp; R2 demo có/thiếu như `ingredients` trên, `sourceKind=CURATED`, đủ quyền; R4 retry trả cùng `recipeId`/revision cá nhân; R5 popular nhóm B rỗng khi chỉ đặt nhóm A; R6/R7 stale dùng 409 `VERSION_CONFLICT` và reload R5/A05. Không dùng body ví dụ có title/ingredients trong A.5.1 TV3.

<a id="api-plan"></a>

### 5.4. Kế hoạch, sinh danh sách và báo cáo

**DTO:** `MealPlanWrite{planType:DAY|WEEK,startDate,endDate,slots:[{mealDate,mealType:BREAKFAST|LUNCH|DINNER|SNACK,dishes:[{dishId?:Id,recipeVersionId:Id?,candidateId:Id?,servings:Qty}]}]}`; ít nhất một slot có món, ngày trong kỳ, unique ngày/buổi. Khi tạo bỏ `dishId`/status, mặc định DRAFT. PUT thêm `expectedVersion,status:DRAFT|CONFIRMED`; `dishId` chỉ được tham chiếu món cũ của chính plan. `MealPlanSummary{planId,scopeId,planType,startDate,endDate,status,version}`; `MealPlanView` thêm `isHidden,slots` (dishes có ID, title/source, servings, `usableForNew:Boolean`; nếu lịch sử thì chỉ chiếu thông tin phục vụ xem). `RequirementsView{planId,planVersion,inventoryVersion,asOf,businessDate,lines:ShortageLine[],warnings:String[]}`. `ShortageLine{foodId,needDate,standardUnitId,requiredQuantity,allocatedQuantity,missingQuantity,proposedPurchaseQuantity}` (phần tính có thể nhiều hơn 6 số lẻ; đề nghị luôn theo H2). `TargetSelection` phân biệt `NEW{mode,newList:{name,periodType,startDate,endDate}}` và `MERGE{mode,targetListId}`; không có fields của mode còn lại. `ShortagePreview{planId,target,lines,changes:[{action:CREATE|UPDATE|HIDE|NO_CHANGE,listId:Id?,itemId:Id?,foodId,needDate,standardUnitId,before:Qty?,after:Qty?}],warnings:String[],snapshot:{planVersion,inventoryVersion,businessDate,targetListVersion:V?,sourceListVersions:[{listId,version}]},previewFingerprint}`; `null` list/item cho chưa tồn tại, `after:null` khi HIDE (không đổi lượng lịch sử), warnings không lộ đối tượng ngoài scope. `GenerationReceipt{generationId,resultCode:UPDATED|NO_SHORTAGE,listId:Id?,committedAt}` không nhận `changedItemIds`.

`ReportFilter`: fromDate/toDate bắt buộc, `categoryId?,unitId?,reportType=ALL|PURCHASED|USED|EXPIRED_DISCARD|OVERDUE,bucket=DAY|WEEK|MONTH` (mặc định ALL/MONTH; WEEK tuần bắt đầu thứ Hai, nội suy từ ngày địa phương, bucket `periodStart:Date` đề xuất). `ReportView{scopeId,fromDate,toDate,asOf,hasPeriodData:Boolean,purchases:Bucket[],used:Bucket[],expiredDiscard:Bucket[],overdueStillInStock:OverdueRow[],otherMovements:(Bucket+{type:MANUAL_IN|OTHER_DISCARD|CORRECTION})[],warnings:String[]}`; `Bucket{foodId:Id?,name,categoryId:Id,standardUnitId:Id?,unitId:Id,quantity:Qty,periodStart:Date}`; unitId là đơn vị thực của số đã báo (bằng standardUnitId nếu quy đổi được, fallback giữ unit gốc và standardUnitId=null). `OverdueRow{lotId,foodId:Id?,categoryId,expiryDate,standardUnitId:Id?,unitId,remainingQuantity}`. Chỉ trả các mảng được chọn, mảng khác rỗng và UI không diễn giải là số 0; `hasPeriodData` cho **phát sinh trong kỳ của tab chọn**, tab OVERDUE không có phát sinh trong kỳ theo định nghĩa; bảng quá hạn ở `asOf`. `quantity` mua/dùng/lãng phí là độ lớn, correction có dấu.

| Mã · operationId | Method/path | Quyền · schema → success; lỗi/ghi | UI |
|---|---|---|---|
| D1 `listMealPlans` / D3 `getMealPlan` | GET `P` / `P/{planId}` | Scope đọc · startDate/endDate/status/page / — → 200 Page<MealPlanSummary>/MealPlanView; 404 ẩn/ngoài quyền; chỉ đọc. | 11 |
| D2 `createMealPlan` / D4 `replaceMealPlan` | POST `P` / PUT `P/{planId}` | Scope ghi · MealPlanWrite / kèm `expectedVersion,status` → 201/200 MealPlanView; 422 nguồn/servings/kỳ, 409 version; chỉ plan+bữa+món, không kho. | 11 |
| D5 `hideMealPlan` / D6 `getPlanRequirements` | DELETE `P/{planId}` / GET `P/{planId}/requirements` | Scope ghi / đọc · `?expectedVersion=...` / — → 204/200 RequirementsView; 409 stale / 422 `UNCONVERTIBLE_INGREDIENT` hoặc H4; chỉ D5 ẩn, giữ lịch sử, không giữ chỗ. | 11/12 |
| E1 `previewMissingGeneration` | POST `P/{planId}/missing-preview` | Có quyền ghi scope, plan và đích · TargetSelection → 200 ShortagePreview; 422 không quy đổi/invalid target, 404 ngoài; read-only. | 12 |
| E2 `confirmMissingGeneration` | POST `P/{planId}/missing-generations` | Quyền hiện tại H3 · `{target,snapshot,previewFingerprint,confirmed:true}` + key → 201 UPDATED mới, 200 NO_SHORTAGE mới hoặc replay; 409 `PREVIEW_CHANGED`/key, 422 nguồn; TX-03 delta **cả** tập rỗng. | 12 |
| F1 `getFoodReport` | GET `S/reports/food` | Scope đọc · ReportFilter → 200 ReportView; 422 khoảng sai, 503 `REPORT_SOURCE_UNAVAILABLE` khi repo `QUERY_FAILED`; không ghi. | 16 |

Fixture E2 đã xem bản mới khi 200 g thiếu biến thành 0; fingerprint minh họa đúng **dạng** `sha256:<64 hex>`, không được coi là hash đã tính cho fixture. Bản preview tương ứng có `changes` HIDE cho dòng mở 200 g, `target` giống input, `lines` có proposed=0. Nếu user gửi fingerprint của bản trước nhập thêm, 409 `PREVIEW_CHANGED`; UI gọi E1 rồi so và yêu cầu xác nhận lại, không tự sinh xác nhận mới.

```json
{
  "confirm":{"target":{"mode":"MERGE","targetListId":"40000000-0000-4000-8000-000000000002"},"snapshot":{"planVersion":2,"inventoryVersion":19,"businessDate":"2026-11-20","targetListVersion":3,"sourceListVersions":[{"listId":"40000000-0000-4000-8000-000000000002","version":3}]},"previewFingerprint":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","confirmed":true},
  "receipt":{"generationId":"40000000-0000-4000-8000-000000000003","resultCode":"NO_SHORTAGE","listId":null,"committedAt":"2026-11-20T03:05:00Z"},
  "error":{"code":"PREVIEW_CHANGED","message":"Kế hoạch, kho hoặc danh sách đã thay đổi. Xem lại phần thiếu.","correlationId":"demo-gen"}
}
```

Ví dụ D2 ngày 20/11 slot DINNER dùng `recipeVersionId="74af29d0-a384-4a41-a713-262fe3cb08d0", candidateId=null, servings="2"` như TV4 §4.4 **bỏ status**; 201 DRAFT version=1; PUT bộ đó + `status:"CONFIRMED",expectedVersion:1` → 200 version=2; stale 409. D5 dùng query version, không If-Match. F1 query `?fromDate=2026-11-01&toDate=2026-11-30&bucket=MONTH`; ví dụ mua 500 g, USE 200 g, bỏ do hết hạn 100 g, correction +50 g, số dư 250 g; mốc `asOf` sau hạn:

```json
{
  "scopeId":"40000000-0000-4000-8000-000000000001","fromDate":"2026-11-01","toDate":"2026-11-30","asOf":"2026-11-22T03:00:00Z","hasPeriodData":true,
  "purchases":[{"foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"500","periodStart":"2026-11-01"}],
  "used":[{"foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"200","periodStart":"2026-11-01"}],
  "expiredDiscard":[{"foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"100","periodStart":"2026-11-01"}],
  "overdueStillInStock":[{"lotId":"40000000-0000-4000-8000-000000000005","foodId":"30000000-0000-4000-8000-000000000003","categoryId":"40000000-0000-4000-8000-000000000004","expiryDate":"2026-11-21","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","remainingQuantity":"250"}],
  "otherMovements":[{"type":"CORRECTION","foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"50","periodStart":"2026-11-01"}],"warnings":[]
}
```

<a id="api-admin"></a>

### 5.5. Dữ liệu nền, kiểm duyệt và giám sát

**Kiểu phụ của quản trị:** `ModerationCaseView{caseId,targetType,rawValue,submittedAt:Instant,status,version}`; rawValue chỉ là đoạn bị gắn cờ, encode khi render. `ModerationCaseDetail` thêm `snippet,targetVersion,suggestions[],submittedBy:Id` theo hợp đồng TV5 được giữ. `CatalogChangeCommand` phân biệt theo path `type`: `category {code,name,storageGuide?}`; `food {code,name,categoryId,storageGuide?,safetyReviewed}`; `unit {code,name,dimensionCode}`; `conversion {fromUnitId,toUnitId,factor:Qty}` lúc tạo hoặc preview mới, update `{factor,expectedVersion}`; `dietary-rule {code,name,ruleKind,allergenFoodId?,allergenCategoryId?,evaluatorKey?}` với đích/evaluator tương ứng loại rule. Không nhận phiên bản server, `ref.id` hay tên đơn vị đích thay cho UUID. `RunStats` là dữ liệu nguồn nhắc do H4 và [hợp đồng nội bộ](Hop_Dong_Noi_Bo.md) mô tả: kỳ lọc, trạng thái nguồn, danh sách `RunSummary` và mốc cuối nếu biết; không kèm nội dung kho.

Tất cả hàng ADMIN ACTIVE kể cả GET detail. **Không** `Idempotency-Key` ở nhóm này; no automatic POST retry. Giữ DTO danh mục/case theo TV5 API §3.1–3.9 với thay thế: `expectedVersion`, `version` (không `versionNo`), `pageSize`, path và mã ở đây; bỏ `ref.id` trong body create/update vì path xác định object (preview có `targetId?`); `preview` lỗi tiêu chí trả **422 chuẩn** thay vì `200.errors` (hợp lệ trả 200 tác động). `CatalogRecordDetail` là `ref:{type,id},code,name,status,version,referenceCount` + trường type: category/food storageGuide?, food categoryId/safetyReviewed; unit dimensionCode; conversion `fromUnitId,toUnitId,factor,revisionNo` (status chiếu enabled); dietary-rule `ruleKind,allergenFoodId?,allergenCategoryId?,evaluatorKey?` là allowlist mã điều kiện, không chương trình tự nhập. `CatalogChangeCommand`: trường type trong TV5 §3.2 + đặt theo loại trên; conversion khi update chỉ thay factor bằng revision mới, không đổi from/to; `code/name` của conversion hiển thị dẫn xuất từ unit, **không** cột trùng, không bắt body. Thông tin hướng dẫn/tham khảo không ghi hạn lô; mã định danh tạo mới không đổi nghĩa bản đang dùng. Mọi thao tác thay dữ liệu chuẩn tăng version liên quan và audit.

`RecipeDraft{title,baseServings,ingredients:[{foodId,quantity,conversionId}],steps:[{stepNo,instruction}],ruleTags:[{ruleId,assessment:CONTAINS|COMPATIBLE|INCOMPATIBLE}]}` (mỗi tập tối đa 100, ingredient/steps ≥1; stepNo unique, instruction 1–2000; thiếu thẻ không là an toàn). `RecipeLibrarySummary{recipeId,title,currentRevisionId,revisionNo,status,version}`; `RecipeVersionView` thêm `createdAt,baseServings,ingredients,steps,ruleTags` theo draft; `RecipeLibraryDetail=RecipeVersionView + {referenceCount,revisions:[{recipeVersionId,revisionNo,createdAt}]}` (chỉ CURATED). GET list q/status/page, detail optional `revisionId` thuộc recipe. `ModerationCaseDetail` như TV5 §3.6 (`submittedBy` là mã, không hồ sơ), version và `targetVersion`; `ModerationDecision{expectedVersion,decision:APPROVED|STANDARDIZED|REJECTED,standard:{type:FOOD|UNIT|DIETARY_RULE,id}?,reason?:String≤500}`; STANDARDIZED bắt standard đúng loại/active; REJECTED bắt lý do; các trường không áp dụng null/omitted. So targetVersion từ case và row hiện tại, không cho client tự đổi để bỏ qua guard. Nếu target đã thay, tải lại case/so snippet; quyết định khóa theo target version gắn cờ, case không tự đóng và có thể được gắn lại khi nguồn thay đổi bằng nghiệp vụ nguồn, không nút ép thắng version.

`MonitoringFilter{from,to,severity?,subsystem?,page,pageSize}` (timestamp, `from<to`, tối đa 31 ngày, lọc alert), `MonitoringSnapshot{generatedAt,metrics:Metric[],ai:AiStats,reminder:RunStats,alerts:Page<AlertSummary>?}`. `Metric{code,value:Qty?,unit,status:AVAILABLE|EMPTY|MISSING,lastCollectedAt:Instant?,source}`; sample p95 nearest-rank và tỷ lệ lỗi `ERROR/total` (unit ratio, UI ×100); không mẫu null. `AiStats{status,requests:Int?,fallbackRequests:Int?,rate:Qty?,lastCollectedAt:Instant?}`; missing theo H4. `AlertSummary{alertId,subsystem,severity,summary,status:OPEN|ACKNOWLEDGED|RESOLVED,version,occurredAt}`; `AlertDetail{alert:AlertSummary,actions:[{actionId,note,verificationEvidence?,createdAt}],affected:{runId:Id?,lotCount:Int?,retryStatus:String?}}`; `AlertActionCommand{expectedVersion,note:String 1..2000,newStatus:ACKNOWLEDGED|RESOLVED|null,verificationEvidence?:String≤2000}`; null chỉ note, evidence bắt buộc khi resolve. Đọc chỉ projection đã lọc.

| Mã · operationId | Method/path | Input → success · lỗi/side effect | UI |
|---|---|---|---|
| C01 `listCatalog` / C02 `getCatalogRecord` | GET `AD/catalog/{type}` / `AD/catalog/{type}/{id}` | q/status/categoryId/dimensionCode/page / — → 200 Page<CatalogRecordDetail>/detail; type ∈ category/food/unit/conversion/dietary-rule; 404 type/id. | 17 |
| C03 `previewCatalogChange` | POST `AD/catalog/{type}/preview` | CatalogChangeCommand + `targetId?,expectedVersion?` → 200 `{referenceCount,newRevision,canDelete,warnings[]}`; 422 sai đại lượng/hệ số, 409 version; không ghi. | 17 |
| C04 `createCatalogRecord` / C05 `updateCatalogRecord` | POST `AD/catalog/{type}` / PUT `AD/catalog/{type}/{id}` | CatalogChangeCommand / + expectedVersion → 201/200 CatalogRecordDetail; 409 `DUPLICATE_CODE`/version; 422 reference/unit; TX-05, conversion revision mới và tắt cũ. | 17 |
| C06 `deactivateCatalogRecord` / C07 `deleteCatalogRecord` | POST `AD/catalog/{type}/{id}/deactivate` / DELETE `AD/catalog/{type}/{id}` | `{expectedVersion,reason}` / `?expectedVersion=...` (xác nhận tại UI) → 200 detail/204; 409 stale/REFERENCED xóa, giữ lịch sử; ghi audit. | 17 |
| C08 `listLibraryRecipes` / C09 `getLibraryRecipe` | GET `AD/recipes` / GET `AD/recipes/{recipeId}` | Filter + page / revisionId? → 200 Page<RecipeLibrarySummary> / RecipeLibraryDetail; 404 không CURATED/không thấy revision, chỉ đọc. | 17 |
| C10 `previewLibraryRecipe` | POST `AD/recipes/preview` | RecipeDraft + `targetId?,expectedVersion?` → 200 `{valid:true,normalizedIngredients:[{foodId,quantity,conversionId,standardUnitId}],warnings:[]}`; sai nguyên liệu/đơn vị 422; không ghi. | 17 |
| C11 `publishLibraryRecipe` / C12 `publishLibraryRevision` | POST `AD/recipes` / POST `AD/recipes/{recipeId}/revisions` | RecipeDraft / + expectedVersion → 201 RecipeVersionView; 409 version/UQ, 422 draft/active thay đổi; validation trong TX như SQ-14c. | 17 |
| C13 `deactivateLibraryRecipe` / C14 `deleteLibraryRecipe` | POST `AD/recipes/{recipeId}/deactivate` / DELETE `AD/recipes/{recipeId}` | `{expectedVersion,reason}` / query expectedVersion (xác nhận UI) → 200 RecipeLibrarySummary/204; 409 REFERENCED/version; H4/BR-09, audit. | 17 |
| M01 `listModerationCases` / M02 `getModerationCase` | GET `AD/moderation-cases` / GET `AD/moderation-cases/{caseId}` | status=PENDING mặc định, targetType?,from/to?,page / — → 200 Page<ModerationCaseView> (createdAt ASC,id)/ModerationCaseDetail; không trả hồ sơ raw. | 18 |
| M03 `decideModerationCase` | POST `AD/moderation-cases/{caseId}/decision` | ModerationDecision → 200 ModerationCaseDetail; 409 `CASE_ALREADY_PROCESSED`/`TARGET_CHANGED`/version, 422 `STANDARD_REQUIRED`/`REASON_REQUIRED`/`DIMENSION_MISMATCH`; SQ-14d. | 18 |
| O01 `getMonitoringDashboard` / O02 `getMonitoringAlert` | GET `AD/monitoring/dashboard` / GET `AD/monitoring/alerts/{alertId}` | MonitoringFilter / — → 200 MonitoringSnapshot/AlertDetail; 422 kỳ sai, 403 không admin, 404 alert không thấy; nguồn riêng MISSING. | 20 |
| O03 `recordAlertAction` | POST `AD/monitoring/alerts/{alertId}/actions` | AlertActionCommand → 200 AlertDetail; 409 VERSION_CONFLICT, 422 `EVIDENCE_REQUIRED`/invalid transition; SQ-16b, version+1 cho ghi chú. | 20 |

Ví dụ danh mục: preview conversion `{fromUnitId,toUnitId,factor:"1000"}` với ID active → `referenceCount:128,newRevision:true,canDelete:false`, lưu update với version hiện hành → 200 revision mới, lỗi 422 `DIMENSION_MISMATCH` nếu kg→gói. M03 ví dụ `expectedVersion:1,decision:STANDARDIZED,standard:{type:FOOD,id:<UUID>}`; nếu handler false trả 409 `TARGET_CHANGED`, không update case. C08 ví dụ `?q=cà&page=1&pageSize=20` → Page chứa `libraryEntry`; C09 `GET` đúng ID → `libraryDetail`; revision khác recipe hoặc id riêng 404 cùng mẫu `NOT_FOUND`. O03 `note` chỉ ghi chú: `newStatus:null`, response status OPEN version 3 nếu trước là OPEN v2; nếu đổi `newStatus` thành RESOLVED vẫn không có evidence → 422, v2 không đổi trong tình huống độc lập.

```json
{
  "libraryEntry":{"recipeId":"50000000-0000-4000-8000-000000000001","title":"Cà chua nướng","currentRevisionId":"50000000-0000-4000-8000-000000000002","revisionNo":1,"status":"ACTIVE","version":1},
  "libraryDetail":{"recipeId":"50000000-0000-4000-8000-000000000001","title":"Cà chua nướng","currentRevisionId":"50000000-0000-4000-8000-000000000002","revisionNo":1,"status":"ACTIVE","version":1,"createdAt":"2026-11-18T01:00:00Z","baseServings":"2","ingredients":[{"foodId":"30000000-0000-4000-8000-000000000003","quantity":"500","conversionId":"50000000-0000-4000-8000-000000000003"}],"steps":[{"stepNo":1,"instruction":"Rửa, cắt và nướng cà chua."}],"ruleTags":[],"referenceCount":1,"revisions":[{"recipeVersionId":"50000000-0000-4000-8000-000000000002","revisionNo":1,"createdAt":"2026-11-18T01:00:00Z"}]},
  "recordNote":{"expectedVersion":2,"note":"Đã đối chiếu lượt chạy, tiếp tục theo dõi.","newStatus":null},
  "missingAiStats":{"status":"MISSING","requests":null,"fallbackRequests":null,"rate":null,"lastCollectedAt":"2026-11-19T12:00:00Z"},
  "error":{"code":"EVIDENCE_REQUIRED","message":"Nhập bằng chứng kiểm tra trước khi đánh dấu đã giải quyết.","fieldErrors":[{"field":"verificationEvidence","code":"REQUIRED","message":"Bắt buộc khi giải quyết cảnh báo."}],"correlationId":"demo-admin"}
}
```

Các mã gộp trong bảng là operation độc lập theo thứ tự, không có method/path chung hai ID. INT-01/transaction/ports không lẫn chỉ mục HTTP. Không có `openapi.yaml` dùng làm nguồn hợp đồng của bản này.


## Chỉ mục theo operation, đường dẫn đầy đủ

Mỗi mã dẫn tới [thẻ API](API/README.md) chứa ví dụ độc lập. Ký hiệu CSRF/cookie/định dạng dùng chung ở đầu trang.

| Mã | operationId | Method và path | Màn hình |
|---|---|---|---|
| [A01](API/identity.md#a01) | `register` | `POST /api/v1/auth/register` | 01 |
| [A02](API/identity.md#a02) | `login` | `POST /api/v1/auth/login` | 02 |
| [A03](API/identity.md#a03) | `logout` | `POST /api/v1/auth/logout` | 02 |
| [A04](API/identity.md#a04) | `getSession` | `GET /api/v1/auth/session` | Shell |
| [A05](API/identity.md#a05) | `getProfile` | `GET /api/v1/me/profile` | 03 |
| [A06](API/identity.md#a06) | `updateProfile` | `PUT /api/v1/me/profile` | 03 |
| [A07](API/identity.md#a07) | `listScopes` | `GET /api/v1/me/scopes` | 03/Shell |
| [A08](API/identity.md#a08) | `switchScope` | `PUT /api/v1/me/current-scope` | 03/Shell |
| [K01](API/identity.md#k01) | `lookupActiveOptions` | `GET /api/v1/catalog/options` | 03/05–09/13–14 |
| [A26](API/identity.md#a26) | `listProfileGrants` | `GET /api/v1/me/profile/grants` | 03 |
| [A27](API/identity.md#a27) | `setProfileGrant` | `PUT /api/v1/me/profile/grants/{groupId}` | 03 |
| [A09](API/identity.md#a09) | `createGroup` | `POST /api/v1/groups` | 04 |
| [A10](API/identity.md#a10) | `getGroup` | `GET /api/v1/scopes/{scopeId}/group` | 04/14 |
| [A11](API/identity.md#a11) | `listMembers` | `GET /api/v1/scopes/{scopeId}/group/members` | 04/14 |
| [A12](API/identity.md#a12) | `invite` | `POST /api/v1/scopes/{scopeId}/group/invitations` | 04 |
| [A13](API/identity.md#a13) | `listInvitations` | `GET /api/v1/me/invitations` | 04/10 |
| [A28](API/identity.md#a28) | `listGroupInvitations` | `GET /api/v1/scopes/{scopeId}/group/invitations` | 04/10 |
| [A14](API/identity.md#a14) | `respondInvitation` | `POST /api/v1/invitations/{invitationId}/response` | 04/10 |
| [A15](API/identity.md#a15) | `cancelInvitation` | `DELETE /api/v1/scopes/{scopeId}/group/invitations/{invitationId}` | 04 |
| [A16](API/identity.md#a16) | `removeMember` | `DELETE /api/v1/scopes/{scopeId}/group/members/{accountId}` | 04 |
| [A17](API/identity.md#a17) | `leaveGroup` | `POST /api/v1/scopes/{scopeId}/group/leave` | 04 |
| [A18](API/identity.md#a18) | `transferLeader` | `POST /api/v1/scopes/{scopeId}/group/transfer-leader` | 04 |
| [A19](API/identity.md#a19) | `listAccounts` | `GET /api/v1/admin/accounts` | 19 |
| [A20](API/identity.md#a20) | `getAccount` | `GET /api/v1/admin/accounts/{accountId}` | 19 |
| [A21](API/identity.md#a21) | `createAccount` | `POST /api/v1/admin/accounts` | 19 |
| [A22](API/identity.md#a22) | `updateAccount` | `PATCH /api/v1/admin/accounts/{accountId}` | 19 |
| [A23](API/identity.md#a23) | `lockAccount` | `POST /api/v1/admin/accounts/{accountId}/lock` | 19 |
| [A24](API/identity.md#a24) | `unlockAccount` | `POST /api/v1/admin/accounts/{accountId}/unlock` | 19 |
| [A29](API/identity.md#a29) | `previewDeactivation` | `GET /api/v1/admin/accounts/{accountId}/deactivation-preview` | 19 |
| [A25](API/identity.md#a25) | `deactivateAccount` | `POST /api/v1/admin/accounts/{accountId}/deactivate` | 19 |
| [S01](API/stock.md#s01) | `listLists` | `GET /api/v1/scopes/{scopeId}/shopping-lists` | 05/06 |
| [S02](API/stock.md#s02) | `getList` | `GET /api/v1/scopes/{scopeId}/shopping-lists/{listId}` | 05/06 |
| [S03](API/stock.md#s03) | `createList` | `POST /api/v1/scopes/{scopeId}/shopping-lists` | 05/06 |
| [S04](API/stock.md#s04) | `updateList` | `PATCH /api/v1/scopes/{scopeId}/shopping-lists/{listId}` | 05/06 |
| [S05](API/stock.md#s05) | `hideList` | `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/hide` | 05/06 |
| [S06](API/stock.md#s06) | `addItem` | `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items` | 06 |
| [S07](API/stock.md#s07) | `updateItem` | `PATCH /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}` | 06 |
| [S08](API/stock.md#s08) | `hideItem` | `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}/hide` | 06 |
| [S00](API/stock.md#s00) | `previewListScopeChange` | `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/scope-preview` | 06 |
| [S09](API/stock.md#s09) | `changeListScope` | `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/scope` | 06 |
| [S10](API/stock.md#s10) | `assignItem` | `PUT /api/v1/scopes/{scopeId}/shopping-lists/{listId}/items/{itemId}/assignee` | 06 |
| [S11](API/stock.md#s11) | `confirmPurchase` | `POST /api/v1/scopes/{scopeId}/shopping-lists/{listId}/purchases` | 07 |
| [I01](API/stock.md#i01) | `listLots` | `GET /api/v1/scopes/{scopeId}/lots` | 08/10 |
| [I02](API/stock.md#i02) | `getLot` | `GET /api/v1/scopes/{scopeId}/lots/{lotId}` | 08/10 |
| [I03](API/stock.md#i03) | `getStorageGuide` | `GET /api/v1/scopes/{scopeId}/lots/{lotId}/storage-guide` | 08/10 |
| [I04](API/stock.md#i04) | `addLot` | `POST /api/v1/scopes/{scopeId}/lots` | 08 |
| [I05](API/stock.md#i05) | `editLot` | `PATCH /api/v1/scopes/{scopeId}/lots/{lotId}` | 08 |
| [I06](API/stock.md#i06) | `previewUse` | `POST /api/v1/scopes/{scopeId}/use-preview` | 09 |
| [I07](API/stock.md#i07) | `confirmUse` | `POST /api/v1/scopes/{scopeId}/uses` | 09 |
| [I08](API/stock.md#i08) | `discard` | `POST /api/v1/scopes/{scopeId}/discards` | 09 |
| [I09](API/stock.md#i09) | `correct` | `POST /api/v1/scopes/{scopeId}/corrections` | 09 |
| [I10](API/stock.md#i10) | `getChange` | `GET /api/v1/scopes/{scopeId}/stock-changes/{changeId}` | 08/09 |
| [I11](API/stock.md#i11) | `listLotChanges` | `GET /api/v1/scopes/{scopeId}/lots/{lotId}/changes` | 08/09 |
| [N01](API/stock.md#n01) | `listInbox` | `GET /api/v1/notifications` | 10 |
| [N02](API/stock.md#n02) | `markNotificationRead` | `PUT /api/v1/notifications/{notificationId}/read` | 10 |
| [N03](API/stock.md#n03) | `openNotification` | `GET /api/v1/notifications/{notificationId}/target` | 10 |
| [R1](API/recipe.md#r1) | `searchRecipes` | `GET /api/v1/scopes/{scopeId}/recipes` | 13 |
| [R2](API/recipe.md#r2) | `getRecipe` | `GET /api/v1/scopes/{scopeId}/recipes/{recipeId}` | 13 |
| [R3](API/recipe.md#r3) | `suggestRecipes` | `POST /api/v1/scopes/{scopeId}/recipes/suggestions` | 14 |
| [R4](API/recipe.md#r4) | `saveCandidate` | `POST /api/v1/scopes/{scopeId}/recipes/saved-candidates` | 14/15 |
| [R5](API/recipe.md#r5) | `listRecipeCollection` | `GET /api/v1/scopes/{scopeId}/recipes/collection` | 15 |
| [R6](API/recipe.md#r6) | `setRecipeFavorite` | `PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/favorite` | 13/15 |
| [R7](API/recipe.md#r7) | `setRecipePopular` | `PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/popular` | 13/15 |
| [D1](API/plan.md#d1) | `listMealPlans` | `GET /api/v1/scopes/{scopeId}/meal-plans` | 11 |
| [D3](API/plan.md#d3) | `getMealPlan` | `GET /api/v1/scopes/{scopeId}/meal-plans/{planId}` | 11 |
| [D2](API/plan.md#d2) | `createMealPlan` | `POST /api/v1/scopes/{scopeId}/meal-plans` | 11 |
| [D4](API/plan.md#d4) | `replaceMealPlan` | `PUT /api/v1/scopes/{scopeId}/meal-plans/{planId}` | 11 |
| [D5](API/plan.md#d5) | `hideMealPlan` | `DELETE /api/v1/scopes/{scopeId}/meal-plans/{planId}` | 11/12 |
| [D6](API/plan.md#d6) | `getPlanRequirements` | `GET /api/v1/scopes/{scopeId}/meal-plans/{planId}/requirements` | 11/12 |
| [E1](API/plan.md#e1) | `previewMissingGeneration` | `POST /api/v1/scopes/{scopeId}/meal-plans/{planId}/missing-preview` | 12 |
| [E2](API/plan.md#e2) | `confirmMissingGeneration` | `POST /api/v1/scopes/{scopeId}/meal-plans/{planId}/missing-generations` | 12 |
| [F1](API/plan.md#f1) | `getFoodReport` | `GET /api/v1/scopes/{scopeId}/reports/food` | 16 |
| [C01](API/admin.md#c01) | `listCatalog` | `GET /api/v1/admin/catalog/{type}` | 17 |
| [C02](API/admin.md#c02) | `getCatalogRecord` | `GET /api/v1/admin/catalog/{type}/{id}` | 17 |
| [C03](API/admin.md#c03) | `previewCatalogChange` | `POST /api/v1/admin/catalog/{type}/preview` | 17 |
| [C04](API/admin.md#c04) | `createCatalogRecord` | `POST /api/v1/admin/catalog/{type}` | 17 |
| [C05](API/admin.md#c05) | `updateCatalogRecord` | `PUT /api/v1/admin/catalog/{type}/{id}` | 17 |
| [C06](API/admin.md#c06) | `deactivateCatalogRecord` | `POST /api/v1/admin/catalog/{type}/{id}/deactivate` | 17 |
| [C07](API/admin.md#c07) | `deleteCatalogRecord` | `DELETE /api/v1/admin/catalog/{type}/{id}` | 17 |
| [C08](API/admin.md#c08) | `listLibraryRecipes` | `GET /api/v1/admin/recipes` | 17 |
| [C09](API/admin.md#c09) | `getLibraryRecipe` | `GET /api/v1/admin/recipes/{recipeId}` | 17 |
| [C10](API/admin.md#c10) | `previewLibraryRecipe` | `POST /api/v1/admin/recipes/preview` | 17 |
| [C11](API/admin.md#c11) | `publishLibraryRecipe` | `POST /api/v1/admin/recipes` | 17 |
| [C12](API/admin.md#c12) | `publishLibraryRevision` | `POST /api/v1/admin/recipes/{recipeId}/revisions` | 17 |
| [C13](API/admin.md#c13) | `deactivateLibraryRecipe` | `POST /api/v1/admin/recipes/{recipeId}/deactivate` | 17 |
| [C14](API/admin.md#c14) | `deleteLibraryRecipe` | `DELETE /api/v1/admin/recipes/{recipeId}` | 17 |
| [M01](API/admin.md#m01) | `listModerationCases` | `GET /api/v1/admin/moderation-cases` | 18 |
| [M02](API/admin.md#m02) | `getModerationCase` | `GET /api/v1/admin/moderation-cases/{caseId}` | 18 |
| [M03](API/admin.md#m03) | `decideModerationCase` | `POST /api/v1/admin/moderation-cases/{caseId}/decision` | 18 |
| [O01](API/admin.md#o01) | `getMonitoringDashboard` | `GET /api/v1/admin/monitoring/dashboard` | 20 |
| [O02](API/admin.md#o02) | `getMonitoringAlert` | `GET /api/v1/admin/monitoring/alerts/{alertId}` | 20 |
| [O03](API/admin.md#o03) | `recordAlertAction` | `POST /api/v1/admin/monitoring/alerts/{alertId}/actions` | 20 |
