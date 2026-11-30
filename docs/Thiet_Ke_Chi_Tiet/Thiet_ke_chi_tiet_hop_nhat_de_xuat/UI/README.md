# Đặc tả màn hình UI-01–20

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

**Nguồn:** quy chuẩn TKCT-BT-1.0 §6 và mẫu đặc tả TV5. Bản vẽ HTML/CSS cục bộ là hiện vật giao diện, không cài đặt chức năng. Riêng ba màn đi chợ có ảnh desktop và hẹp; [bộ ảnh đại diện](index.html#mockup) có 6 màn chính.

**Áp dụng các trạng thái chung:** khi tải hiện placeholder; rỗng dùng lời dẫn phù hợp; lỗi trường sát input và lỗi đọc có Thử tải lại; đang gửi khóa lệnh; commit xong mới báo thành công. 401 dọn dữ liệu về UI-02; 403/404 áp UF-05; 409 giữ phần form hợp lệ, đối soát version, không tự gửi lại. Nhãn văn bản không phụ thuộc màu; hộp thoại giữ/trả focus; desktop bảng, ≤600 px xếp dòng dọc. Hình hiển thị một tình huống đại diện, ma trận ở đây mới là đặc tả các trạng thái khác.

| Mã | Tên | Bản vẽ | Vai trò/UC |
|---|---|---|---|
| [UI-01](#ui-01) | Đăng ký | [Hình tĩnh](ban_xem/UI-01.html) | Khách · UC-01 chính/A1/E1–E3 |
| [UI-02](#ui-02) | Đăng nhập | [Hình tĩnh](ban_xem/UI-02.html) | Khách; USER/ADMIN khi đăng xuất · UC-02 A1/A2/E1–E3 |
| [UI-03](#ui-03) | Hồ sơ và phạm vi | [Hình tĩnh](ban_xem/UI-03.html) | Chính chủ USER · UC-03 A1–A3 và A4 [BT-R01] |
| [UI-04](#ui-04) | Nhóm gia đình | [Hình tĩnh](ban_xem/UI-04.html) | USER; thao tác quản lý cần trưởng nhóm · UC-04 chính/A1–A6 |
| [UI-05](#ui-05) | Danh sách mua sắm | [Hình tĩnh](ban_xem/UI-05.html) | USER · quyền scope · UC-05 chính/A1/A2/A8 |
| [UI-06](#ui-06) | Chợ cuối tuần | [Hình tĩnh](ban_xem/UI-06.html) | USER · quyền theo danh sách · UC-05 A1–A9/E |
| [UI-07](#ui-07) | Xác nhận mua cà chua | [Hình tĩnh](ban_xem/UI-07.html) | USER có quyền ghi · hộp phụ thuộc UI-06 · UC-06 chính/A1–A4 |
| [UI-08](#ui-08) | Kho thực phẩm | [Hình tĩnh](ban_xem/UI-08.html) | USER · quyền scope/lô · UC-07 chính/A1/A2/A7/A8 |
| [UI-09](#ui-09) | Ghi biến động kho | [Hình tĩnh](ban_xem/UI-09.html) | USER có quyền ghi · UC-07 A3–A6/E2–E3 |
| [UI-10](#ui-10) | Thông báo | [Hình tĩnh](ban_xem/UI-10.html) | USER là người nhận còn quyền đích · UC-04/05/07, INT-01 |
| [UI-11](#ui-11) | Kế hoạch bữa ăn | [Hình tĩnh](ban_xem/UI-11.html) | USER · quyền scope · UC-08 A1–A5/E1–E3 |
| [UI-12](#ui-12) | Nguyên liệu còn thiếu | [Hình tĩnh](ban_xem/UI-12.html) | USER có quyền plan và danh sách đích · UC-09 A1–A4/E1–E3 |
| [UI-13](#ui-13) | Công thức | [Hình tĩnh](ban_xem/UI-13.html) | USER có quyền recipe/scope · UC-10 A1–A5 |
| [UI-14](#ui-14) | Gợi ý món ăn | [Hình tĩnh](ban_xem/UI-14.html) | USER có quyền gợi ý · UC-11 A1–A3/E1–E4 |
| [UI-15](#ui-15) | Bộ sưu tập | [Hình tĩnh](ban_xem/UI-15.html) | USER · UC-12 A1–A4/E1–E3 |
| [UI-16](#ui-16) | Báo cáo thực phẩm | [Hình tĩnh](ban_xem/UI-16.html) | USER quyền đọc scope · UC-13 A1–A4/E1–E3 |
| [UI-17](#ui-17) | Dữ liệu nền | [Hình tĩnh](ban_xem/UI-17.html) | ADMIN ACTIVE · UC-14 chính/A1–A4/E1–E3 |
| [UI-18](#ui-18) | Kiểm duyệt nội dung | [Hình tĩnh](ban_xem/UI-18.html) | ADMIN ACTIVE · UC-14 A5/A6/E2/E3 |
| [UI-19](#ui-19) | Quản trị tài khoản | [Hình tĩnh](ban_xem/UI-19.html) | ADMIN ACTIVE · UC-15 A1–A4/E1–E3 |
| [UI-20](#ui-20) | Giám sát hệ thống | [Hình tĩnh](ban_xem/UI-20.html) | ADMIN ACTIVE · UC-16 A1–A4/E1–E3 |

<a id="ui-01"></a>

## UI-01 · Đăng ký

**Vai trò, quyền và truy vết:** Khách · UC-01 chính/A1/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Tạo tài khoản để có phạm vi cá nhân.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-01](ban_xem/UI-01.html). Email và tên đăng nhập chưa được dùng.  
**Validation:** Email và tên đăng nhập hợp lệ; mật khẩu và xác nhận khớp nhau (mật khẩu 8–72 byte UTF-8).

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Gửi biểu mẫu | [A01 `register`](../API/identity.md#a01) | Register → 201; sang UI-02 không có phiên |
| Mở Đăng nhập | Điều hướng / tại chỗ | UI-02 |
| Hủy form | Điều hướng / tại chỗ | Không ghi. |

**Khôi phục/trạng thái riêng:** 409: gợi ý sửa email/tên; không giữ mật khẩu sau lỗi.



<a id="ui-02"></a>

## UI-02 · Đăng nhập

**Vai trò, quyền và truy vết:** Khách; USER/ADMIN khi đăng xuất · UC-02 A1/A2/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Vào phạm vi còn quyền hoặc khu quản trị.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-02](ban_xem/UI-02.html). Không có thông tin đăng nhập trong bản mẫu.  
**Validation:** Không giữ mật khẩu sau gửi; lỗi dùng thông báo chung, không xác nhận tài khoản tồn tại.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Đăng nhập | [A02 `login`](../API/identity.md#a02) | 200 mở UI-05 (USER) hoặc UI-17 (ADMIN) |
| Tải / khôi phục phiên | [A04 `getSession`](../API/identity.md#a04) | Khởi tạo shell hoặc 401 |
| Đăng xuất | [A03 `logout`](../API/identity.md#a03) | Thu hồi phiên và dọn local khi rời shell. |

**Khôi phục/trạng thái riêng:** 429: tôn trọng Retry-After. Logout mất phản hồi: báo chưa xác nhận phía máy chủ.



<a id="ui-03"></a>

## UI-03 · Hồ sơ và phạm vi

**Vai trò, quyền và truy vết:** Chính chủ USER · UC-03 A1–A3 và A4 [BT-R01]. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Khai báo ràng buộc và chọn nơi làm việc.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-03](ban_xem/UI-03.html). Quyền dùng ràng buộc chỉ áp cho nhóm được chọn; không cho thành viên xem hồ sơ.  
**Validation:** Chọn rule chuẩn hoặc giữ raw chờ chuẩn hóa; allergy luôn HARD. Xóa ràng buộc phải xác nhận.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Tải hồ sơ | [A05 `getProfile`](../API/identity.md#a05) | ProfileView |
| Lưu hồ sơ | [A06 `updateProfile`](../API/identity.md#a06) | ProfileWrite + version |
| Đổi scope | [A07 `listScopes`](../API/identity.md#a07), [A08 `switchScope`](../API/identity.md#a08) | Load/switch ScopeSelection, không chuyển dữ liệu |
| Đọc/đổi quyền sử dụng | [A26 `listProfileGrants`](../API/identity.md#a26), [A27 `setProfileGrant`](../API/identity.md#a27) | Chính chủ chọn Cho phép/Thu hồi sau xác nhận |
| Tra giá trị | [K01 `lookupActiveOptions`](../API/identity.md#k01) | Danh mục chuẩn theo kind. |

**Khôi phục/trạng thái riêng:** 409: tải hồ sơ mới, hiển thị chỗ khác trước khi gửi lại. Không suy trống là không dị ứng.



<a id="ui-04"></a>

## UI-04 · Nhóm gia đình

**Vai trò, quyền và truy vết:** USER; thao tác quản lý cần trưởng nhóm · UC-04 chính/A1–A6. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Mời, xem thành viên hoặc rời nhóm.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-04](ban_xem/UI-04.html). Lời mời đang chờ không cho vào kho của nhóm.  
**Validation:** Chỉ tài khoản đăng ký và còn hợp lệ nhận lời mời; người nhận tự quyết định. Trưởng cuối xác nhận ngừng nhóm khi rời.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Tạo nhóm | [A09 `createGroup`](../API/identity.md#a09) | GroupView mới |
| Đọc nhóm/thành viên | [A10 `getGroup`](../API/identity.md#a10), [A11 `listMembers`](../API/identity.md#a11) | GroupView/Page |
| Mời hoặc hủy | [A12 `invite`](../API/identity.md#a12), [A15 `cancelInvitation`](../API/identity.md#a15), [A28 `listGroupInvitations`](../API/identity.md#a28) | Chỉ trưởng |
| Khay lời mời của tôi | [A13 `listInvitations`](../API/identity.md#a13), [A14 `respondInvitation`](../API/identity.md#a14) | Hết hạn 409, ACCEPT/REJECT rõ |
| Thành viên | [A16 `removeMember`](../API/identity.md#a16), [A17 `leaveGroup`](../API/identity.md#a17), [A18 `transferLeader`](../API/identity.md#a18) | Chuyển quyền đã commit trước lệnh rời của trưởng còn thành viên. |

**Khôi phục/trạng thái riêng:** 409: tải lại nhóm/lời mời. Hủy từng hộp không gửi thao tác đang xác nhận.



<a id="ui-05"></a>

## UI-05 · Danh sách mua sắm

**Vai trò, quyền và truy vết:** USER · quyền scope · UC-05 chính/A1/A2/A8. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Lập và tìm lại danh sách theo ngày/tuần.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-05](ban_xem/UI-05.html). Bộ lọc dùng kỳ của danh sách, không đổi dữ liệu.  
**Validation:** Kỳ ngày cùng ngày, kỳ tuần 1–7 ngày; tạo ít nhất 1 mặt hàng, lượng dương, conversion tương thích.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Lọc danh sách | [S01 `listLists`](../API/stock.md#s01) | Page<ListSummary> |
| Mở dòng | [S02 `getList`](../API/stock.md#s02) | UI-06 |
| Tạo / ẩn | [S03 `createList`](../API/stock.md#s03), [S05 `hideList`](../API/stock.md#s05) | Form tạo mới / hộp xác nhận ẩn (sửa thông tin danh sách `S04` đặt trong chi tiết `UI-06`) |
| Tra food/unit | [K01 `lookupActiveOptions`](../API/identity.md#k01) | Conversion và nhóm hợp lệ. |

**Khôi phục/trạng thái riêng:** Rỗng: gợi ý tạo. 422 đặt cạnh dòng lỗi; 409 giữ form và tải lại; ẩn giữ lịch sử.



<a id="ui-06"></a>

## UI-06 · Chợ cuối tuần

**Vai trò, quyền và truy vết:** USER · quyền theo danh sách · UC-05 A1–A9/E. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Theo dõi phần còn mua và phần đã mua.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-06](ban_xem/UI-06.html). Đã cập nhật 10:04. Khi mất mạng, đánh dấu dữ liệu có thể cũ.  
**Validation:** Lượng/đơn vị theo chuẩn; không sửa lượng dòng đã mua. Chuyển phạm vi chỉ trước giao dịch, xem phần tách trước.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Mở / polling | [S02 `getList`](../API/stock.md#s02) | 2 giây (`UI_LIST_POLL_INTERVAL_MS=2000`), một request, dừng khi tab ẩn, không đè form |
| Ghi danh sách và mặt hàng | [S04 `updateList`](../API/stock.md#s04), [S05 `hideList`](../API/stock.md#s05), [S06 `addItem`](../API/stock.md#s06), [S07 `updateItem`](../API/stock.md#s07), [S08 `hideItem`](../API/stock.md#s08) | Version list/item hiện tại |
| Chia sẻ | [S00 `previewListScopeChange`](../API/stock.md#s00), [S09 `changeListScope`](../API/stock.md#s09) | Xem trước tác động và xác nhận |
| Phân công | [S10 `assignItem`](../API/stock.md#s10) | Thành viên còn hoạt động |
| Xác nhận mua | Điều hướng / tại chỗ | Mở UI-07, không toggle |
| Xem chứng từ | [I10 `getChange`](../API/stock.md#i10) | Đọc chứng từ có quyền. |

**Khôi phục/trạng thái riêng:** 409 giữ form và cho so dữ liệu mới. Ngoài quyền dọn trang/receipt và áp UF-05.

**Cảnh báo xung đột:** “Danh sách đã thay đổi. Xem bản mới trước khi lưu.” Form đang mở không bị polling ghi đè.

<a id="ui-07"></a>

## UI-07 · Xác nhận mua cà chua

**Vai trò, quyền và truy vết:** USER có quyền ghi · hộp phụ thuộc UI-06 · UC-06 chính/A1–A4. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Ghi lượng thực mua và đưa đúng một lô vào kho.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-07](ban_xem/UI-07.html). Cần 500 g. Nếu mua 300 g, danh sách còn mở 200 g.  
**Validation:** Hạn mua không trước ngày hiện tại; lượng dương và tương thích, vượt phải xác nhận riêng; không đổi scope kho đích.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Xác nhận | [S11 `confirmPurchase`](../API/stock.md#s11) | PurchaseCommand + key, 201/200 receipt |
| Hủy | Điều hướng / tại chỗ | Đóng dialog, không gửi |
| Đối soát sau mua | [S02 `getList`](../API/stock.md#s02), [I02 `getLot`](../API/stock.md#i02) | Hiển thị phần mở/số lô hiện tại sau commit. |

**Khôi phục/trạng thái riêng:** Mất phản hồi giữ key/body. 409 nếu key khác nội dung hoặc phiên bản mới, không tự đổi key; 404 dọn dialog.

**Kết quả chưa rõ:** “Chưa nhận được xác nhận mua. Có thể thử lại cùng yêu cầu.” Hạn gợi ý không tự điền như đã xác nhận.

<a id="ui-08"></a>

## UI-08 · Kho thực phẩm

**Vai trò, quyền và truy vết:** USER · quyền scope/lô · UC-07 chính/A1/A2/A7/A8. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Tìm, xem và cập nhật lô riêng.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-08](ban_xem/UI-08.html). Hướng dẫn bảo quản chỉ tham khảo; không đổi hạn lô.  
**Validation:** Nhập tay phải chọn food chuẩn; sửa chỉ hạn/vị trí; quá hạn khi nhập/sửa cần xác nhận và lý do đối soát.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Lọc/tìm | [I01 `listLots`](../API/stock.md#i01) | Page, tìm không dấu |
| Mở lô | [I02 `getLot`](../API/stock.md#i02), [I03 `getStorageGuide`](../API/stock.md#i03), [I11 `listLotChanges`](../API/stock.md#i11) | LotView, hướng dẫn, lịch sử |
| Thêm lô | [I04 `addLot`](../API/stock.md#i04), [K01 `lookupActiveOptions`](../API/identity.md#k01) | ManualLot + key |
| Sửa hạn/vị trí | [I05 `editLot`](../API/stock.md#i05) | EditLot + expectedVersion |
| Ghi biến động | Điều hướng / tại chỗ | Mở UI-09. |

**Khôi phục/trạng thái riêng:** Rỗng gợi ý thêm lô; lỗi đọc thử lại; 409 tải phiên bản mới. Không gộp lô cùng tên.



<a id="ui-09"></a>

## UI-09 · Ghi biến động kho

**Vai trò, quyền và truy vết:** USER có quyền ghi · UC-07 A3–A6/E2–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Chọn đúng loại biến động và xác nhận lượng thực.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-09](ban_xem/UI-09.html). Đề xuất FEFO không giữ chỗ và không tự ghi.  
**Validation:** Không cho lượng vượt tồn, USE không dùng lô hết hạn, loại bỏ có nguyên nhân; correction có lý do và lượng đích không âm.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Xem đề xuất | [I06 `previewUse`](../API/stock.md#i06) | UseProposal FEFO |
| Xác nhận dùng | [I07 `confirmUse`](../API/stock.md#i07) | UseCommand + version từng lô + key |
| Loại bỏ | [I08 `discard`](../API/stock.md#i08) | DiscardCommand + lý do |
| Điều chỉnh | [I09 `correct`](../API/stock.md#i09) | CorrectionCommand + targetBalance |
| Đối soát | [I10 `getChange`](../API/stock.md#i10) | Receipt hiện có. |

**Khôi phục/trạng thái riêng:** Một lô stale → 409 toàn bộ, tải lại FEFO. Thiếu/hết hạn 422 sửa đề nghị; không hiển thị đã dùng nếu lỗi.



<a id="ui-10"></a>

## UI-10 · Thông báo

**Vai trò, quyền và truy vết:** USER là người nhận còn quyền đích · UC-04/05/07, INT-01. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Mở đúng đối tượng theo quyền hiện tại.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-10](ban_xem/UI-10.html). Không có nút chạy nhắc hạn.  
**Validation:** Không hiển thị nội dung/đích khi không còn quyền; mở không tự đánh dấu đọc.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Lọc inbox | [N01 `listInbox`](../API/stock.md#n01) | InboxEntry theo recipient/target |
| Đã đọc | [N02 `markNotificationRead`](../API/stock.md#n02) | Cập nhật tại chỗ |
| Mở | [N03 `openNotification`](../API/stock.md#n03), [I02 `getLot`](../API/stock.md#i02), [S02 `getList`](../API/stock.md#s02), [A13 `listInvitations`](../API/identity.md#a13) | Route sang lô, danh sách hoặc lời mời riêng theo kind. |

**Khôi phục/trạng thái riêng:** Đích 404 dọn nội dung cũ, tải lại inbox; rỗng khác lỗi nguồn.



<a id="ui-11"></a>

## UI-11 · Kế hoạch bữa ăn

**Vai trò, quyền và truy vết:** USER · quyền scope · UC-08 A1–A5/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Lưu kế hoạch nháp, xác nhận hoặc cập nhật nội dung.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-11](ban_xem/UI-11.html). Thêm món hoặc lưu plan không ghi trừ kho.  
**Validation:** Ngày/buổi duy nhất trong kỳ, lượng khẩu phần dương; đúng một nguồn revision hoặc candidate.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Danh sách và chi tiết | [D1 `listMealPlans`](../API/plan.md#d1), [D3 `getMealPlan`](../API/plan.md#d3) | Plan/slots và lịch sử |
| Thêm món | [R1 `searchRecipes`](../API/recipe.md#r1), [R3 `suggestRecipes`](../API/recipe.md#r3) | Chọn tại UI-13/14 rồi về form |
| Lưu nháp | [D2 `createMealPlan`](../API/plan.md#d2) | 201 DRAFT |
| Cập nhật hoặc xác nhận | [D4 `replaceMealPlan`](../API/plan.md#d4) | PUT toàn bộ slots + phiên bản |
| Ẩn | [D5 `hideMealPlan`](../API/plan.md#d5) | Giữ lịch sử |
| Tính nhu cầu | [D6 `getPlanRequirements`](../API/plan.md#d6), [E1 `previewMissingGeneration`](../API/plan.md#e1) | UI-12, chưa sinh list. |

**Khôi phục/trạng thái riêng:** 409 tải bản mới, không lùi CONFIRMED. Nguồn đã ngừng không dùng mới; lỗi sinh không mất plan đã commit.



<a id="ui-12"></a>

## UI-12 · Nguyên liệu còn thiếu

**Vai trò, quyền và truy vết:** USER có quyền plan và danh sách đích · UC-09 A1–A4/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Xem phần thiếu và tác động trước khi ghi.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-12](ban_xem/UI-12.html). Tình huống minh họa: kho vừa đủ, còn một dòng nguồn 200 g cần ẩn.  
**Validation:** Chọn NEW hoặc MERGE, không gửi lượng tự nhập; xác nhận đúng snapshot/fingerprint.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Chọn đích và Tính lại | [E1 `previewMissingGeneration`](../API/plan.md#e1) | ShortagePreview |
| Xác nhận | [E2 `confirmMissingGeneration`](../API/plan.md#e2) | Key + snapshot; UPDATED mở list; NO_SHORTAGE báo đủ và tải list bị ảnh hưởng |
| Hủy | Điều hướng / tại chỗ | Bỏ preview, không ghi hai đích. |

**Khôi phục/trạng thái riêng:** 409 tải E1, hiển thị chênh lệch; không tự xác nhận lại. Ngoài quyền dọn preview, không dùng cache.

**Khi đủ:** Nếu không có dòng nguồn, không cần tạo danh sách. Nếu có dòng nguồn, hiển thị đúng ẩn/còn giữ trước khi người dùng xác nhận.

<a id="ui-13"></a>

## UI-13 · Công thức

**Vai trò, quyền và truy vết:** USER có quyền recipe/scope · UC-10 A1–A5. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Tìm và đối chiếu lượng theo khẩu phần/ngày nấu.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-13](ban_xem/UI-13.html). Đối chiếu kho không ghi đã nấu.  
**Validation:** Khẩu phần dương; thay đổi gọi tính lại. Món mới phải ACTIVE; lịch sử đọc qua D3 khi có tham chiếu.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Lọc / tìm | [R1 `searchRecipes`](../API/recipe.md#r1), [K01 `lookupActiveOptions`](../API/identity.md#k01) | Kết quả theo độ phủ |
| Mở hoặc đổi khẩu phần | [R2 `getRecipe`](../API/recipe.md#r2) | RecipeView mới |
| Yêu thích/phổ biến | [R6 `setRecipeFavorite`](../API/recipe.md#r6), [R7 `setRecipePopular`](../API/recipe.md#r7) | Đặt giá trị đích theo đúng version |
| Đưa vào kế hoạch | Điều hướng / tại chỗ | Chuyển nguồn sang form UI-11; chưa gọi lệnh ghi |
| Đã nấu | [I06 `previewUse`](../API/stock.md#i06) | Mở UI-09 với đề xuất chỉ đọc; I07 cần xác nhận lượng thực. |

**Khôi phục/trạng thái riêng:** Rỗng mời đổi bộ lọc. Lỗi kho xem detail có UNKNOWN, không hiện 0 giả; tìm theo kho có thể 503.



<a id="ui-14"></a>

## UI-14 · Gợi ý món ăn

**Vai trò, quyền và truy vết:** USER có quyền gợi ý · UC-11 A1–A3/E1–E4. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Chọn người ăn và xem các món đã hậu kiểm.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-14](ban_xem/UI-14.html). Chế độ dự phòng · 10:04, 20/11 · Từ thư viện nội bộ do dịch vụ chưa phản hồi.  
**Validation:** Chọn ít nhất một người, khẩu phần dương, ngày nấu hợp lệ; chọn rule/food chuẩn. Không tự bỏ người thiếu quyền.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Chọn người/rule | [A11 `listMembers`](../API/identity.md#a11), [K01 `lookupActiveOptions`](../API/identity.md#k01) | Projection thành viên / option |
| Nhận gợi ý | [R3 `suggestRecipes`](../API/recipe.md#r3) | SuggestionView |
| Mở cách nấu | Điều hướng / tại chỗ | Xem candidate tại chỗ |
| Lưu bản cá nhân | [R4 `saveCandidate`](../API/recipe.md#r4) | Xác nhận riêng |
| Đưa vào kế hoạch | Điều hướng / tại chỗ | UI-11 rồi mới D2/D4. |

**Khôi phục/trạng thái riêng:** Không hiển thị món cũ sau 422/mất quyền; fallback có nhãn, rỗng khác nguồn lỗi; 429 chờ.

**Kết quả:** EMPTY_INVENTORY mời mở Kho; NO_MATCH giữ ràng buộc; 422 hướng dẫn người ăn tự cấp nếu thiếu grant; 429 chờ; 503 thử lại chủ động. Xem kết quả candidate ngay tại UI-14, không tạo route GET recipe giả.

<a id="ui-15"></a>

## UI-15 · Bộ sưu tập

**Vai trò, quyền và truy vết:** USER · UC-12 A1–A4/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Truy cập món yêu thích của tôi và cờ phổ biến theo nhóm.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-15](ban_xem/UI-15.html). Phổ biến là cờ của phạm vi hiện tại, không phải xếp hạng.  
**Validation:** Favorite theo account; popular cần quyền ghi scope; món ngừng không dùng mới. Chỉ lưu AI đã hậu kiểm sau xác nhận.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Đổi tab | [R5 `listRecipeCollection`](../API/recipe.md#r5) | FAVORITE hoặc POPULAR |
| Bỏ/đặt cờ | [R6 `setRecipeFavorite`](../API/recipe.md#r6), [R7 `setRecipePopular`](../API/recipe.md#r7) | Gửi marked + version đúng |
| Mở chi tiết | [R2 `getRecipe`](../API/recipe.md#r2) | Mở chi tiết công thức tại `UI-13` (xem kế hoạch `D3` đặt ở `UI-11`, lưu ứng viên AI `R4` đặt ở `UI-14`) |

**Khôi phục/trạng thái riêng:** 409 đọc lại trạng thái cờ; rỗng gợi ý tra công thức, không đề xuất “top”.



<a id="ui-16"></a>

## UI-16 · Báo cáo thực phẩm

**Vai trò, quyền và truy vết:** USER quyền đọc scope · UC-13 A1–A4/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Tách mua, đã dùng và bỏ do hết hạn theo kỳ.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-16](ban_xem/UI-16.html). Quá hạn còn tồn là số tại 10:00 ngày 22/11, không cộng vào lãng phí.  
**Validation:** Từ ngày không sau đến ngày; không gộp chéo loại/đơn vị.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Lọc và đổi tab | [F1 `getFoodReport`](../API/plan.md#f1) | ReportView theo kỳ, danh mục, đơn vị |
| Xem quá hạn | [F1 `getFoodReport`](../API/plan.md#f1) | Overdue tại asOf hiện tại |
| Xem đối soát | [F1 `getFoodReport`](../API/plan.md#f1) | Correction hiển thị riêng. |

**Khôi phục/trạng thái riêng:** Lỗi nguồn 503: Thử tải lại, không hiện số 0. Kỳ rỗng: Không có phát sinh trong kỳ.



<a id="ui-17"></a>

## UI-17 · Dữ liệu nền

**Vai trò, quyền và truy vết:** ADMIN ACTIVE · UC-14 chính/A1–A4/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Chuẩn hóa danh mục và quản lý phiên bản thư viện.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-17](ban_xem/UI-17.html). Mục đã được sử dụng chỉ ngừng dùng; không xóa khỏi lịch sử.  
**Validation:** Cùng đại lượng và hệ số dương; publish kiểm lại food/unit còn hiệu lực, có định lượng/bước.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Danh mục | [C01 `listCatalog`](../API/admin.md#c01), [C02 `getCatalogRecord`](../API/admin.md#c02) | Danh sách và bản ghi |
| Xem trước | [C03 `previewCatalogChange`](../API/admin.md#c03) | Chỉ tính tác động, không ghi |
| Thêm/sửa/ngừng/xóa | [C04 `createCatalogRecord`](../API/admin.md#c04), [C05 `updateCatalogRecord`](../API/admin.md#c05), [C06 `deactivateCatalogRecord`](../API/admin.md#c06), [C07 `deleteCatalogRecord`](../API/admin.md#c07) | Version/audit |
| Thư viện | [C08 `listLibraryRecipes`](../API/admin.md#c08), [C09 `getLibraryRecipe`](../API/admin.md#c09), [C10 `previewLibraryRecipe`](../API/admin.md#c10), [C11 `publishLibraryRecipe`](../API/admin.md#c11), [C12 `publishLibraryRevision`](../API/admin.md#c12), [C13 `deactivateLibraryRecipe`](../API/admin.md#c13), [C14 `deleteLibraryRecipe`](../API/admin.md#c14) | List/detail/preview/publish/ngừng/xóa |
| Kiểm duyệt | Điều hướng / tại chỗ | UI-18. |

**Khôi phục/trạng thái riêng:** 422 chỉ rõ trường; 409 còn tham chiếu cho tự chọn Ngừng, không tự gửi POST khác.



<a id="ui-18"></a>

## UI-18 · Kiểm duyệt nội dung

**Vai trò, quyền và truy vết:** ADMIN ACTIVE · UC-14 A5/A6/E2/E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Giải quyết mục bị gắn cờ mà không công khai dữ liệu riêng.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-18](ban_xem/UI-18.html). Vụ vẫn Chờ kiểm duyệt nếu chuẩn hóa không áp được.  
**Validation:** Chuẩn hóa yêu cầu đích đúng loại và ACTIVE; từ chối cần lý do; phải khớp case/target version.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Tải hàng đợi / mở mục | [M01 `listModerationCases`](../API/admin.md#m01), [M02 `getModerationCase`](../API/admin.md#m02) | Page và chi tiết đã lọc |
| Chọn quyết định và xác nhận | [M03 `decideModerationCase`](../API/admin.md#m03) | ModerationDecision, 200 sau commit |
| Hủy | Điều hướng / tại chỗ | Không ghi. |

**Khôi phục/trạng thái riêng:** 409 tải lại snippet/version. 422 thiếu đích/lý do hoặc sai đại lượng. Duyệt không đăng vào thư viện.

**Quyết định:** Duyệt chỉ ghi nhận, Chuẩn hóa cần đích đúng loại, Từ chối cần lý do. Không hiện nút ép ghi đè stale.

<a id="ui-19"></a>

## UI-19 · Quản trị tài khoản

**Vai trò, quyền và truy vết:** ADMIN ACTIVE · UC-15 A1–A4/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Tạo/sửa và quản lý quyền truy cập tài khoản.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-19](ban_xem/UI-19.html). Khóa chỉ thu hồi phiên; vô hiệu hóa mới xem tác động đến nhóm.  
**Validation:** Không quản trị lên ADMIN bảo vệ; version account/profile; vô hiệu hóa cần fingerprint và xác nhận tác động.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Tải/tìm chi tiết | [A19 `listAccounts`](../API/identity.md#a19), [A20 `getAccount`](../API/identity.md#a20) | AccountView |
| Tạo/sửa | [A21 `createAccount`](../API/identity.md#a21), [A22 `updateAccount`](../API/identity.md#a22) | Server kiểm trùng/version |
| Khóa/mở | [A23 `lockAccount`](../API/identity.md#a23), [A24 `unlockAccount`](../API/identity.md#a24) | AccountStateResult, không chuyển trưởng |
| Xem tác động/Vô hiệu hóa | [A29 `previewDeactivation`](../API/identity.md#a29), [A25 `deactivateAccount`](../API/identity.md#a25) | Dialog riêng ghi nguyên tử. |

**Khôi phục/trạng thái riêng:** 409 tải lại detail/impact; mất phản hồi GET đối soát, không tự retry POST.

**Hai hộp thoại khác nhau:** Khóa (lý do, chỉ thu hồi phiên); Vô hiệu hóa (preview từng nhóm kế nhiệm/ngừng, lý do và fingerprint).

<a id="ui-20"></a>

## UI-20 · Giám sát hệ thống

**Làm mới:** `UI_MONITOR_POLL_INTERVAL_MS=60000` khi trang mở (Q6/Q7); không dùng WebSocket.

**Vai trò, quyền và truy vết:** ADMIN ACTIVE · UC-16 A1–A4/E1–E3. Server kiểm ở từng API; ẩn control không thay kiểm quyền.  
**Mục tiêu:** Đọc nguồn đo, mở cảnh báo và ghi nhận xử lý.  
**Bố cục/đầu vào và kết quả hiển thị:** [Bản vẽ tĩnh UI-20](ban_xem/UI-20.html). Chưa có nguồn AI không phải 0%. Đọc chi tiết không tự đổi trạng thái.  
**Validation:** Khoảng đo ≤31 ngày; note 1–2000; giải quyết cần bằng chứng; kiểm version độc lập.

| Control / sự kiện | Operation / điều hướng | Chức năng và kết quả |
|---|---|---|
| Đổi kỳ | [O01 `getMonitoringDashboard`](../API/admin.md#o01) | Dashboard theo nguồn |
| Mở cảnh báo | [O02 `getMonitoringAlert`](../API/admin.md#o02) | AlertDetail |
| Ghi nhận | [O03 `recordAlertAction`](../API/admin.md#o03) | Note-only giữ trạng thái; nhận/giải quyết theo guard |
| Chuyển xử lý | Điều hướng / tại chỗ | UI-17/19; không chạy INT-01. |

**Khôi phục/trạng thái riêng:** Nguồn riêng MISSING có mốc cuối nếu biết, EMPTY không mẫu khác 0 có mẫu; 409 tải lại; 422 giữ form.

**Ba lựa chọn:** Giữ nguyên, Đã nhận, Đã giải quyết. Chỉ Đã giải quyết yêu cầu bằng chứng; trạng thái nguồn đo riêng với trạng thái cảnh báo.

[ST-00 và UF-01–06](Luong_Chuyen_Man_Hinh.md) · [Quy chuẩn chung](../UI_UX.md)
