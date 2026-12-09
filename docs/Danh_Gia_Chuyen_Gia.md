# Đánh giá chuyên gia: tài liệu, thiết kế và mã nguồn

Đề tài: Chủ đề 04, "Hệ thống đi chợ tiện lợi". Ngày đánh giá: 09–10/12/2026.

Phạm vi đánh giá gồm đề bài (`Topics-TK và XD phần mềm-20261.pdf`, mục D1–D6, Phần III và Chủ đề 04), toàn bộ `docs/`, báo cáo tuần 1 (.docx) và mã nguồn `src/`, `tests/` ở commit `862f38d`.

## 1. Kết luận nhanh

| Hạng mục | Đánh giá | Ghi chú chính |
|---|---|---|
| D1. Yêu cầu | Tốt (8/10) | Khảo sát 3 sản phẩm, 26 FR + NFR có MoSCoW, 16 UC đặc tả đủ luồng, backlog 44 story có AC. Thiếu một số mục bắt buộc của AI Feature Report; NFR chung chưa có mã riêng. **Đã sửa.** |
| D2. Thiết kế | Nội dung tốt, trình bày trung bình (7/10) | Đủ kiến trúc, ERD 3NF, package/class/sequence/API/UI. Các tài liệu lệch nhau và lệch code (tên lớp cũ, 47 hay 49 bảng, 55 link chết). **Đã sửa phần lớn.** |
| D3. Mã nguồn | Tốt về kiến trúc và bảo mật (8/10) | Chiều phụ thuộc đúng, có Repository/Facade/Scheduler đúng gợi ý của thầy, bảo mật tốt. Có 2 bug logic thật và parser AI quá khắt khe với LLM thật. **Đã sửa.** Lịch sử Git chỉ có 1 commit, **không sửa được bằng code**. |
| D4. Kiểm thử | Tốt | 56 file test (unit, integration, E2E, blackbox, security). Trước khi sửa: 403/411 pass. 7 test UI fail vì `npm test` không build `dist/`, 1 test là test mới tái hiện bug. **Đã sửa.** |
| Quy mô | Quá lớn so với nhóm 4–5 SV | 49 bảng, 92 endpoint, 20 màn hình, khoảng 75k dòng TS. Rủi ro lớn nhất là khi vấn đáp: người chấm hỏi một chi tiết và thành viên phải giải thích được. |

## 2. Điểm làm tốt (nên giữ và nhấn mạnh khi bảo vệ)

1. **Bám sát gợi ý kỹ thuật của đề bài.** Kiến trúc phân lớp; Repository cho kho (`PostgresFoodInventoryRepository` hiện thực `FoodInventoryRepository`); Facade bao dịch vụ AI (`AIRecipeFacade`); hàng đợi và bộ lập lịch nhắc hạn (`REMINDER_TASK` + `ReminderScheduler`, retry/backoff).
2. **Chiều phụ thuộc sạch.** Kiểm bằng grep import: `domain`, `application`, `contracts` không import `express`, `pg` hay `adapters`. Toàn bộ việc nối dây nằm ở `bootstrap/container.ts`. Đây là DIP thật, không chỉ có trên giấy.
3. **Xử lý đầu ra AI đúng trọng tâm mà đề bài chấm** ("tránh bịa nguyên liệu"):
   - schema whitelist;
   - nguyên liệu phải ánh xạ được về danh mục;
   - ràng buộc cứng xét trước, `UNKNOWN` bị coi là vi phạm (fail-closed);
   - độ phủ tính bằng FEFO theo hạn tại ngày nấu;
   - fallback đi qua đúng bộ hậu kiểm đó;
   - payload gửi ra ngoài được kiểm ẩn danh.
4. **Bảo mật cơ bản đầy đủ:**
   - Argon2id, có dummy hash chống dò tài khoản;
   - session token ngẫu nhiên, DB chỉ lưu SHA-256;
   - cookie `HttpOnly`/`SameSite`;
   - CSRF hai lớp (Origin + token, so sánh bằng `timingSafeEqual`);
   - chống IDOR bằng 404 đồng nhất;
   - SQL tham số hóa, CSP, lỗi 500 không lộ chi tiết;
   - không có secret trong repo.
5. **Toàn vẹn nghiệp vụ.** "Đã mua → nhập kho" chạy trong một transaction, có `Idempotency-Key`, có version lạc quan. Nhiều thành viên cùng bấm "đã mua" không làm nhập kho hai lần.
6. **Tài liệu D1 chất lượng cao.** Khảo sát AnyList/SuperCook/Samsung Food có bảng so sánh và điểm khác biệt. UC-11 có các ca AI-T01..T08 dùng lại được làm test.

## 3. Vấn đề và cách đã sửa trong nhánh này

### 3.1. Mã nguồn

| # | Mức | Vấn đề | Đã sửa |
|---|---|---|---|
| C1 | Cao | **FEFO báo "thiếu" giả.** `src/domain/inventory/fefo-allocator.ts`: khi lấy một phần lô có hệ số quy đổi không chia hết (5 quả = 300 g, cần 200 g → 3,3333 quả), `ROUND_HALF_UP` làm tròn xuống, để lại thiếu 0,00002 g. Hậu quả: công thức bị đánh dấu "không đủ nguyên liệu" dù kho đủ, sai cả xếp hạng gợi ý AI. | Đổi sang `ROUND_UP` (lấy dư tối đa 1e-6 đơn vị lô, vẫn bị chặn bởi số dư). Thêm test tái hiện vào `tests/unit/inventory/fefo-allocator.test.ts`. |
| C2 | Trung bình | **"Ưu tiên sắp hết hạn" thực chất ưu tiên theo bảng chữ cái.** Prompt bảo LLM ưu tiên nguyên liệu ở đầu danh sách, nhưng danh sách lại sắp theo tên và không kèm hạn dùng. Tiêu chí "giảm lãng phí" của đề bài vì vậy hỏng ngay từ đầu vào AI. | `ai-recipe-context-service.ts`: khi `prioritizeExpiry` thì sắp theo hạn gần nhất trước. Prompt nói rõ danh sách đã được sắp theo hạn. |
| C3 | Trung bình | **Parser loại cả batch khi LLM trả `"quantity": 200` (number) thay vì `"200"`.** Gemini/Groq rất hay làm vậy, nên ở chế độ `http` gần như mọi lần đều rơi về fallback và tính năng AI trông như không chạy. | `recipe-validation-service.ts`: chấp nhận số hữu hạn và chuyển thành chuỗi; bộ parse decimal vẫn chặn số âm/0. Thêm test. Các kiểm tra an toàn khác (khóa lạ, chỉ thị nguy hiểm) giữ nguyên. |
| C4 | Thấp | `resolveQueryable` bị chép lại 7 lần trong `src/adapters/sql/` trong khi đã có bản export ở `pg-tx-manager.ts`. | Dùng bản export, xóa 7 bản sao. |
| C5 | Trung bình | `npm test` không build `dist/` nên 7 test phục vụ giao diện fail trên máy sạch, gây ấn tượng "test đỏ" khi thầy chạy thử. | Thêm `"pretest": "npm run build"`. |
| C7 | Cao | **Prompt cấm LLM dùng nguyên liệu ngoài kho trong mọi trường hợp.** Đúng với "nấu với đồ có sẵn" nhưng sai với "gợi ý để lên thực đơn": đề bài yêu cầu liệt kê nguyên liệu cần bổ sung (§3.4, AI cơ bản) và tự tạo danh sách mua khi thiếu (§4.4). Bộ hậu kiểm đã hỗ trợ sẵn (test AI-T01 với hành lá) nhưng LLM thật không bao giờ được phép đi vào nhánh đó. | Thêm tùy chọn `allowMissingIngredients` (API + checkbox ở UI-14, mặc định tắt). Khi bật, payload gửi kèm `purchasableFoodNames` (thực phẩm trong danh mục chưa có trong kho, trừ thực phẩm bị loại) và prompt cho phép thêm tối đa 3 nguyên liệu cần mua mỗi món. Có test tích hợp. |
| C6 | Thấp | Màn hình gợi ý AI chưa có cảnh báo sức khỏe (yêu cầu "đạo đức & quyền riêng tư" của Phần III). | Thêm câu lưu ý "không thay thế tư vấn y tế" ở `ui-14-ai-suggest.ts`. |

### 3.2. Tài liệu

| # | Mức | Vấn đề | Đã sửa |
|---|---|---|---|
| T1 | Cao | SRS thiếu các mục của AI Feature Report: dữ liệu, chỉ số định lượng, bias, human-in-the-loop, chi phí/độ trễ. | Thêm §6.8.3, mô tả đúng hành vi code hiện có, kể cả các hạn chế. |
| T2 | Trung bình | NFR chung của học phần (băm mật khẩu + RBAC, chịu lỗi AI) không có mã NFR riêng. | Thêm NFR-08, NFR-09, đưa vào MoSCoW và ma trận truy vết. Sửa UC-01 bước 4. |
| T3 | Trung bình | Mâu thuẫn tác nhân: GT-24 nói Người nội trợ và Thành viên không phải loại tài khoản riêng, nhưng UC-08/11/13 lại yêu cầu "phiên Người nội trợ". | Sửa tiền điều kiện thành "phiên người dùng" và ghi rõ không phân quyền khác nhau. |
| T4 | Thấp | Còn dấu vết quy trình nội bộ (nhãn [BT]/[TK] trỏ tới bài mẫu, mục "Phạm vi chỉnh sửa phiên bản 2.0"). Hai bảng truy vết vỡ cột nên cột ưu tiên không hiển thị. | Xóa phần dấu vết, sửa header bảng. |
| T5 | Cao | `Thiet_Ke_Kien_Truc.md` lỗi thời so với code: còn `AccountAndGroupService`, `CoreDataRepository`, "công nghệ chưa chốt", checklist "chưa hợp nhất". | Thay bằng tên lớp thật, ghi stack đã chốt, cập nhật checklist. |
| T6 | Cao | Tài liệu gọi kiến trúc là "3 lớp", nhưng code là phân lớp có đảo phụ thuộc (ports & adapters) với 6 package. Người chấm đối chiếu sẽ thấy lệch. | Thêm §3.4, bảng ánh xạ 3 lớp logic → package thật, kèm giải thích chiều phụ thuộc. |
| T7 | Cao | Tài liệu CSDL ghi 47 bảng và thiếu `AI_REQUEST_RULE`, `AI_REQUEST_EXCLUDED_FOOD`, trong khi migration có 49 bảng. | Bổ sung 2 bảng vào ERD và lược đồ, kèm giải trình 3NF. Sửa số liệu. |
| T8 | Cao | 55 liên kết tương đối trỏ tới bài cá nhân đã bị `.gitignore` loại khỏi repo, khiến người chấm bấm vào gặp 404. | Bỏ liên kết, giữ chữ. Script kiểm tra cho kết quả 0 link hỏng. |
| T9 | Trung bình | `Patterns_SOLID.md` không gọi tên mẫu hàng đợi/lập lịch nhắc hạn (gợi ý của thầy) và Strategy chọn provider AI, cũng không chỉ ra file nguồn. | Bổ sung hai mẫu, kèm đường dẫn mã nguồn. |

## 4. Vấn đề còn lại, nhóm cần tự xử lý (không sửa được hoặc không nên tự ý sửa)

1. **[Cao] Lịch sử Git chỉ có 1 commit ("initial clean release").** D3 chấm "lịch sử commit rõ ràng, nhánh theo tính năng, quy ước commit, đóng góp phân bố", và D6 dùng dữ liệu Git để đánh giá cá nhân. Một commit duy nhất từ một tài khoản sẽ bị trừ điểm nặng và không chứng minh được đóng góp của từng người.
   - Nếu còn repo gốc có lịch sử, hãy push lịch sử đó lên (ví dụ nhánh `history`) và trỏ tới nó trong báo cáo.
   - Từ nay, mỗi thành viên làm việc trên nhánh `feature/...` bằng tài khoản của mình, commit theo Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`) và merge bằng Pull Request có review chéo.
2. **[Cao] Demo AI phải chạy chế độ `http`.** Mặc định `AI_PROVIDER_MODE=mock` chỉ khớp 8 món viết sẵn, về bản chất là luật cứng. Nếu demo bằng mock, thầy sẽ coi là "AI trang trí". Cần chuẩn bị API key (Google AI Studio miễn phí) và một kịch bản demo "AI lỗi → fallback" bằng cách tắt mạng hoặc đặt sai key.
3. **[Trung bình] Thư viện công thức dự phòng chỉ có 8 món** (`src/adapters/sql/seed.ts`). Khi AI lỗi, tỷ lệ "không có gợi ý" sẽ cao. Nên bổ sung lên khoảng 30–50 món Việt phổ biến.
4. **[Trung bình] Kho trống thì không gọi AI** (`ai-recipe-facade.ts`, trả `EMPTY_INVENTORY`). Ở chế độ "nấu với đồ có sẵn" như vậy là đúng. Ở chế độ lên thực đơn thì tủ lạnh trống lại chính là lúc cần gợi ý thực đơn kèm danh sách mua. Nên bỏ điều kiện này khi `allowMissingIngredients` bật.
5. **[Trung bình] Quy mô so với thời gian vấn đáp.** Nhiều mã nội bộ (H1–H5, Q1–Q7, BT-R0x, TX-0x, SQ-xx, V-QDxx) dày đặc trong cả tài liệu lẫn comment code. Nên thêm một bảng thuật ngữ mã ở đầu `Thiet_Ke_Chi_Tiet/.../README.md`. Mỗi thành viên phải tự giải thích được phần mình phụ trách, đặc biệt FEFO, idempotency và hậu kiểm AI.
6. **[Trung bình] Hai nguồn cho cùng nội dung thiết kế chi tiết:** bản hợp nhất 195 KB và bộ file theo module. Bản hợp nhất chưa được cập nhật theo các sửa đổi sau đó (ví dụ `member_account_id` so với `account_id`). Nên ghi ở đầu bản hợp nhất rằng nó "chỉ để in", hoặc sinh lại từ các file module. Sơ đồ PlantUML không hiển thị trên GitHub; đã có 40 file SVG trong `So_Do/svg/`, nên nhúng `![...](So_Do/svg/...svg)` ngay dưới mỗi khối PlantUML.
7. **[Thấp] File quá dài.** `api-client.ts` (2030 dòng, khoảng 190 dòng là alias `type XDto = X`), `ui-17-catalog-admin.ts` (2057 dòng), `recipe-validation-service.ts` (1281 dòng, có một object "rejected" lặp khoảng 10 lần). Nên tách nhỏ nếu còn thời gian. Không ảnh hưởng tính đúng.
8. **[Thấp] Rate limit AI lưu trong RAM** (khởi động lại thì reset) và chưa có cache. Chấp nhận được cho MVP, đã ghi là hạn chế trong SRS §6.8.3.
9. **[Thấp] Thư mục tài liệu trên máy bị lồng ba cấp** `Thiet_ke_chi_tiet_hop_nhat_de_xuat/Thiet_ke_chi_tiet_hop_nhat_de_xuat/...`, mỗi cấp một phiên bản khác nhau. Bản mới nhất (27/11) là bản đã có trong repo. Hãy xóa các bản cũ để tránh nộp nhầm.
10. **[Thấp] Bản .docx tuần 1 và bản .md của SRS đã lệch nhau.** Hãy chốt `.md` trong repo là bản gốc và xuất lại `.docx` từ đó.

## 4b. Rà lỗi lượt 2 (10/12/2026)

| # | Mức | Lỗi | Đã sửa |
|---|---|---|---|
| R1 | Cao | **Kế hoạch tuần tính cả ngày đã qua** (`shortage-calculator.ts`). Ví dụ: Thứ 5 bấm "tính nguyên liệu thiếu" cho kế hoạch Thứ 2–CN; bữa Thứ 2 đã nấu vẫn "giữ" 500 g gà trong kho, nên bữa Thứ 6 bị báo thiếu 500 g và hệ thống đề xuất mua thừa. Lô hết hạn hôm qua cũng vẫn được tính là còn cho bữa hôm qua. | Bỏ qua nhu cầu có ngày trước `businessDate`. Có unit test. Test DB-T13 dời bữa ăn sang 21/11 để vẫn kiểm đúng mục đích (preview cũ bị từ chối khi qua nửa đêm). |
| R2 | Trung bình | **Server crash giữa lượt quét nhắc hạn thì cả ngày đó mất nhắc:** dòng `reminder_run` kẹt ở `RUNNING` khiến catch-up lúc khởi động coi như đã chạy. | Lúc khởi động bỏ qua dòng `RUNNING` cũ (chạy một instance). Có unit test. |
| R3 | Trung bình | **Khởi động lại lúc 01:30 thì gửi nhắc hạn lúc nửa đêm** và làm mất lượt quét 08:00. | Catch-up chỉ quét khi đã quá 08:00; trước đó để lịch 08:00 tự chạy. Có unit test. |
| R4 | Thấp | **Hộp thoại "Đã mua" kẹt version cũ sau lỗi 409:** người khác vừa mua món khác là mọi lần thử lại đều 409. | Đóng hộp thoại, tải lại danh sách, hiện thông báo "danh sách vừa được người khác cập nhật". |
| R5 | Thấp | Chế độ lên thực đơn: tên thực phẩm do admin nhập có `@` hoặc chuỗi dạng UUID làm bộ kiểm ẩn danh ném lỗi 500 cho mọi yêu cầu. | Lọc các tên đó trước khi gửi. |
| R6 | Rất thấp | Câu lý do hiện "Dùng 200.00004 g" do FEFO làm tròn lên. | Kẹp theo lượng công thức cần. |
| R7 | Thấp (UX) | 27 chuỗi giao diện lộ mã tài liệu nội bộ ("(UI-14)", "(A23)", "[BT-R01]"). | Đã xóa khỏi chuỗi hiển thị. |
| R8 | Trung bình | Kho trống thì không gọi AI kể cả khi lên thực đơn. | Chỉ dừng sớm ở chế độ "nấu với đồ có sẵn". Có test. |

Còn lại, chưa sửa: hộp thoại xác nhận nuốt lỗi không phải lỗi API (`dom-safe.ts`); đơn vị hiển thị mã thô `piece`/`pack` thay vì "quả"/"gói" (nhãn lấy từ mã đơn vị phía server, nên sửa ở `pg-catalog-lookup.ts` cùng các test khớp chuỗi); nhãn "AI · Đã hậu kiểm" vẫn hiện khi đang chạy provider giả lập (`mock`).

## 4c. Kiểm thử UI/UX trên app thật (tài khoản demo `minh_anh`)

- **Desktop:** bố cục rõ, thẻ thống kê, bảng danh sách, tiến độ trực quan. Không có lỗi console. `lang="vi"`, mọi ô nhập đều có nhãn, không có nút chỉ có icon mà thiếu nhãn.
- **Luồng AI:** chạy đúng. Món nấu được ngay xếp trước, món cần mua thêm có cột "Cần bổ sung", có nút "Đưa vào kế hoạch". Nút "Đã nấu – Ghi đã dùng…" bị cắt chữ ở khổ 3 cột.
- **Điện thoại:** không thu nhỏ được cửa sổ trình duyệt để chụp; ứng dụng cũng chặn nhúng iframe (CSP `frame-ancestors 'none'`, đúng về bảo mật). Theo CSS: dưới 600px ẩn sidebar, có topbar và thanh điều hướng dưới, vùng chạm ≥ 44px, có `env(safe-area-inset-bottom)` cho iPhone có tai thỏ. Nên kiểm tra thêm trên máy thật.
- Trang Công thức: khung bộ lọc có khoảng trống lớn bên dưới ô tìm tên món. Route không tồn tại (ví dụ `#/recipes/suggest`) giữ nguyên trang cũ, không báo "không tìm thấy".

## 4d. Web hay app, PWA và thông báo đẩy

**Trước update:** web app (SPA TypeScript thuần, Express phục vụ cùng origin), giao diện responsive, nhưng chưa phải PWA (không manifest, không service worker, không icon cài đặt) và chưa có thông báo đẩy; nhắc hạn chỉ nằm trong hộp thư. **Sau update (mục 4e):** đã là PWA cài được và có Web Push cho cả iPhone lẫn Android.

**Điều kiện để thông báo đẩy về điện thoại:**

| | Android (Chrome, Edge, Samsung Internet) | iPhone/iPad (Safari) |
|---|---|---|
| Phiên bản | Hầu hết máy đang dùng | **iOS/iPadOS 16.4 trở lên** |
| Cài đặt | Không bắt buộc, nhận được cả khi chỉ mở bằng trình duyệt | **Bắt buộc "Thêm vào Màn hình chính"** (Share → Add to Home Screen) rồi mở app từ icon đó; mở trong tab Safari thì không có Push API |
| Manifest | Nên có | **Bắt buộc**, `display` là `standalone` hoặc `fullscreen` |
| Xin quyền | `Notification.requestPermission()` | Như Android, nhưng **phải gọi ngay trong một lần chạm của người dùng** (ví dụ bấm nút "Bật nhắc hạn"), không được tự bật khi tải trang |
| HTTPS | Bắt buộc (riêng `localhost` được miễn) | Bắt buộc |
| Khóa | VAPID (cặp khóa công khai/bí mật) | Cùng VAPID, không cần tài khoản Apple Developer |
| Lưu ý | Chế độ tiết kiệm pin có thể làm thông báo đến trễ | Không có push im lặng; mỗi push phải hiện thông báo. Mỗi web app trên màn hình chính có quyền riêng. Người dùng ở EU từng bị Apple tắt web app ở iOS 17.4 rồi bật lại. |

Điều bạn nhớ là đúng: **iPhone cần web app được cài ra màn hình chính, có manifest `display: standalone`, chạy HTTPS và quyền thông báo được xin từ một lần chạm.** Nếu đi theo hướng app native (Capacitor/React Native) thì iPhone lại cần tài khoản Apple Developer (99 USD/năm) cùng khóa APNs, còn Android cần Firebase Cloud Messaging.

## 4e. Update: PWA và Web Push (đã triển khai)

| Phần | Tệp | Ghi chú |
|---|---|---|
| Manifest, icon | `public/manifest.webmanifest`, `public/icons/*.png`, thẻ meta trong `public/index.html` | `display: standalone`, icon 192/512 (có bản maskable) và `apple-touch-icon` 180 cho iPhone |
| Service worker | `public/sw.js` | Chỉ xử lý `push` và `notificationclick`; cố ý không cache dữ liệu để không hiện tồn kho cũ |
| Bảng CSDL | `src/adapters/sql/migrations/003_push_subscription.sql` | `PUSH_SUBSCRIPTION`, endpoint duy nhất, xóa theo tài khoản (CASCADE) |
| API | `push-controller.ts` | P01 lấy khóa công khai, P02 đăng ký, P03 hủy ([API/push.md](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/push.md)) |
| Gửi | `adapters/push/web-push-gateway.ts` (thư viện `web-push`) | Mã hóa RFC 8291, ký VAPID; 404/410 thì xóa đăng ký; lỗi khác chỉ ghi log |
| Nối với nhắc hạn | `ExpiryReminderService` | Gửi **sau khi commit**; hộp thư vẫn là nguồn chính |
| Giao diện | `client/push-client.ts`, thẻ "Thông báo trên điện thoại" ở trang Thông báo | Hướng dẫn "Thêm vào Màn hình chính" khi mở bằng Safari trên iPhone; tự hủy đăng ký khi đăng xuất |

Bảo mật: máy chủ chỉ chấp nhận endpoint của dịch vụ đẩy thật (FCM, Apple, Mozilla, Windows), vì nếu nhận URL bất kỳ thì người dùng có thể khiến máy chủ gọi vào mạng nội bộ (SSRF). Khóa VAPID nằm trong `.env`, không commit. Thiếu khóa thì push tắt, ứng dụng vẫn chạy bình thường.

Đã kiểm: 17 test mới (12 unit cho danh sách host, 5 integration cho API, gửi sau commit, xóa khi 410, chống xóa đăng ký của người khác, chế độ tắt). Trên Chrome desktop qua `localhost`: service worker kích hoạt và điều khiển trang, manifest hợp lệ, thẻ hiển thị đúng, không lỗi console. **Chưa thử nhận push trên iPhone/Android thật**, vì cần HTTPS; cách thử ở [Tài liệu hệ thống §9](Tai_Lieu_He_Thong.md#9-pwa-và-thông-báo-đẩy).

## 5. Kết quả kiểm chứng

- `npm run typecheck`: sạch.
- `npm run test:unit`: 250/250 pass, gồm 2 test mới.
- `npm test`: toàn bộ unit + integration + E2E + blackbox + security, chạy trên PostgreSQL 16 trong Docker: **59/59 file, 434/434 test pass** (sau update PWA/Web Push).
- Kiểm tra liên kết tương đối trong `docs/`: 0 liên kết hỏng.
