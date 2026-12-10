# BÁO CÁO MÔ HÌNH HÓA YÊU CẦU
## Đề tài: Hệ thống đi chợ tiện lợi

**Phiên bản:** 2.1 — **Ngày lập:** 19/10/2026 — **Ngày chỉnh sửa:** 21/10/2026  
**Phạm vi báo cáo:** Chức năng cốt lõi và tính năng AI cơ bản (gợi ý món ăn từ nguyên liệu sẵn có) của một hệ thống web dùng chung cho người dùng gia đình và quản trị viên.  
**Nền tảng mục tiêu:** Hệ thống web truy cập bằng trình duyệt; người dùng gia đình và quản trị viên cùng sử dụng một nền tảng web, với giao diện và quyền hạn thay đổi theo vai trò. Không giả định ứng dụng di động bản địa.

**Hình thức:** Markdown; mọi sơ đồ được viết bằng mã PlantUML, không chèn ảnh.

## Quy ước nguồn và nhãn

| Nhãn | Ý nghĩa |
|---|---|
| **[ĐB]** | Yêu cầu có căn cứ trực tiếp trong `De_Bai.md` (dẫn chiếu theo mục, ví dụ [ĐB] §3.2). Đây là nguồn ưu tiên cao nhất. |
| **[GT-xx]** | Giả định mô hình hóa do người phân tích lựa chọn để làm rõ điểm đề bài chưa xác định; áp dụng nhất quán nhưng **không phải yêu cầu gốc**. |
| **[ĐX]** | Chỉ tiêu chất lượng đề xuất, cần xác nhận trong giai đoạn phân tích chi tiết. |

## Mục lục

1. Phần 1 — Khảo sát hệ thống tương tự
2. Phần 2 — Tổng quan về đề tài và đặc tả yêu cầu (SRS)
3. Phần 3 — Mô hình Use Case (tác nhân, ca sử dụng, quan hệ, sơ đồ)
4. Phần 4 — Đặc tả chi tiết 16 Use Case và kịch bản liên ca sử dụng
5. Phần 5 — Bảng chú giải thuật ngữ (Glossary)
6. Phần 6 — Đặc tả bổ sung (Supplementary Specification – FURPS+)
7. Phần 7 — Product Backlog và Kế hoạch Sprint

---

# PHẦN 1. KHẢO SÁT HỆ THỐNG TƯƠNG TỰ

## 1.1. Mục tiêu và phương pháp khảo sát

Mục tiêu của khảo sát là tìm hiểu các sản phẩm đang giải quyết bài toán gần với đề tài (đi chợ, quản lý tủ lạnh, lên thực đơn, gợi ý món ăn), từ đó rút ra bộ chức năng tham chiếu và xác định điểm khác biệt của giải pháp nhóm.

Phương pháp: nhóm đọc trang giới thiệu trên kho ứng dụng (App Store, Google Play), trang chủ sản phẩm và các bài đánh giá độc lập; ghi nhận chức năng theo bốn nhóm của đề bài (danh sách mua sắm, kho tủ lạnh, kế hoạch bữa ăn, gợi ý món ăn) cùng các khía cạnh cộng tác gia đình, AI và mô hình thu phí. Thời điểm khảo sát: tháng 10/2026. Thông tin giá và chức năng có thể thay đổi theo phiên bản; các nhận xét về hạn chế là đánh giá của nhóm dựa trên mô tả công bố, không phải kết quả kiểm thử chuyên sâu.

Ba sản phẩm được phân tích chi tiết là **AnyList**, **SuperCook** và **Samsung Food**, vì mỗi sản phẩm đại diện cho một hướng tiếp cận khác nhau: danh sách mua sắm dùng chung, tìm món theo nguyên liệu và nền tảng thực phẩm có AI. Ba sản phẩm khác (**NoWaste**, **Mealime**, **Cooky**) được tham khảo bổ sung.

## 1.2. Sản phẩm 1: AnyList

**Giới thiệu:** AnyList là ứng dụng danh sách mua sắm, quản lý công thức và lập kế hoạch bữa ăn. Bản miễn phí có các chức năng chia sẻ cốt lõi; bản trả phí (khoảng 9,99 USD/năm cho cá nhân hoặc 14,99 USD/năm cho hộ gia đình) bổ sung lịch thực đơn và nhiều tiện ích khác.

| Khía cạnh | Nội dung ghi nhận |
|---|---|
| **Danh sách mua sắm** | Chia sẻ danh sách với người thân; các thành viên thấy mặt hàng được đánh dấu theo thời gian thực khi người khác đang mua. Mặt hàng được xếp theo danh mục, có thể sắp thứ tự danh mục theo bố cục cửa hàng. |
| **Công thức** | Nhập công thức từ các trang web nấu ăn phổ biến; thêm nguyên liệu của công thức vào danh sách mua chỉ với một thao tác. |
| **Kế hoạch bữa ăn** | Lịch thực đơn theo tháng/danh sách (bản trả phí); thêm một phần hoặc toàn bộ nguyên liệu của các món sắp nấu vào danh sách mua. |
| **Tiện ích khác** | Nhập bằng giọng nói qua Siri, đồng bộ nhiều thiết bị, nhắc theo vị trí cửa hàng, ghi giá mặt hàng để theo dõi chi tiêu (bản trả phí). |
| **Điểm mạnh** | Trải nghiệm đi chợ phối hợp rất tốt; đồng bộ thời gian thực; liên kết chặt giữa công thức, thực đơn và danh sách mua. |
| **Hạn chế** | Theo mô tả công bố, không quản lý tồn kho tủ lạnh theo số lượng và hạn dùng, không nhắc hạn; không gợi ý món từ nguyên liệu đang có; không có AI; lịch thực đơn phải trả phí. |

## 1.3. Sản phẩm 2: SuperCook

**Giới thiệu:** SuperCook là công cụ tìm công thức theo nguyên liệu người dùng đang có, có bản web và ứng dụng di động. Chức năng chính miễn phí.

| Khía cạnh | Nội dung ghi nhận |
|---|---|
| **Kho nguyên liệu** | Người dùng dựng "pantry" từ danh mục hơn 2.000 nguyên liệu chia theo nhóm (rau quả, thịt…); có thể khai báo dầu ăn, gia vị. Hỗ trợ nhập bằng giọng nói và ô nhập tự gợi ý. |
| **Gợi ý món ăn** | Hiển thị các công thức nấu được ngay với nguyên liệu đang có, và các công thức chỉ thiếu một vài nguyên liệu. Khi bỏ một nguyên liệu khỏi kho, danh sách món được cập nhật lại. |
| **Lọc và tìm kiếm** | Lọc theo loại bữa (tráng miệng, đồ uống, bữa tối…), tìm theo tên món; có bộ lọc chế độ ăn nhưng theo một bài đánh giá chỉ có 6 lựa chọn. |
| **Nguồn công thức** | Tổng hợp công thức từ rất nhiều trang web nấu ăn (nhà phát triển công bố hàng triệu công thức, số liệu giữa các nguồn không thống nhất). |
| **Điểm mạnh** | Giải quyết trực tiếp câu hỏi "nấu gì với những gì đang có"; chỉ rõ món nào thiếu ít nguyên liệu; miễn phí. |
| **Hạn chế** | Kho chỉ ghi nhận có hoặc không có nguyên liệu, không quản lý số lượng, hạn dùng hay vị trí lưu trữ, vì vậy không biết món có thật sự đủ định lượng; bộ lọc dị ứng còn hạn chế; không có danh sách mua dùng chung cho gia đình và không có báo cáo lãng phí. |

## 1.4. Sản phẩm 3: Samsung Food

**Giới thiệu:** Samsung Food là nền tảng thực phẩm của Samsung gồm công thức, lập thực đơn và danh sách mua (miễn phí). Gói Samsung Food+ (khoảng 6,99 USD/tháng) bổ sung các tính năng AI và quản lý thực phẩm tự động.

| Khía cạnh | Nội dung ghi nhận |
|---|---|
| **Kho thực phẩm** | "Food List" lưu thực phẩm đang có. Gói Food+ cho phép thêm thực phẩm bằng cách chụp ảnh (Vision AI) kể cả khi không có tủ lạnh Samsung, và tự thêm thực phẩm đã mua vào Food List. |
| **Gợi ý và tìm món** | Tính năng "Search with Your Food List" ưu tiên công thức dùng nguyên liệu đã có; gợi ý ưu tiên thực phẩm gần hết hạn để giảm lãng phí (theo một bài đánh giá, hạn dùng phải tự nhập tay). |
| **Kế hoạch bữa ăn** | AI lập thực đơn từ Food List; thực đơn hướng dinh dưỡng, theo dõi calo và chất đa lượng, cho phép đặt mục tiêu sức khỏe cá nhân (Food+). |
| **Danh sách mua** | Có danh sách mua sắm và liên kết với công thức, thực đơn. |
| **Điểm mạnh** | Gần với đề tài nhất: kết hợp kho, gợi ý món, thực đơn và AI nhận diện ảnh; có định hướng giảm lãng phí. |
| **Hạn chế** | Phần lớn tính năng AI và quản lý kho nằm trong gói trả phí theo tháng; phụ thuộc kết nối Internet; hạn dùng nhập thủ công; theo đánh giá của nhóm, kho công thức chưa tập trung vào món Việt và đơn vị tính quen thuộc của người Việt; không công bố cơ chế kiểm soát việc AI đưa ra nguyên liệu không có thật. |

## 1.5. Các sản phẩm tham khảo bổ sung

| Sản phẩm | Chức năng nổi bật | Điểm tham khảo cho đề tài |
|---|---|---|
| **NoWaste** | Danh sách tồn kho riêng cho ngăn đông, ngăn mát và tủ khô; sắp xếp theo hạn dùng, tên, danh mục; thêm bằng mã vạch, hóa đơn hoặc ảnh; danh sách mua và thực đơn; đồng bộ nhiều thiết bị. Gói Pro khoảng 6,99 USD/năm. | Mô hình kho theo vị trí lưu trữ và sắp xếp theo hạn dùng; ý tưởng nhập bằng hóa đơn/ảnh cho phần bonus OCR. Trang giới thiệu không nêu rõ chức năng nhắc trước khi hết hạn. |
| **Mealime** | Bảng hỏi ban đầu về chế độ ăn (Classic, Flexitarian, Low Carb, Vegetarian, Paleo…), đánh dấu 12 loại dị ứng phổ biến để lọc công thức; danh sách mua sinh từ thực đơn, chia theo danh mục, cho bỏ những thứ đã có. | Cách thu thập ràng buộc người ăn (dị ứng, chế độ ăn) và sinh danh sách mua từ thực đơn. Chính Mealime khuyến cáo người dị ứng nặng tự kiểm tra lại, cho thấy cần lớp hậu kiểm chặt hơn. |
| **Cooky (Việt Nam)** | Ứng dụng chia sẻ công thức món Việt; danh sách nguyên liệu cần mua ("Shopping list"); tự điều chỉnh định lượng theo số phần ăn; từng mở rộng sang giao thực phẩm (Cooky Market). | Kho công thức món Việt và cách quy đổi định lượng theo khẩu phần; cho thấy nhu cầu bản địa hóa. Không quản lý tủ lạnh và hạn dùng. |

## 1.6. Bảng so sánh chức năng

*Ký hiệu: **Có** – có chức năng; **Một phần** – có nhưng hạn chế; **Trả phí** – chỉ có ở gói trả phí; **Không** – không ghi nhận trong mô tả công bố. Tên sản phẩm viết tắt: AL – AnyList; SC – SuperCook; SF – Samsung Food; NW – NoWaste; MI – Mealime; Nhóm – giải pháp của nhóm.*

| Chức năng | AL | SC | SF | NW | MI | Nhóm |
|---|---|---|---|---|---|---|
| Danh sách mua theo danh mục | Có | Không | Có | Có | Có | **Có** |
| Chia sẻ danh sách, đồng bộ thời gian thực | Có | Không | Một phần | Một phần | Không | **Có** |
| Phân công mua cho từng thành viên | Không | Không | Không | Không | Không | **Có** |
| Kho thực phẩm có số lượng, hạn dùng, vị trí | Không | Một phần | Trả phí | Có | Không | **Có** |
| Nhắc trước khi thực phẩm hết hạn | Không | Không | Một phần | Không rõ | Không | **Có (trước 3 ngày)** |
| Mua xong tự nhập vào kho | Không | Không | Trả phí | Không | Không | **Có** |
| Gợi ý món từ nguyên liệu đang có | Không | Có | Trả phí | Không | Không | **Có** |
| Đối chiếu định lượng, liệt kê nguyên liệu còn thiếu | Không | Một phần | Một phần | Không | Không | **Có** |
| Lọc theo dị ứng, khẩu vị | Không | Một phần | Có | Không | Có | **Có** |
| Lập thực đơn ngày/tuần | Trả phí | Không | Có | Có | Có | **Có** |
| Thực đơn thiếu nguyên liệu tự sinh danh sách mua | Có | Không | Có | Không | Có | **Có** |
| AI sinh gợi ý món | Không | Không | Trả phí | Một phần | Không | **Có** |
| Kiểm soát AI không "bịa" nguyên liệu | – | – | Không công bố | – | – | **Có (hậu kiểm bắt buộc)** |
| Báo cáo lãng phí do hết hạn | Không | Không | Không | Không | Không | **Có** |
| Nhận diện hóa đơn/ảnh thực phẩm | Không | Không | Trả phí | Có | Không | **Bonus** |
| Giao diện, món ăn và đơn vị tiếng Việt | Không | Không | Không | Không | Không | **Có** |

## 1.7. Chức năng tham chiếu rút ra

| Chức năng tham chiếu | Học từ sản phẩm | Áp dụng vào yêu cầu |
|---|---|---|
| Danh sách dùng chung, thấy mặt hàng được đánh dấu theo thời gian thực | AnyList | FR-03, FR-04, NFR-01 |
| Sắp xếp mặt hàng theo danh mục để đi chợ nhanh | AnyList, Mealime | FR-02 |
| Kho theo vị trí lưu trữ, sắp xếp và lọc theo hạn dùng | NoWaste | FR-06, FR-07 |
| Hiển thị món nấu được ngay và món chỉ thiếu ít nguyên liệu | SuperCook | FR-16, FR-17 |
| Ưu tiên nguyên liệu sắp hết hạn khi gợi ý | Samsung Food | FR-17, BR-07 |
| Tự đưa thực phẩm đã mua vào kho | Samsung Food | FR-05, BR-03 |
| Thu thập dị ứng/chế độ ăn từ đầu và lọc công thức | Mealime | FR-17, FR-26 |
| Sinh danh sách mua từ thực đơn, bỏ những thứ đã có | Mealime, AnyList | FR-13, BR-06 |
| Quy đổi định lượng theo số phần ăn | Cooky | FR-14 |
| Nhập thực phẩm bằng ảnh/hóa đơn | Samsung Food, NoWaste | Bonus (ngoài phạm vi giai đoạn này) |

## 1.8. Điểm khác biệt của giải pháp nhóm

1. **Khép kín vòng đời thực phẩm trong một ứng dụng:** lập danh sách → đi chợ → xác nhận mua và tự nhập kho theo lô (có hạn dùng, vị trí) → nhắc hạn trước 3 ngày → gợi ý món → ghi nhận sử dụng, tự trừ tồn → báo cáo lãng phí. Các sản phẩm khảo sát thường chỉ mạnh ở một hoặc hai khâu.
2. **AI gợi ý có hậu kiểm bắt buộc:** mọi món do AI đưa ra đều được đối chiếu với kho thực theo tên, định lượng và hạn dùng. Nguyên liệu không có trong kho chỉ được xếp vào "cần bổ sung", không được coi là đang có. Món vi phạm dị ứng bị loại hẳn. Khi AI lỗi, hệ thống dùng thư viện công thức nội bộ với cùng bộ kiểm tra.
3. **Cộng tác gia đình có phân công:** ngoài chia sẻ danh sách, hệ thống cho giao từng mặt hàng cho từng thành viên và đồng bộ trạng thái mua theo thời gian thực.
4. **Báo cáo lãng phí tách biệt:** phân biệt rõ "đã sử dụng" và "loại bỏ do hết hạn", nhờ đó đo được lượng thực phẩm bị lãng phí.
5. **Bản địa hóa và chi phí:** giao diện, danh mục thực phẩm, đơn vị tính và công thức tiếng Việt; các chức năng cốt lõi gồm cả gợi ý AI không bị khóa sau gói trả phí.

## 1.9. Nguồn tham khảo khảo sát

Truy cập ngày 20/10/2026:
1. AnyList: Grocery Shopping List – App Store: https://apps.apple.com/app/522167641
2. AnyList – AlternativeTo: https://alternativeto.net/software/anylist/about
3. SuperCook Recipe By Ingredient – App Store: https://apps.apple.com/us/app/-/id1477747816
4. Supercook – AlternativeTo: https://alternativeto.net/software/supercook/about/
5. Samsung Food: Meal Planner – App Store: https://apps.apple.com/us/app/-/id1133637674
6. Samsung upgrades its Samsung Food app with new AI features – EFTM: https://eftm.com/2024/09/samsung-upgrades-its-samsung-food-app-with-new-ai-features-and-recommendations-253440
7. NoWaste: Food Inventory List – App Store: https://apps.apple.com/us/app/-/id926211004
8. Mealime Meal Plans & Recipes – App Store: https://apps.apple.com/app/id1079999103
9. Mealime app review – Paste Magazine: https://www.pastemagazine.com/tech/app/mealime-app-review-ios-healthy-eats
10. Cooky – ứng dụng chia sẻ công thức nấu ăn – Sforum CellphoneS: https://cellphones.com.vn/sforum/cooky-ung-dung-chia-se-cong-thuc-nau-an-ngon-hang-dau-viet-nam

---

# PHẦN 2. TỔNG QUAN VỀ ĐỀ TÀI VÀ ĐẶC TẢ YÊU CẦU (SRS)

## 2.1. Mô tả bài toán (Problem Statement)

| Thành phần | Nội dung |
|---|---|
| **Vấn đề** | Việc lập danh sách đi chợ, theo dõi thực phẩm trong tủ lạnh và lên thực đơn thường được ghi chép rời rạc (giấy, tin nhắn, trí nhớ). Hệ quả là gia đình mua trùng hoặc thiếu, không biết thực phẩm nào sắp hết hạn, khó tận dụng nguyên liệu còn lại, thực phẩm bị bỏ đi do hết hạn và các thành viên khó phối hợp khi đi chợ. |
| **Đối tượng bị ảnh hưởng** | Người nội trợ, các thành viên trong gia đình cùng tham gia mua sắm/nấu ăn, và quản trị viên vận hành hệ thống. |
| **Tác động** | Lãng phí tiền và thực phẩm; bữa ăn thiếu kế hoạch, khó bảo đảm dinh dưỡng hợp lý; mất thời gian trao đổi khi đi chợ. |
| **Giải pháp đề xuất** | Một hệ thống web thống nhất, truy cập bằng trình duyệt, cho phép: lập và chia sẻ danh sách mua sắm theo ngày/tuần; cập nhật trạng thái mua theo thời gian thực; tự động đưa thực phẩm đã mua vào kho tủ lạnh; theo dõi và nhắc hạn sử dụng trước 3 ngày; lên kế hoạch bữa ăn; gợi ý món ăn bằng AI từ nguyên liệu thực có và ràng buộc khẩu vị/dị ứng/dinh dưỡng; thống kê mua sắm, tiêu thụ, lãng phí; quản trị tài khoản và dữ liệu danh mục. [ĐB] §1, §3 |
| **Giá trị mang lại** | Tiêu dùng hiệu quả, giảm lãng phí thực phẩm, hỗ trợ dinh dưỡng hợp lý và phối hợp thuận tiện trong gia đình. [ĐB] §1 |

**Phát biểu ngắn gọn:** *Hệ thống đi chợ tiện lợi giúp người nội trợ và gia đình lập kế hoạch mua sắm, quản lý thực phẩm trong tủ lạnh và lên thực đơn hằng ngày, từ đó sử dụng thực phẩm hiệu quả và giảm lãng phí.*

### 2.1.0. Định hướng sản phẩm web

Hệ thống được mô hình hóa là **một hệ thống web thống nhất**, truy cập bằng trình duyệt trên máy tính, máy tính bảng hoặc màn hình di động. Người nội trợ, thành viên gia đình và quản trị viên không sử dụng các sản phẩm độc lập; họ truy cập cùng hệ thống web và được cung cấp các chức năng, dữ liệu và giao diện phù hợp với vai trò cùng phạm vi quyền.

- **Phía người dùng gia đình:** giao diện web cho đăng ký/đăng nhập, hồ sơ, nhóm, danh sách mua sắm, kho thực phẩm, kế hoạch bữa ăn, công thức, gợi ý AI và báo cáo.
- **Phía quản trị:** giao diện web theo quyền quản trị cho dữ liệu nền, nội dung, tài khoản và giám sát. Đây là vùng chức năng của cùng hệ thống web, không phải một hệ thống bên ngoài hoặc một ứng dụng riêng.
- **Tương tác nền:** Reminder Scheduler, Notification Inbox, AI Facade, Repository, đồng bộ và ghi log là các thành phần bên trong máy chủ/dịch vụ của hệ thống. Người dùng không cần duy trì một trang web đang mở để tác vụ nền chạy; khi truy cập lại, họ xem kết quả qua trung tâm thông báo web.
- **Ngoài phạm vi nền tảng:** không đặc tả ứng dụng Android/iOS bản địa, ứng dụng desktop cài đặt riêng hoặc cổng quản trị độc lập.

### 2.1.1. Ranh giới và phạm vi

- **Trong phạm vi:** quản lý danh sách mua sắm; quản lý thực phẩm trong tủ lạnh (kho thực phẩm); nhắc hạn sử dụng; lên kế hoạch bữa ăn; công thức, yêu thích, món phổ biến; gợi ý món ăn bằng AI cơ bản; nhóm gia đình và phân công; báo cáo – thống kê; quản trị. Bổ sung đăng ký/đăng nhập/đăng xuất ở mức tối thiểu theo GT-01.
- **Mở rộng (bonus) – ngoài phạm vi đặc tả chính:** nhận diện hóa đơn/ảnh thực phẩm (OCR/vision) để tự thêm vào kho; dự đoán mức tiêu thụ để nhắc mua sớm. [ĐB] *Tính năng AI mở rộng*
- **Ngoài phạm vi:** đặt hàng trực tuyến với siêu thị, thanh toán, giao hàng, hoàn tiền; phân tích dinh dưỡng định lượng dựa trên cơ sở dữ liệu dinh dưỡng chuyên dụng.
- **Ranh giới hệ thống:** giao diện người dùng, xử lý nghiệp vụ, lưu trữ dữ liệu, cơ chế lập lịch nhắc hạn và hộp thông báo trong ứng dụng đều nằm **bên trong** hệ thống. Dịch vụ AI/LLM là hệ thống bên ngoài.

### 2.1.2. Bên liên quan

| Bên liên quan | Nhu cầu chính | Dấu hiệu đáp ứng |
|---|---|---|
| Người nội trợ | Lập danh sách mua, quản lý tủ lạnh, tìm công thức, lên thực đơn | Chu trình *danh sách → mua → kho → sử dụng* liên thông, không nhập/trừ trùng |
| Thành viên gia đình | Tạo nhóm, chia sẻ danh sách, nhận phân công | Thấy đúng danh sách được chia sẻ và trạng thái mua mới nhất |
| Quản trị viên | Quản lý tài khoản, danh mục, công thức, kiểm soát nội dung, theo dõi hiệu suất | Có công cụ quản trị, kiểm tra hợp lệ và nhật ký theo dõi |
| Nhóm phát triển/giảng viên | Phạm vi khả thi, mô hình nhất quán, AI có kiểm soát | Mọi yêu cầu cốt lõi được truy vết tới UC hoặc cơ chế nội bộ; đầu ra AI được kiểm tra với nguyên liệu thực |

## 2.2. Phân loại yêu cầu sơ bộ

### 2.2.1. Yêu cầu chức năng (Functional Requirements)

| Mã | Nhóm | Yêu cầu | Căn cứ | Ưu tiên |
|---|---|---|---|---|
| FR-01 | Danh sách mua sắm | Tạo danh sách mua sắm theo ngày hoặc tuần; thêm mặt hàng, số lượng, đơn vị. | [ĐB] §3.1, §4.1(1) | Must |
| FR-02 | Danh sách mua sắm | Phân loại mặt hàng theo danh mục thực phẩm (rau củ, thịt cá, đồ khô, gia vị…). | [ĐB] §3.1 | Should |
| FR-03 | Danh sách mua sắm | Chia sẻ danh sách cho thành viên nhóm gia đình và phân công nhiệm vụ mua. | [ĐB] §1, §3.1, §4.1(2) | Must |
| FR-04 | Danh sách mua sắm | Cập nhật trạng thái từng mặt hàng; đồng bộ theo thời gian thực cho các thành viên. | [ĐB] §3.1, §4.1(3) | Should |
| FR-05 | Danh sách mua sắm | Sau khi mua, tự động cập nhật thực phẩm vào kho tủ lạnh. | [ĐB] §4.1(4) | Must |
| FR-06 | Kho thực phẩm | Nhập thực phẩm với tên, số lượng, ngày hết hạn, vị trí lưu trữ; xem, sửa, xóa. | [ĐB] §3.2, §4.2(1) | Must |
| FR-07 | Kho thực phẩm | Tìm kiếm thực phẩm theo tên hoặc danh mục. | [ĐB] §3.2 | Should |
| FR-08 | Kho thực phẩm | Theo dõi hạn sử dụng; gửi nhắc nhở khi thực phẩm còn 3 ngày đến hạn. | [ĐB] §3.2, §4.2(2) | Must |
| FR-09 | Kho thực phẩm | Phân loại thực phẩm theo nhóm và đề xuất cách bảo quản. | [ĐB] §3.2 | Could |
| FR-10 | Kho thực phẩm | Cập nhật lượng đã sử dụng khi chế biến; tự động điều chỉnh tồn kho. | [ĐB] §4.2(3–4), §4.3(4) | Must |
| FR-11 | Kế hoạch bữa ăn | Tạo, xem, tùy chỉnh thực đơn theo ngày hoặc tuần. | [ĐB] §3.3, §4.4(1,3) | Must |
| FR-12 | Kế hoạch bữa ăn | Đề xuất bữa ăn dựa trên thực phẩm hiện có. | [ĐB] §3.3, §4.4(2) | Should |
| FR-13 | Kế hoạch bữa ăn | Tự động tạo danh sách mua sắm khi thực đơn thiếu nguyên liệu. | [ĐB] §4.4(4) | Should |
| FR-14 | Công thức & gợi ý | Cung cấp công thức nấu ăn kèm hướng dẫn chế biến. | [ĐB] §3.3, §4.3(3) | Must |
| FR-15 | Công thức & gợi ý | Lưu công thức yêu thích; đánh dấu món ăn phổ biến. | [ĐB] §3.3 | Could |
| FR-16 | Công thức & gợi ý | Tìm kiếm món ăn theo nguyên liệu sẵn có. | [ĐB] §3.4 | Should |
| FR-17 | Công thức & gợi ý (AI) | Gợi ý món ăn từ thực phẩm còn lại và ràng buộc khẩu vị, dị ứng, dinh dưỡng; liệt kê nguyên liệu cần bổ sung. | [ĐB] §3.4, §4.3, *AI cơ bản* | Must |
| FR-18 | Báo cáo | Thống kê thực phẩm đã mua theo thời gian. | [ĐB] §3.5 | Should |
| FR-19 | Báo cáo | Phân tích xu hướng tiêu thụ trong gia đình. | [ĐB] §3.5 | Could |
| FR-20 | Báo cáo | Báo cáo số lượng thực phẩm bị lãng phí do hết hạn. | [ĐB] §3.5 | Should |
| FR-21 | Nhóm gia đình | Tạo nhóm, mời và quản lý thành viên. | [ĐB] §2 | Must |
| FR-22 | Quản trị | Quản lý tài khoản người dùng: tạo, chỉnh sửa, xóa (vô hiệu hóa). | [ĐB] §2 | Must |
| FR-23 | Quản trị | Quản lý danh mục loại thực phẩm, đơn vị tính, công thức nấu ăn. | [ĐB] §2, *Dữ liệu* | Must |
| FR-24 | Quản trị | Kiểm soát nội dung người dùng nhập để bảo đảm chính xác, hợp lệ. | [ĐB] §2 | Should |
| FR-25 | Quản trị | Theo dõi và tối ưu hiệu suất hệ thống. | [ĐB] §2 | Could |
| FR-26 | Tài khoản | Đăng ký, đăng nhập, đăng xuất, quản lý hồ sơ (kèm khẩu vị, dị ứng, ràng buộc dinh dưỡng). | [GT-01], [GT-15] – chức năng nền hỗ trợ phân quyền, chia sẻ và AI | Must |
| FR-27 | Thông báo | Gửi nhắc hạn sử dụng thành thông báo đẩy về điện thoại/máy tính khi người dùng bật trên thiết bị (PWA Web Push); hộp thư trong ứng dụng vẫn là nguồn chính. Bổ sung 10/12/2026. | [ĐB] §3.2 (nhắc hạn); [ĐX] | Could |

### 2.2.2. Yêu cầu phi chức năng (Non-functional Requirements)

| Mã | Loại | Yêu cầu | Căn cứ | Ưu tiên |
|---|---|---|---|---|
| NFR-01 | Tính thời gian thực | Trạng thái mua sắm được đồng bộ tới các thành viên khi có cập nhật. | [ĐB] §3.1 | Should |
| NFR-02 | Độ tin cậy | Nhắc hạn đúng mốc 3 ngày, không bỏ sót, không gửi trùng. | [ĐB] §3.2; [GT-07] | Must |
| NFR-03 | Tính đúng đắn dữ liệu | Danh mục thực phẩm và đơn vị tính được chuẩn hóa; nội dung người dùng nhập được kiểm soát. | [ĐB] §2, *Dữ liệu* | Must |
| NFR-04 | Kiểm soát đầu ra AI | Gợi ý phải bám sát nguyên liệu thực có, không "bịa" nguyên liệu; đánh giá định tính theo tiêu chí khả thi, phù hợp ràng buộc, giảm lãng phí. | [ĐB] *AI cơ bản*, *Lưu ý khả thi* | Must |
| NFR-05 | Hiệu suất | Hệ thống được theo dõi và tối ưu hiệu suất. Chỉ tiêu số cụ thể ở Phần 6 là [ĐX]. | [ĐB] §2 | Could |
| NFR-06 | Bảo mật & riêng tư | Phân quyền theo phạm vi cá nhân/nhóm; bảo vệ thông tin dị ứng, sức khỏe. | [GT-02], [GT-15]; [ĐX] | Must |
| NFR-07 | Khả dụng | Giao diện web dễ học, phản hồi tốt và thích ứng với máy tính, máy tính bảng và màn hình di động; hỗ trợ người nội trợ thao tác nhanh khi đang đi chợ. | [ĐX] | Should |
| NFR-08 | Bảo mật tài khoản | Mật khẩu chỉ lưu dạng băm (Argon2id), không lưu hay ghi log mật khẩu rõ; phân quyền theo vai trò (Người dùng/Quản trị viên) và theo phạm vi dữ liệu cá nhân/nhóm; chỉ thu thập dữ liệu cá nhân tối thiểu. | Yêu cầu chung học phần; FN-01 | Must |
| NFR-09 | Chịu lỗi AI | Khi dịch vụ AI lỗi, quá 10 giây hoặc hết hạn mức, hệ thống chuyển sang gợi ý từ thư viện công thức nội bộ (qua cùng bộ hậu kiểm) và gắn nhãn "Chế độ dự phòng"; các chức năng khác không bị ảnh hưởng. | Yêu cầu chung học phần; GT-10, RL-04, PF-03 | Must |

### 2.2.3. Ràng buộc thiết kế và định hướng kỹ thuật

| Mã | Nội dung | Căn cứ |
|---|---|---|
| DC-01 | Kiến trúc phân lớp (trình bày – nghiệp vụ – truy cập dữ liệu). | [ĐB] *Gợi ý kỹ thuật* |
| DC-02 | Mẫu Repository cho kho thực phẩm. | [ĐB] *Gợi ý kỹ thuật* |
| DC-03 | Mẫu Facade bao bọc dịch vụ gợi ý AI. | [ĐB] *Gợi ý kỹ thuật* |
| DC-04 | Hàng đợi/bộ lập lịch cho cảnh báo hạn dùng. | [ĐB] *Gợi ý kỹ thuật* |
| DC-05 | Có thể dùng LLM để sinh gợi ý công thức; bắt buộc chuẩn hóa danh mục/đơn vị. | [ĐB] *Dữ liệu* |

> Các mục DC là "gợi ý kỹ thuật" của đề bài; báo cáo lựa chọn áp dụng chúng làm ràng buộc thiết kế.

### 2.2.4. Phân tầng tính năng AI

| Tầng | Tính năng | Trạng thái trong báo cáo |
|---|---|---|
| AI cơ bản (bắt buộc) | Gợi ý món ăn từ nguyên liệu sẵn có + ràng buộc người dùng; liệt kê nguyên liệu cần bổ sung; đánh giá định tính bằng tập ví dụ. | Được mô hình hóa đầy đủ (UC-11). |
| AI mở rộng (bonus) | OCR/vision hóa đơn, ảnh thực phẩm; dự đoán mức tiêu thụ. | Chỉ ghi nhận là hướng mở rộng (mục 6.8), không có Use Case trong phạm vi chính. |

### 2.2.5. Quy tắc nghiệp vụ

| Mã | Quy tắc | Căn cứ |
|---|---|---|
| BR-01 | Mọi thao tác đọc/ghi dữ liệu cá nhân hoặc nhóm đều kiểm tra quyền tại thời điểm thực hiện. | [GT-02], [GT-03] |
| BR-02 | Số lượng, khẩu phần phải dương; tồn kho không âm; đơn vị phải thuộc danh mục chuẩn, chỉ quy đổi khi có tỷ lệ hợp lệ. | [ĐB] *Dữ liệu*; [GT-06] |
| BR-03 | Xác nhận đã mua một mặt hàng ⇒ hệ thống tự tạo lô thực phẩm trong kho **đúng một lần**; người dùng xác nhận lượng mua và thông tin nhập kho trong UC-06; nếu nhập kho lỗi thì không ghi nhận trạng thái đã mua. Đây là một lần xác nhận nghiệp vụ, không có bước nhập lại thủ công sau khi mua thành công. | [ĐB] §4.1(4); [GT-05] |
| BR-04 | Nhắc hạn sử dụng khi 0 ≤ số ngày còn lại ≤ 3; lô đã quá hạn chỉ hiển thị trạng thái Đã hết hạn, không tự ghi nhận lãng phí; mỗi lô chỉ nhắc một lần cho mỗi giá trị hạn dùng; nhắc hạn không làm thay đổi số lượng. | [ĐB] §3.2; [GT-07] |
| BR-05 | Xem công thức, nhận gợi ý, lập thực đơn **không** trừ tồn kho; chỉ xác nhận biến động sử dụng, loại bỏ hoặc điều chỉnh nhập sai mới làm thay đổi tồn; các nguyên nhân được ghi riêng. | [ĐB] §4.2(3–4), §4.3(4); [GT-08] |
| BR-06 | Lượng thiếu = max(0, nhu cầu đã quy đổi − tồn kho khả dụng); mỗi lượng tồn chỉ được phân bổ một lần trong cùng một kế hoạch. | [ĐB] §4.4(4); [GT-09] |
| BR-07 | Kết quả AI phải được kiểm tra trước khi hiển thị: nguyên liệu không có trong kho được xếp vào "cần bổ sung"; món vi phạm dị ứng/ràng buộc cứng bị loại. | [ĐB] *AI cơ bản*, *Lưu ý khả thi*; [GT-10] |
| BR-08 | "Đã sử dụng" và "Loại bỏ do hết hạn" là hai loại sự kiện khác nhau; báo cáo lãng phí chỉ tính sự kiện loại bỏ do hết hạn. | [ĐB] §3.5; [GT-08] |
| BR-09 | Danh mục, đơn vị, công thức đã được tham chiếu chỉ được ngừng sử dụng (ẩn), không xóa vật lý. | [ĐB] §2; [GT-12], [GT-18] |
| BR-10 | Chỉ chia sẻ/phân công cho thành viên đang hoạt động của cùng nhóm; lời mời chỉ cấp quyền sau khi được chấp nhận. | [ĐB] §2, §3.1; [GT-03] |
| BR-11 | Tạo danh sách từ nguyên liệu thiếu không sinh dòng trùng khi thực hiện lại và không sửa các dòng đã mua. | [ĐB] §4.4(4); [GT-09], [GT-14] |
| BR-12 | Cập nhật đồng thời được kiểm soát bằng phiên bản dữ liệu; phát hiện xung đột thì yêu cầu tải lại, không ghi đè âm thầm. | [ĐB] §3.1; [GT-14] |

### 2.2.6. Phân loại ưu tiên MoSCoW

Mức ưu tiên được gán cho từng yêu cầu ở cột "Ưu tiên" của mục 2.2.1 và 2.2.2 theo quy ước MoSCoW:

| Mức | Ý nghĩa | Yêu cầu |
|---|---|---|
| **Must (bắt buộc)** | Thiếu thì sản phẩm không đáp ứng đề bài; phải có trong bản phát hành đầu tiên. | FR-01, FR-03, FR-05, FR-06, FR-08, FR-10, FR-11, FR-14, FR-17, FR-21, FR-22, FR-23, FR-26; NFR-02, NFR-03, NFR-04, NFR-06, NFR-08, NFR-09 |
| **Should (nên có)** | Quan trọng, làm tăng rõ giá trị sử dụng nhưng có thể dời sang lần lặp sau nếu thiếu thời gian. | FR-02, FR-04, FR-07, FR-12, FR-13, FR-16, FR-18, FR-20, FR-24; NFR-01, NFR-07 |
| **Could (có thể có)** | Bổ sung trải nghiệm; làm khi còn nguồn lực. | FR-09, FR-15, FR-19, FR-25; NFR-05 |
| **Won't (chưa làm ở giai đoạn này)** | Ghi nhận để mở rộng, không thực hiện trong phạm vi hiện tại. | W-01 đến W-04 dưới đây |

| Mã | Nội dung không làm ở giai đoạn này | Lý do |
|---|---|---|
| W-01 | Nhận diện hóa đơn/ảnh thực phẩm (OCR/vision) để tự thêm vào kho. | Đề bài xếp ở mức bonus. |
| W-02 | Dự đoán mức tiêu thụ để nhắc mua sớm. | Đề bài xếp ở mức bonus; cần dữ liệu lịch sử đủ dài. |
| W-03 | Tính toán dinh dưỡng định lượng (calo, chất đa lượng). | Cần nguồn dữ liệu dinh dưỡng tham chiếu được xác thực. |
| W-04 | Đặt hàng, thanh toán trực tuyến, kết nối siêu thị. | Ngoài phạm vi đề bài. |

*Nguyên tắc gán:* các chức năng tạo thành vòng nghiệp vụ chính của đề bài (lập danh sách → mua → nhập kho → nhắc hạn → gợi ý AI → sử dụng) và phần quản trị dữ liệu nền là **Must**. Các chức năng phân tích, tiện ích là **Should/Could**.

## 2.3. Giả định mô hình hóa

| Mã | Giả định (không phải yêu cầu gốc) |
|---|---|
| GT-01 | Có cơ chế đăng ký/đăng nhập/đăng xuất tối thiểu. Người chưa đăng nhập chỉ dùng được UC-01 và luồng đăng nhập của UC-02. Đăng ký tự phục vụ không tạo được tài khoản quản trị; hệ thống có đúng một tài khoản Quản trị viên như đề bài. |
| GT-02 | Dữ liệu (danh sách, kho, kế hoạch) thuộc đúng một **phạm vi**: cá nhân hoặc một nhóm gia đình. Một người dùng có thể tham gia nhiều nhóm và chọn phạm vi làm việc hiện tại. |
| GT-03 | Mỗi nhóm có một **trưởng nhóm** (ban đầu là người tạo) quản lý lời mời và thành viên. Thành viên được xem/cập nhật dữ liệu nhóm. Trưởng nhóm là quyền trong nhóm, không phải tác nhân riêng. Nhóm đang hoạt động phải có trưởng nhóm. Nếu trưởng nhóm là thành viên duy nhất và xác nhận rời, ngừng hoạt động nhóm, giữ lịch sử và thu hồi quyền; nếu còn thành viên khác thì phải chuyển quyền trước khi rời. |
| GT-04 | Danh sách mua sắm có trạng thái *Đang lập → Đang mua → Hoàn tất*; mỗi mặt hàng có trạng thái *Chưa mua / Đã mua*. Mua thiếu được ghi lượng thực mua, phần còn lại vẫn *Chưa mua*. |
| GT-05 | Khi xác nhận đã mua, người dùng cung cấp lượng thực mua; hạn sử dụng và vị trí lưu trữ phải được người dùng xác nhận trước khi lưu; giá trị gợi ý theo danh mục chỉ là tham khảo, không tự coi là hạn dùng thực tế. Việc nhập kho là tự động, gắn với mã giao dịch mua để chống nhập trùng. |
| GT-06 | Kho quản lý theo **lô** (mỗi lần nhập là một lô có hạn dùng, vị trí riêng). Không tự gộp lô cùng tên. Chỉ quy đổi đơn vị cùng loại đại lượng (g↔kg, ml↔l); không tự quy đổi "quả/bó/gói" sang khối lượng. |
| GT-07 | Ngày tính theo múi giờ Asia/Ho_Chi_Minh. Cơ chế nội bộ INT-01 quét hằng ngày (đề xuất ban đầu 08:00; bản thử cấu hình mặc định 17:00 qua `REMINDER_CRON` theo `[BT-R04]`) và kiểm tra ngay khi thêm/sửa hạn dùng; lô nhập vào khi đã ở trong cửa sổ 3 ngày được nhắc ngay. Thực phẩm quá hạn không tự bị xóa. |
| GT-08 | Giảm tồn có nguyên nhân: *sử dụng*, *loại bỏ do hết hạn*, *loại bỏ lý do khác*, *điều chỉnh do nhập sai*. Chỉ nguyên nhân *loại bỏ do hết hạn* được tính vào báo cáo lãng phí. |
| GT-09 | Công thức có số khẩu phần và định lượng nguyên liệu. Khi tính nguyên liệu thiếu, không tính lô sẽ hết hạn trước ngày dự kiến nấu. Lập thực đơn không giữ chỗ hay trừ kho. |
| GT-10 | Gợi ý AI được gửi qua AI Facade tới dịch vụ AI/LLM bên ngoài; nếu dịch vụ lỗi, hệ thống dùng phương án dự phòng là tìm kiếm công thức theo nguyên liệu (UC-10). |
| GT-11 | "Yêu thích" là cờ cá nhân. "Món phổ biến" là cờ do người dùng đánh dấu trong phạm vi cá nhân/nhóm để chỉ món gia đình hay nấu, không phải xếp hạng toàn hệ thống. |
| GT-12 | Lịch sử mua, sử dụng, loại bỏ không bị xóa dây chuyền khi ẩn danh mục hoặc vô hiệu hóa tài khoản; báo cáo tổng hợp theo đơn vị chuẩn. |
| GT-13 | "Tối ưu hiệu suất" của Quản trị viên là theo dõi chỉ số, cảnh báo và ghi nhận hành động xử lý; không bao gồm tự động điều chỉnh hạ tầng. |
| GT-14 | Đồng bộ thời gian thực được phát sau khi lưu thành công; mỗi bản ghi có số phiên bản để phát hiện xung đột. |
| GT-15 | Kênh thông báo cơ sở là trung tâm thông báo trên giao diện web, có thể truy cập sau khi người dùng đăng nhập bằng trình duyệt. Hồ sơ khẩu vị/dị ứng/dinh dưỡng thuộc từng cá nhân; khi gợi ý cho nhóm, người dùng chọn những người ăn để áp dụng ràng buộc của họ. |
| GT-16 | Kế hoạch bữa ăn có trạng thái *Nháp → Đã xác nhận* (căn cứ bước "xác nhận hoặc tùy chỉnh" [ĐB] §4.4(3)). Kế hoạch đã xác nhận vẫn được chỉnh sửa; sau chỉnh sửa, bảng nguyên liệu thiếu được tính lại; người dùng xác nhận tạo/cập nhật danh sách qua UC-09. Việc sinh danh sách sau xác nhận là tự động, không nhập lại nguyên liệu. |
| GT-17 | Trạng thái lô thực phẩm: *Còn hạn*, *Sắp hết hạn* (còn 0–3 ngày), *Đã hết hạn* — tính theo ngày lịch; hai trạng thái kết thúc là *Đã dùng hết* (số lượng về 0 do sử dụng) và *Đã loại bỏ*. |
| GT-18 | Danh mục thực phẩm, đơn vị tính, công thức thư viện có trạng thái *Đang sử dụng / Ngừng sử dụng* và do Quản trị viên quản lý. Công thức do AI sinh chỉ được lưu dưới dạng công thức cá nhân khi người dùng chọn lưu. |
| GT-19 | Nội dung người dùng nhập (tên thực phẩm ngoài danh mục, đơn vị lạ, công thức cá nhân, tên nhóm, ghi chú) bị hệ thống gắn cờ khi không khớp danh mục chuẩn hoặc vi phạm quy tắc hợp lệ, và đưa vào hàng đợi kiểm duyệt với trạng thái *Chờ kiểm duyệt → Đã duyệt / Đã chuẩn hóa / Bị từ chối*. Trong lúc chờ, nội dung vẫn dùng được trong phạm vi của người tạo nếu hợp lệ; đơn vị lạ và dữ liệu không đủ để kiểm tra dị ứng không được dùng cho quy đổi hoặc gợi ý an toàn trước khi chuẩn hóa. |
| GT-20 | Trạng thái tài khoản: *Hoạt động / Bị khóa / Đã vô hiệu hóa*. Thao tác "xóa tài khoản" của đề bài được hiện thực là vô hiệu hóa (xóa mềm) để giữ lịch sử (GT-12). Nếu tài khoản bị vô hiệu hóa đang là trưởng nhóm, quyền trưởng nhóm chuyển cho thành viên tham gia sớm nhất còn hoạt động; nhóm không còn thành viên thì ngừng hoạt động. |
| GT-21 | Lời mời vào nhóm gửi tới tài khoản đã đăng ký (theo email hoặc tên đăng nhập), có trạng thái *Đang chờ / Đã chấp nhận / Đã từ chối / Đã hủy / Hết hạn*. Thời hạn lời mời 7 ngày là [ĐX]. |
| GT-22 | Khi trừ kho theo món đã nấu, hệ thống đề xuất phân bổ lượng dùng theo nguyên tắc lô hết hạn sớm nhất dùng trước (FEFO); người dùng xem và chỉnh trước khi xác nhận. |
| GT-23 | Phân công mua được gắn ở mức mặt hàng (người được phân công). Mọi thành viên đang hoạt động của phạm vi đều xem và đánh dấu đã mua được; phân công thể hiện trách nhiệm và kích hoạt thông báo cho người được giao. |
| GT-24 | "Người nội trợ" và "Thành viên gia đình" là **vai trò sử dụng** theo đề bài, không phải hai loại tài khoản: một tài khoản có thể đóng cả hai vai trò. Quyền thao tác được xác định theo phạm vi dữ liệu và quyền trưởng nhóm (GT-02, GT-03). |
| GT-25 | Chia sẻ danh sách chuyển phạm vi cá nhân sang đúng một nhóm; chỉ cho phép đổi hoặc thu hồi chia sẻ khi chưa có giao dịch mua. Sau khi có giao dịch, giữ phạm vi để bảo toàn liên kết kho và báo cáo. Không bổ sung phân quyền từng danh sách; thành viên đang hoạt động được cộng tác theo GT-03. |
| GT-26 | Xóa danh sách/kế hoạch là ẩn khỏi sử dụng, giữ liên kết lịch sử. Không tạo thêm trạng thái nghiệp vụ Đã hủy hoặc Đã hoàn thành cho kế hoạch. Sửa giao dịch mua đã nhập kho phải đối soát tồn kho; không cho bỏ đánh dấu mua đơn thuần. |
| GT-27 | Duyệt nội dung không tự công khai dữ liệu riêng tư; chỉ bổ sung mục từ điển/công thức chung khi phù hợp phạm vi chia sẻ. Nhật ký, thông báo và thu thập số liệu là cơ chế nội bộ, không phải Actor. |

## 2.4. Rà soát sau Phần 2

- Mọi chức năng trong [ĐB] §3.1–§3.5, quy trình §4.1–§4.4, vai trò §2 và tính năng AI cơ bản đều có FR tương ứng (FR-01…FR-25); FR-26 là chức năng nền được đánh dấu giả định.
- Quy trình "mua xong ⇒ tự động vào kho", "nhắc trước 3 ngày", "dùng xong ⇒ tự điều chỉnh tồn", "thiếu nguyên liệu ⇒ tự tạo danh sách" được cố định thành BR-03, BR-04, BR-05, BR-06/BR-11 làm nền cho Phần 3–6.
- Các trạng thái nghiệp vụ (danh sách, mặt hàng, lô, kế hoạch, tài khoản, lời mời, kiểm duyệt) đều được cố định trong GT-04, GT-16…GT-21 để Phần 4–5 dùng thống nhất, không phát sinh trạng thái mới.
- Nhắc hạn FR-08 vẫn thuộc phạm vi bắt buộc và được đặc tả bằng INT-01 (mục 4.17), hỗ trợ UC-07. INT-01 không có mã UC hoặc Actor bên ngoài.
- OCR/vision và dự đoán tiêu thụ được tách thành bonus; không có nghiệp vụ đặt hàng/thanh toán/kho site từ tài liệu tham khảo PDF.

---

# PHẦN 3. MÔ HÌNH USE CASE (USE CASE MODEL & DIAGRAM)

## 3.1. Tác nhân và ranh giới hệ thống

| Tác nhân | Vai trò và liên kết |
|---|---|
| Người dùng | Cá nhân tương tác với hệ thống; chưa đăng nhập chỉ được đăng ký/đăng nhập. Sau xác thực dùng UC-03, UC-04, UC-07, UC-10, UC-12 trong phạm vi được phép. |
| Người nội trợ | Kế thừa Người dùng; lập danh sách, xác nhận mua/nhập kho, lập kế hoạch, yêu cầu AI và phân tích tiêu thụ. |
| Thành viên gia đình | Kế thừa Người dùng; cộng tác danh sách và xác nhận mua/nhập kho. Vai trò có thể đồng thời là Người nội trợ, không phải loại tài khoản tách biệt (GT-24). Hệ thống **không** phân quyền khác nhau giữa Người nội trợ và Thành viên gia đình: mọi thành viên hoạt động của phạm vi đều dùng được UC-05…UC-13; hai tác nhân chỉ phân biệt mục tiêu sử dụng. |
| Quản trị viên | Vai trò quản trị độc lập; dùng UC-02 và UC-14–UC-16. Không kế thừa quyền dữ liệu hộ gia đình chỉ vì có quyền quản trị. Có đúng một tài khoản quản trị theo đề bài. |
| Dịch vụ AI/LLM | Tác nhân hỗ trợ bên ngoài trong UC-11; không phải người khởi tạo mục tiêu, không có quyền ghi tồn kho hoặc kế hoạch. |

**Không phải Actor:** Reminder Scheduler, Notification Inbox, AI Facade, Repository, cơ chế đồng bộ, ghi log, kiểm tra quyền và thu thập chỉ số. Chúng đều nằm trong hệ thống. Trưởng nhóm là quyền trong nhóm của Người dùng, không cần một Actor mới.

**Lựa chọn mô hình:** Báo cáo này biểu diễn UC ở mức mục tiêu tác nhân. Tiến trình nhắc hạn tự động được đặc tả bằng INT-01 thay vì hình elip UC. Điều này không loại bỏ yêu cầu FR-08. Người nhận thông báo có thể mở kho qua UC-07; thao tác đó tách biệt với tiến trình tạo thông báo.

## 3.2. Danh sách chuẩn 16 Use Case

| Mã | Tên Use Case | Tác nhân chính | Yêu cầu liên quan |
|---|---|---|---|
| UC-01 | Đăng ký tài khoản | Người dùng chưa có tài khoản | FR-26 |
| UC-02 | Quản lý phiên truy cập | Người dùng, Quản trị viên | FR-26 |
| UC-03 | Quản lý hồ sơ và phạm vi làm việc | Người dùng | FR-26, FR-17 |
| UC-04 | Quản lý nhóm gia đình | Người dùng (trưởng nhóm/thành viên/người nhận lời mời) | FR-21 |
| UC-05 | Quản lý danh sách mua sắm | Người nội trợ, Thành viên gia đình | FR-01, FR-02, FR-03, FR-04 |
| UC-06 | Nhập thực phẩm đã mua vào kho | Người nội trợ, Thành viên gia đình | FR-05, FR-06 |
| UC-07 | Quản lý kho thực phẩm | Người dùng có quyền trên kho | FR-06, FR-07, FR-09, FR-10; hỗ trợ FR-08 qua INT-01 |
| UC-08 | Quản lý kế hoạch bữa ăn | Người nội trợ | FR-11, FR-12 |
| UC-09 | Tạo danh sách từ nguyên liệu còn thiếu | Người nội trợ | FR-13 |
| UC-10 | Khám phá công thức món ăn | Người dùng | FR-14, FR-16, FR-17 |
| UC-11 | Gợi ý món ăn bằng AI | Người nội trợ | FR-12, FR-17 |
| UC-12 | Quản lý công thức cá nhân | Người dùng | FR-15 |
| UC-13 | Phân tích và báo cáo tiêu thụ thực phẩm | Người nội trợ | FR-18, FR-19, FR-20 |
| UC-14 | Quản lý dữ liệu nền và nội dung | Quản trị viên | FR-23, FR-24 |
| UC-15 | Quản lý tài khoản người dùng | Quản trị viên | FR-22 |
| UC-16 | Giám sát hệ thống và cảnh báo dữ liệu | Quản trị viên | FR-25 |

## 3.3. Phân định hành vi sau gộp

| Mục tiêu | Các hành vi bên trong, không còn là UC riêng |
|---|---|
| UC-02 | Đăng nhập, kết thúc phiên, xử lý phiên hết hạn; đăng xuất không tách riêng. |
| UC-03 | Hồ sơ, khẩu vị, dị ứng, ràng buộc dinh dưỡng, chọn phạm vi. |
| UC-04 | Tạo nhóm; mời, chấp nhận/từ chối/hủy lời mời; loại thành viên; rời nhóm; chuyển trưởng nhóm. |
| UC-05 | Tạo/xem/sửa/xóa danh sách; thêm/sửa/xóa/phân loại mặt hàng; chia sẻ/thu hồi chia sẻ; phân công; yêu cầu đánh dấu mua; đồng bộ sau khi lưu. |
| UC-07 | Thêm/xem/sửa/xóa dữ liệu nhập nhầm; lọc/tìm kiếm; sử dụng một phần/hết; loại bỏ; hướng dẫn bảo quản; mở lô từ thông báo. |
| UC-08 | Lập ngày/tuần, xem/sửa/xóa, chọn món, thay món, điều chỉnh khẩu phần, xác nhận kế hoạch. |
| UC-10 | Tra cứu, lọc, xem chi tiết và bảng nguyên liệu sẵn có/cần bổ sung. |
| UC-12 | Lưu/bỏ lưu yêu thích, quản lý bản công thức AI đã lưu, đánh dấu/bỏ đánh dấu món phổ biến trong phạm vi. |
| UC-14 | Danh mục thực phẩm, đơn vị, công thức thư viện và kiểm duyệt nội dung. |
| INT-01 | Quét hạn và tạo thông báo tự động: không phải UC, mô tả tại mục 4.17 và FURPS+. |

UC-06 vẫn giữ riêng vì người mua xác nhận lượng thực mua, hạn dùng và vị trí để có kết quả nhập kho. UC-09 vẫn giữ riêng vì người dùng chọn kế hoạch, đích và xác nhận sinh danh sách. UC-11 có yêu cầu gợi ý do người dùng khởi tạo; hậu kiểm chỉ là bước nội bộ. UC-16 có Quản trị viên chủ động xem, chẩn đoán và ghi nhận xử lý; thu thập số liệu tự động không tách thành UC.

## 3.4. Quan hệ giữa các Use Case

Đăng nhập là tiền điều kiện, không include UC-02 từ mọi UC. CRUD là nhánh, không phải include. Truyền dữ liệu giữa các mục tiêu không tự tạo quan hệ include/extend. Mũi tên extend đi **từ UC mở rộng tới UC cơ sở**. Không có include giữa các UC tổng hợp trong mô hình này.

| UC mở rộng (nguồn) | UC cơ sở (đích) | Điểm mở rộng và điều kiện |
|---|---|---|
| UC-06 | UC-05 | EP_MUA: người dùng chọn xác nhận đã mua; UC-06 kiểm tra và nhập kho, chỉ khi thành công mới chốt Đã mua. Không chạy khi chỉ xem/sửa/chia sẻ danh sách. |
| UC-09 | UC-08 | EP_THIEU: kế hoạch thiếu nguyên liệu và người dùng xác nhận tạo/cập nhật danh sách; không chạy khi chỉ xem/lưu nháp. |
| UC-12 | UC-10 | EP_LUU: khi đang xem công thức, người dùng chọn lưu/bỏ lưu hoặc đánh dấu món thường dùng. |

UC-11 trả gợi ý đã hậu kiểm; người dùng có thể tiếp tục UC-10 để xem chi tiết, UC-08 để lập kế hoạch hoặc UC-12 để lưu. Đây là các chuyển tiếp lựa chọn, không gắn extend/include cho cả mục tiêu khám phá công thức. INT-01 không có quan hệ UML giữa các UC. UC-06 được khởi động từ nhánh mua của UC-05, không bị biến thành hàm nội bộ không có người xác nhận.

## 3.5. Sơ đồ tổng quan

```plantuml
@startuml
left to right direction
title Mô hình mục tiêu — 16 Use Case
actor "Người dùng" as U
actor "Người nội trợ" as H
actor "Thành viên gia đình" as M
actor "Quản trị viên" as A
actor "Dịch vụ AI/LLM" as AI
H --|> U
M --|> U
rectangle "Hệ thống đi chợ tiện lợi" {
  usecase "UC-01\nĐăng ký tài khoản" as UC01
  usecase "UC-02\nQuản lý phiên truy cập" as UC02
  usecase "UC-03\nQuản lý hồ sơ và phạm vi làm việc" as UC03
  usecase "UC-04\nQuản lý nhóm gia đình" as UC04
  usecase "UC-05\nQuản lý danh sách mua sắm" as UC05
  usecase "UC-06\nNhập thực phẩm đã mua vào kho" as UC06
  usecase "UC-07\nQuản lý kho thực phẩm" as UC07
  usecase "UC-08\nQuản lý kế hoạch bữa ăn" as UC08
  usecase "UC-09\nTạo danh sách từ nguyên liệu còn thiếu" as UC09
  usecase "UC-10\nKhám phá công thức món ăn" as UC10
  usecase "UC-11\nGợi ý món ăn bằng AI" as UC11
  usecase "UC-12\nQuản lý công thức cá nhân" as UC12
  usecase "UC-13\nPhân tích và báo cáo tiêu thụ thực phẩm" as UC13
  usecase "UC-14\nQuản lý dữ liệu nền và nội dung" as UC14
  usecase "UC-15\nQuản lý tài khoản người dùng" as UC15
  usecase "UC-16\nGiám sát hệ thống và cảnh báo dữ liệu" as UC16
}
U -- UC01
U -- UC02
U -- UC03
U -- UC04
U -- UC07
U -- UC10
U -- UC12
H -- UC05
H -- UC06
H -- UC08
H -- UC09
H -- UC11
H -- UC13
M -- UC05
M -- UC06
A -- UC02
A -- UC14
A -- UC15
A -- UC16
AI -- UC11 : hỗ trợ
UC06 ..> UC05 : <<extend>>\nEP_MUA
UC09 ..> UC08 : <<extend>>\nEP_THIEU
UC12 ..> UC10 : <<extend>>\nEP_LUU
note right of UC07
Nhắc hạn INT-01 là cơ chế nội bộ.
Không phải Actor hoặc UC.
end note
@enduml
```

## 3.6. Sơ đồ phân rã theo nhóm

### 3.6.1. Tài khoản và nhóm gia đình

```plantuml
@startuml
left to right direction
title Tài khoản và nhóm gia đình
actor "Người dùng" as U
actor "Quản trị viên" as A
rectangle "Hệ thống đi chợ tiện lợi" {
  usecase "UC-01\nĐăng ký tài khoản" as UC01
  usecase "UC-02\nQuản lý phiên truy cập" as UC02
  usecase "UC-03\nQuản lý hồ sơ và phạm vi làm việc" as UC03
  usecase "UC-04\nQuản lý nhóm gia đình" as UC04
}
U -- UC01
U -- UC02
U -- UC03
U -- UC04
A -- UC02
@enduml
```

### 3.6.2. Danh sách và kho thực phẩm

```plantuml
@startuml
left to right direction
title Danh sách và kho thực phẩm
actor "Người dùng" as U
actor "Người nội trợ" as H
actor "Thành viên gia đình" as M
H --|> U
M --|> U
rectangle "Hệ thống đi chợ tiện lợi" {
  usecase "UC-05\nQuản lý danh sách mua sắm" as UC05
  usecase "UC-06\nNhập thực phẩm đã mua vào kho" as UC06
  usecase "UC-07\nQuản lý kho thực phẩm" as UC07
}
U -- UC07
H -- UC05
H -- UC06
M -- UC05
M -- UC06
UC06 ..> UC05 : <<extend>>\nEP_MUA
note right of UC07
Nhắc hạn INT-01 là cơ chế nội bộ.
Không phải Actor hoặc UC.
end note
@enduml
```

### 3.6.3. Bữa ăn và công thức

```plantuml
@startuml
left to right direction
title Bữa ăn và công thức
actor "Người dùng" as U
actor "Người nội trợ" as H
actor "Dịch vụ AI/LLM" as AI
H --|> U
rectangle "Hệ thống đi chợ tiện lợi" {
  usecase "UC-08\nQuản lý kế hoạch bữa ăn" as UC08
  usecase "UC-09\nTạo danh sách từ nguyên liệu còn thiếu" as UC09
  usecase "UC-10\nKhám phá công thức món ăn" as UC10
  usecase "UC-11\nGợi ý món ăn bằng AI" as UC11
  usecase "UC-12\nQuản lý công thức cá nhân" as UC12
}
U -- UC10
U -- UC12
H -- UC08
H -- UC09
H -- UC11
AI -- UC11 : hỗ trợ
UC09 ..> UC08 : <<extend>>\nEP_THIEU
UC12 ..> UC10 : <<extend>>\nEP_LUU
@enduml
```

### 3.6.4. Báo cáo và quản trị

```plantuml
@startuml
left to right direction
title Báo cáo và quản trị
actor "Người nội trợ" as H
actor "Quản trị viên" as A
rectangle "Hệ thống đi chợ tiện lợi" {
  usecase "UC-13\nPhân tích và báo cáo tiêu thụ thực phẩm" as UC13
  usecase "UC-14\nQuản lý dữ liệu nền và nội dung" as UC14
  usecase "UC-15\nQuản lý tài khoản người dùng" as UC15
  usecase "UC-16\nGiám sát hệ thống và cảnh báo dữ liệu" as UC16
}
H -- UC13
A -- UC14
A -- UC15
A -- UC16
@enduml
```

## 3.7. Rà soát sau Phần 3

- Danh sách và sơ đồ tổng quan có đúng 16 UC; bốn sơ đồ nhóm phủ đủ các mã, không thêm CRUD hoặc nhắc hạn thành UC.
- Có năm Actor được định nghĩa; chỉ H và M kế thừa U. Quản trị viên độc lập, AI là tác nhân hỗ trợ.
- Ba extend có đúng chiều nguồn mở rộng → đích cơ sở và có điểm/điều kiện được dùng lại trong Phần 4.
- FR-08 không bị mất khi bỏ UC nhắc hạn; truy vết đến INT-01, UC-07 hỗ trợ dữ liệu, UC-16 hỗ trợ giám sát.

---

# PHẦN 4. ĐẶC TẢ CHI TIẾT USE CASE (USE CASE SPECIFICATIONS & SCENARIOS)

## Quy ước đọc đặc tả

Mỗi UC là một mục tiêu hoàn chỉnh, gồm các nhánh hành động thay thế. Luồng chính minh họa một kịch bản thành công, không buộc người dùng tạo–sửa–xóa trong cùng lần chạy. A là luồng thay thế, E là ngoại lệ. Các nhánh cùng UC dùng chung kiểm tra quyền, dữ liệu và phiên bản tại thời điểm ghi. “Hệ thống” trong cột thực hiện hoặc biểu đồ hoạt động là trách nhiệm xử lý, không phải Actor mới. INT-01 ở mục 4.17 là đặc tả cơ chế nội bộ, không nằm trong bộ 16 UC.

## 4.1. Đặc tả UC-01: Đăng ký tài khoản

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-01 |
| **Tên Use Case** | Đăng ký tài khoản |
| **Tác nhân chính** | Người dùng chưa có tài khoản |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Tạo tài khoản cá nhân để bắt đầu sử dụng hệ thống. |
| **Mô tả ngắn** | Tạo tài khoản tự phục vụ; không tạo tài khoản quản trị. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Tạo tài khoản tự phục vụ; không tạo tài khoản quản trị. |
| **Tiền điều kiện** | Chưa có phiên truy cập; kết nối hệ thống khả dụng. |
| **Kích hoạt** | Người dùng truy cập trang đăng ký trên hệ thống web và chọn Đăng ký. |
| **Hậu điều kiện thành công** | Tài khoản Hoạt động, hồ sơ mặc định và phạm vi cá nhân được tạo cùng nhau; chưa tự đăng nhập. |
| **Hậu điều kiện thất bại** | Không có tài khoản hoặc hồ sơ mồ côi; thông báo lỗi không tiết lộ thông tin nhạy cảm. |
| **Yêu cầu liên quan** | FR-26 |
| **Quy tắc nghiệp vụ** | BR-01 |
| **Giả định liên quan** | GT-01, GT-02, GT-15, GT-20 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người dùng | Nhập tên hiển thị, tên đăng nhập, email, mật khẩu và xác nhận mật khẩu. |
| 2 | Hệ thống | Kiểm tra trường bắt buộc, định dạng, mật khẩu khớp; kiểm tra định danh duy nhất. |
| 3 | Người dùng | Xác nhận đăng ký. |
| 4 | Hệ thống | Kiểm tra lại tính duy nhất tại lúc ghi; lưu mật khẩu dạng băm Argon2id (NFR-08), tạo tài khoản Hoạt động, hồ sơ và không gian cá nhân trong một giao dịch. |
| 5 | Hệ thống | Hiển thị kết quả; cho phép tiếp tục UC-02. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Người dùng hủy trước khi xác nhận: không tạo tài khoản. |
| E1 | Định dạng sai/mật khẩu không khớp: chỉ rõ trường cần sửa; không ghi dữ liệu. |
| E2 | Định danh trùng, kể cả hai đăng ký đồng thời: từ chối lần ghi xung đột, cho phép chọn định danh khác. |
| E3 | Lỗi ghi: hoàn tác cả tài khoản, hồ sơ và không gian cá nhân; không ghi mật khẩu vào log. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `hoTen, tenDangNhap, email` | Có | Tên không rỗng; email đúng định dạng; định danh duy nhất. |
| Vào | `matKhau, xacNhanMatKhau` | Có | Trùng nhau, tuân thủ chính sách mật khẩu được phê duyệt; không hiển thị lại. |
| Ra | `maTaiKhoan, trangThai` | Theo nhánh thành công | Hoạt động; chỉ cấp vai trò người dùng. |
| Ra | `maPhamViCaNhan` | Theo nhánh thành công | Không gian dữ liệu ban đầu rỗng. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-01 — Đăng ký tài khoản
start
:Người dùng nhập thông tin đăng ký;
:Kiểm tra dữ liệu và định danh;
if (Hợp lệ và người dùng xác nhận?) then (Có)
 :Tạo tài khoản, hồ sơ, phạm vi cá nhân trong giao dịch;
 if (Lưu thành công?) then (Có)
  :Hiển thị kết quả và lối vào UC-02;
 else (Không)
  :Hoàn tác; báo lỗi;
 endif
else (Không)
 :Yêu cầu sửa hoặc hủy;
endif
stop
@enduml
```

## 4.2. Đặc tả UC-02: Quản lý phiên truy cập

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-02 |
| **Tên Use Case** | Quản lý phiên truy cập |
| **Tác nhân chính** | Người dùng, Quản trị viên |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Thiết lập, duy trì hoặc kết thúc quyền truy cập trong một phiên an toàn. |
| **Mô tả ngắn** | Đăng nhập, tiếp tục phiên hợp lệ, hết hạn phiên và đăng xuất trong cùng mục tiêu truy cập an toàn. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Đăng nhập, tiếp tục phiên hợp lệ, hết hạn phiên và đăng xuất trong cùng mục tiêu truy cập an toàn. |
| **Tiền điều kiện** | Đăng nhập: tài khoản tồn tại; kết thúc phiên: có mã phiên hiện tại. Không yêu cầu đã xác thực để mở trang đăng nhập web. |
| **Kích hoạt** | Tác nhân chọn đăng nhập hoặc kết thúc phiên. |
| **Hậu điều kiện thành công** | Đăng nhập tạo phiên đúng vai trò; kết thúc phiên thu hồi phiên hiện tại ở máy chủ và xóa dữ liệu phiên ở giao diện. |
| **Hậu điều kiện thất bại** | Đăng nhập lỗi không tạo phiên. Nếu mất mạng lúc đăng xuất, giao diện khóa dữ liệu và không tuyên bố đã thu hồi phiên máy chủ. |
| **Yêu cầu liên quan** | FR-26 |
| **Quy tắc nghiệp vụ** | BR-01 |
| **Giả định liên quan** | GT-01, GT-02, GT-20 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Tác nhân | Nhập định danh và mật khẩu, chọn đăng nhập. |
| 2 | Hệ thống | Kiểm tra thông tin xác thực và trạng thái tài khoản; từ chối Bị khóa hoặc Đã vô hiệu hóa. |
| 3 | Hệ thống | Tạo phiên đúng vai trò; không lấy vai trò từ dữ liệu người dùng tự gửi. |
| 4 | Hệ thống | Người dùng: mở phạm vi cá nhân hoặc nhóm gần nhất nếu còn quyền. Quản trị viên: mở bảng quản trị. |
| 5 | Tác nhân | Sử dụng phiên; có thể chọn kết thúc theo nhánh A1. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Kết thúc phiên: tác nhân xác nhận; hệ thống thu hồi mã phiên máy chủ, xóa ngữ cảnh giao diện và chuyển về đăng nhập; thao tác lặp không gây lỗi dữ liệu. |
| A2 | Phiên còn hạn: tiếp tục sau kiểm tra tài khoản/quyền hiện tại; không bắt đăng nhập lại ở mọi thao tác. |
| E1 | Sai thông tin hoặc tài khoản không cho truy cập: trả thông báo phù hợp, không tạo phiên. |
| E2 | Phiên hết hạn hoặc bị thu hồi: chặn yêu cầu, yêu cầu đăng nhập; không tiếp tục ghi bằng quyền cũ. |
| E3 | Mất mạng khi đăng xuất: xóa dữ liệu phiên cục bộ, thông báo chưa xác nhận thu hồi máy chủ; thử lại khi có kết nối hoặc chờ phiên hết hạn. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `dinhDanh, matKhau` | Khi đăng nhập | Không rỗng; không ghi vào log. |
| Vào | `maPhien` | Khi kết thúc/tiếp tục | Được cấp bởi máy chủ, chỉ tác động phiên thuộc tác nhân. |
| Ra | `trangThaiPhien, vaiTro` | Theo nhánh thành công | Phiên hợp lệ hoặc đã kết thúc; không trả mật khẩu. |
| Ra | `phamViMacDinh` | Theo nhánh thành công | Chỉ phạm vi còn quyền tại thời điểm đăng nhập. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-02 — Quản lý phiên truy cập
start
if (Đăng nhập?) then (Có)
 :Nhận định danh và mật khẩu;
 :Kiểm tra xác thực và trạng thái tài khoản;
 if (Hợp lệ?) then (Có)
  :Tạo phiên đúng vai trò và mở phạm vi;
 else (Không)
  :Từ chối, không tạo phiên;
 endif
else (Kết thúc phiên)
 :Yêu cầu thu hồi phiên máy chủ;
 if (Nhận xác nhận?) then (Có)
  :Xóa ngữ cảnh phiên, về đăng nhập;
 else (Không)
  :Khóa giao diện; báo chưa xác nhận thu hồi máy chủ;
 endif
endif
stop
@enduml
```

## 4.3. Đặc tả UC-03: Quản lý hồ sơ và phạm vi làm việc

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-03 |
| **Tên Use Case** | Quản lý hồ sơ và phạm vi làm việc |
| **Tác nhân chính** | Người dùng |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Quản lý thông tin và ràng buộc của bản thân, làm việc đúng phạm vi dữ liệu. |
| **Mô tả ngắn** | Xem/cập nhật hồ sơ, khẩu vị, dị ứng, dinh dưỡng; chuyển cá nhân/nhóm. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Xem/cập nhật hồ sơ, khẩu vị, dị ứng, dinh dưỡng; chuyển cá nhân/nhóm. |
| **Tiền điều kiện** | Có phiên người dùng hợp lệ. |
| **Kích hoạt** | Người dùng mở hồ sơ hoặc chọn phạm vi làm việc. |
| **Hậu điều kiện thành công** | Hồ sơ được lưu theo phiên bản; chọn phạm vi không chuyển dữ liệu giữa các kho. Các lần gợi ý sau dùng ràng buộc mới. |
| **Hậu điều kiện thất bại** | Không thay đổi hồ sơ nếu ghi lỗi; chuyển phạm vi bị từ chối không làm lộ dữ liệu nhóm. |
| **Yêu cầu liên quan** | FR-26, FR-17 |
| **Quy tắc nghiệp vụ** | BR-01, BR-12 |
| **Giả định liên quan** | GT-02, GT-15 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người dùng | Mở hồ sơ của mình. |
| 2 | Hệ thống | Tải hồ sơ và phiên bản; liệt kê nhóm còn hoạt động mà người dùng là thành viên. |
| 3 | Người dùng | Sửa tên, khẩu vị, danh sách dị ứng và ràng buộc dinh dưỡng; xác nhận lưu. |
| 4 | Hệ thống | Kiểm tra định dạng, mã nguyên liệu/dị ứng và phiên bản; không tự bỏ dị ứng chưa hiểu. |
| 5 | Hệ thống | Lưu hồ sơ; báo thành công và dùng hồ sơ mới cho UC-11. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Chỉ xem: không ghi dữ liệu. |
| A2 | Chuyển phạm vi: kiểm tra lại quyền nhóm; nạp danh sách/kho/kế hoạch mới, xóa bộ nhớ hiển thị phạm vi cũ; không di chuyển dữ liệu. |
| A3 | Muốn xóa một ràng buộc: yêu cầu xác nhận rõ; ràng buộc trống không được diễn giải như chứng nhận không có dị ứng. |
| E1 | Ràng buộc chưa chuẩn hóa: giữ để người dùng hiệu chỉnh; UC-11 phải nêu chưa đủ dữ liệu kiểm tra, không bỏ qua âm thầm. |
| E2 | Mất quyền nhóm trong khi chuyển hoặc phiên bản hồ sơ đổi: từ chối, tải lại; không ghi đè. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `hoTen, khauVi, diUng, dinhDuong` | Khi cập nhật | Dị ứng tham chiếu nguyên liệu/nhóm chuẩn; đánh dấu ràng buộc cứng hoặc ưu tiên. |
| Vào | `maPhamVi, phienBan` | Tùy nhánh | Chỉ nhóm đang tham gia; phiên bản phải khớp khi ghi. |
| Ra | `hoSoDaLuu` | Theo nhánh thành công | Thông tin mới và phiên bản; không chia sẻ hồ sơ riêng ngoài phạm vi cho phép. |
| Ra | `phamViHienTai` | Theo nhánh thành công | Cá nhân hoặc một nhóm hợp lệ. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-03 — Quản lý hồ sơ và phạm vi làm việc
start
:Mở hồ sơ hoặc chọn phạm vi;
if (Chuyển phạm vi?) then (Có)
 :Kiểm tra thành viên hiện tại;
 if (Có quyền?) then (Có)
  :Đổi ngữ cảnh hiển thị, không chuyển dữ liệu;
 else (Không)
  :Từ chối truy cập nhóm;
 endif
else (Sửa hồ sơ)
 :Nhập và xác nhận ràng buộc;
 :Kiểm tra dữ liệu và phiên bản;
 if (Hợp lệ?) then (Có)
  :Lưu hồ sơ, dùng cho gợi ý tiếp theo;
 else (Không)
  :Báo lỗi, giữ hồ sơ cũ;
 endif
endif
stop
@enduml
```

## 4.4. Đặc tả UC-04: Quản lý nhóm gia đình

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-04 |
| **Tên Use Case** | Quản lý nhóm gia đình |
| **Tác nhân chính** | Người dùng (trưởng nhóm/thành viên/người nhận lời mời) |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Thiết lập và duy trì nhóm gia đình với thành viên, lời mời và quyền hợp lệ. |
| **Mô tả ngắn** | Tạo/xem nhóm; mời, phản hồi, hủy lời mời; loại/rời nhóm và chuyển trưởng nhóm. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Tạo/xem nhóm; mời, phản hồi, hủy lời mời; loại/rời nhóm và chuyển trưởng nhóm. |
| **Tiền điều kiện** | Có phiên hợp lệ. Tạo nhóm không cần là thành viên trước; quản trị nhóm cần quyền trưởng nhóm; phản hồi lời mời cần là đúng người nhận. |
| **Kích hoạt** | Người dùng mở quản lý nhóm hoặc phản hồi lời mời. |
| **Hậu điều kiện thành công** | Nhóm, thành viên, lời mời và quyền được cập nhật đúng nhánh; phân công của thành viên rời nhóm được gỡ; không còn quyền truy cập bằng phiên cũ. |
| **Hậu điều kiện thất bại** | Giao dịch nhóm thất bại không đổi quyền/thành viên; lời mời chưa chấp nhận không cấp quyền. |
| **Yêu cầu liên quan** | FR-21 |
| **Quy tắc nghiệp vụ** | BR-01, BR-10, BR-12 |
| **Giả định liên quan** | GT-02, GT-03, GT-21, GT-23, GT-24 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người dùng | Chọn tạo nhóm, nhập tên và mô tả. |
| 2 | Hệ thống | Kiểm tra tên hợp lệ và tài khoản hoạt động. |
| 3 | Người dùng | Xác nhận tạo. |
| 4 | Hệ thống | Tạo nhóm Hoạt động và phạm vi dữ liệu chung; người tạo là trưởng nhóm đầu tiên. |
| 5 | Hệ thống | Hiển thị nhóm và các hành động phù hợp quyền; không tự mời người khác. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Mời: trưởng nhóm chọn tài khoản đã đăng ký đang Hoạt động; hệ thống tạo lời mời Đang chờ và thông báo nội bộ, không cấp quyền dữ liệu. |
| A2 | Chấp nhận: đúng người nhận, lời mời còn hạn, nhóm hoạt động; thêm thành viên và chuyển Đã chấp nhận cùng giao dịch. Từ chối chuyển Đã từ chối, không thêm thành viên. |
| A3 | Hủy: trưởng nhóm hủy lời mời còn chờ; hết thời hạn 7 ngày đề xuất thì thành Hết hạn. Gửi lại sau đó là lời mời mới. |
| A4 | Loại thành viên/rời nhóm: kiểm tra quyền; gỡ phân công chưa hoàn tất, thu hồi quyền nhóm, giữ lịch sử; chuyển phạm vi người rời về cá nhân. |
| A5 | Chuyển trưởng nhóm: chọn thành viên hoạt động và xác nhận; cập nhật quyền cùng giao dịch. Trưởng nhóm không được rời/loại chính mình trước khi chuyển quyền; nếu chỉ còn trưởng nhóm thì xác nhận rời sẽ ngừng hoạt động nhóm và giữ lịch sử theo GT-03. |
| A6 | Xem danh sách thành viên/lời mời: chỉ hiển thị nhóm có quyền, không ghi dữ liệu. |
| E1 | Mời trùng/người đã tham gia: trả trạng thái hiện có, không tạo bản ghi trùng. |
| E2 | Lời mời hết hạn, bị hủy, người nhận sai hoặc quyền trưởng nhóm đổi: từ chối và tải trạng thái mới. |
| E3 | Lỗi lưu hoặc cập nhật cạnh tranh: hoàn tác thay đổi thành viên/quyền, không để nhóm đang hoạt động thiếu trưởng nhóm. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `loaiThaoTac, maNhom` | Theo nhánh | Tạo mới không cần maNhom; các thao tác khác cần nhóm có quyền. |
| Vào | `tenNhom, moTa` | Khi tạo/sửa tên | Tên không rỗng; tên không tự cấp quyền. |
| Vào | `maLoiMoi, dinhDanhNguoiNhan, maThanhVien` | Theo nhánh | Đúng người nhận; tài khoản hoạt động; thành viên thuộc nhóm. |
| Vào | `phienBan` | Khi ghi đối tượng tồn tại | Chống xung đột. |
| Ra | `nhom, thanhVien, loiMoi` | Theo nhánh thành công | Trạng thái và quyền sau hành động. |
| Ra | `thongBaoNoiBo` | Theo nhánh thành công | Thông báo cho người nhận; không phải tác nhân ngoài. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-04 — Quản lý nhóm gia đình
start
:Người dùng chọn hành động với nhóm;
if (Tạo nhóm?) then (Có)
 :Kiểm tra dữ liệu; tạo nhóm và trưởng nhóm;
else (Không)
 :Kiểm tra quyền theo hành động;
 if (Mời hoặc phản hồi?) then (Có)
  :Kiểm tra người nhận, hạn và trạng thái lời mời;
  :Tạo hoặc cập nhật lời mời và tư cách thành viên;
 else (Quản lý thành viên)
  :Kiểm tra trưởng nhóm và người thay thế;
  :Cập nhật quyền; gỡ phân công; thu hồi quyền đã mất;
 endif
endif
if (Giao dịch hợp lệ?) then (Có)
 :Lưu nguyên tử, phát thông báo nội bộ;
else (Không)
 :Hoàn tác, báo lỗi hoặc xung đột;
endif
stop
@enduml
```

## 4.5. Đặc tả UC-05: Quản lý danh sách mua sắm

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-05 |
| **Tên Use Case** | Quản lý danh sách mua sắm |
| **Tác nhân chính** | Người nội trợ, Thành viên gia đình |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Lập và phối hợp hoàn tất nhu cầu mua sắm của cá nhân hoặc gia đình. |
| **Mô tả ngắn** | Quản lý vòng đời danh sách và mặt hàng: tạo, xem, sửa, xóa, phân loại, chia sẻ/thu hồi chia sẻ, phân công, đánh dấu mua và đồng bộ. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Quản lý vòng đời danh sách và mặt hàng: tạo, xem, sửa, xóa, phân loại, chia sẻ/thu hồi chia sẻ, phân công, đánh dấu mua và đồng bộ. |
| **Tiền điều kiện** | Có phiên và phạm vi cá nhân/nhóm hợp lệ; tạo mới không cần danh sách tồn tại. Sửa/xóa cần danh sách chưa bị ẩn và có quyền. |
| **Kích hoạt** | Tác nhân mở danh sách mua sắm hoặc chọn tạo danh sách. |
| **Hậu điều kiện thành công** | Nhánh đọc không đổi dữ liệu; nhánh ghi lưu đúng phiên bản và đồng bộ sau commit. Nhánh mua chỉ thành công khi UC-06 đã tạo lô và ghi giao dịch tương ứng. |
| **Hậu điều kiện thất bại** | Hành động đang xử lý thất bại không ghi dở; các hành động đã lưu trước đó trong cùng lần làm việc vẫn được giữ. |
| **Yêu cầu liên quan** | FR-01, FR-02, FR-03, FR-04 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-03, BR-10, BR-11, BR-12 |
| **Giả định liên quan** | GT-02, GT-04, GT-05, GT-14, GT-23, GT-25, GT-26 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Tác nhân | Chọn phạm vi, tạo danh sách theo ngày hoặc tuần. |
| 2 | Hệ thống | Kiểm tra quyền; hiển thị danh mục, đơn vị chuẩn và biểu mẫu. |
| 3 | Tác nhân | Nhập tên, khoảng ngày, ít nhất một mặt hàng với lượng cần mua, đơn vị, danh mục; xác nhận lưu. |
| 4 | Hệ thống | Kiểm tra ngày, lượng dương và đơn vị; tên ngoài danh mục được gắn cờ kiểm duyệt nhưng không tự tạo đơn vị mới. |
| 5 | Hệ thống | Lưu danh sách Đang lập và mặt hàng Chưa mua; gắn phạm vi duy nhất, phiên bản và nhật ký. |
| 6 | Hệ thống | Hiển thị danh sách. Cho phép chọn các nhánh bên dưới; mỗi hành động ghi là một giao dịch riêng, không bắt buộc đi qua tất cả CRUD. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Xem/lọc: tải danh sách có quyền theo ngày, nhóm, danh mục, trạng thái hoặc người phụ trách; chỉ xem không đổi trạng thái. |
| A2 | Sửa: thêm/sửa/xóa mặt hàng Chưa mua, đổi tên/ngày/lượng/đơn vị/danh mục; kiểm tra phiên bản; không sửa lượng đã mua hoặc xóa liên kết lô. |
| A3 | Chia sẻ: chủ danh sách cá nhân chọn nhóm mình đang tham gia; chỉ khi chưa có giao dịch mua. Xác nhận chuyển phạm vi sang nhóm; toàn bộ thành viên hoạt động được cộng tác. Không sao chép vào nhiều kho. Nếu có dòng sinh từ kế hoạch khác phạm vi đích, hiển thị các dòng và yêu cầu xác nhận tách nguồn kế hoạch, giữ lượng/đơn vị như dòng tay; không chuyển kế hoạch ngầm. Hủy xác nhận thì không chuyển phạm vi. |
| A4 | Thu hồi/đổi chia sẻ: chủ danh sách và quyền trưởng nhóm khi đang ở nhóm, chỉ khi chưa có giao dịch mua; gỡ phân công không còn hợp lệ. Áp dụng cùng xác nhận tách nguồn khác phạm vi như A3; giữ dấu vết nguồn cũ để truy vết. Khi đã mua, giữ phạm vi và báo lý do không được chuyển. |
| A5 | Phân công: chọn thành viên đang hoạt động theo từng dòng; lưu người phụ trách và tạo thông báo nội bộ. Phân công không cấm thành viên khác xác nhận mua. |
| A6 | EP_MUA: tác nhân chọn dòng Chưa mua và yêu cầu đánh dấu mua; mở UC-06 để xác nhận lượng thực mua, hạn và vị trí. Chỉ khi UC-06 commit mới hiển thị Đã mua; không có lần đánh dấu thành công nhưng kho chưa được tạo. |
| A7 | Mua một phần: UC-06 tách lượng thực mua thành phần Đã mua và giữ phần còn thiếu Chưa mua. Mua vượt dự kiến yêu cầu xác nhận lượng thực; ghi lịch sử theo thực mua. |
| A8 | Xóa: xác nhận ẩn danh sách; bảo toàn dòng đã mua/lịch sử. Hoàn tất chỉ khi không còn nhu cầu Chưa mua; muốn đóng phần chưa mua phải xóa phần nhu cầu đó sau xác nhận, không giả lập giao dịch mua. |
| A9 | Bỏ đánh dấu mua: trước xác nhận UC-06 có thể hủy; sau commit không cho đảo cờ đơn thuần. Hiển thị giao dịch/lô để người dùng đối soát và điều chỉnh nhập sai ở UC-07; không xóa giao dịch mua lịch sử. |
| E1 | Không có quyền, danh sách bị ẩn hoặc thành viên vừa rời nhóm: từ chối; không lộ chi tiết ngoài phạm vi. |
| E2 | Số lượng/đơn vị không hợp lệ hoặc phiên bản đổi: chỉ rõ lỗi, tải lại và yêu cầu xác nhận mới; không ghi đè âm thầm. |
| E3 | Mất kết nối đồng bộ sau commit: giữ kết quả đã lưu, báo trạng thái có thể cũ và tải lại phiên bản; không tạo giao dịch mua mới để thử lại. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `phamVi, tenDanhSach, kyMua, tuNgay, denNgay` | Khi tạo | Khoảng ngày hợp lệ; phạm vi được cấp quyền. |
| Vào | `matHang[]` | Khi tạo/sửa | Tên/mã, danh mục, lượng > 0, đơn vị chuẩn; ít nhất một dòng khi tạo. |
| Vào | `maDanhSach, thaoTac, phienBan` | Khi thao tác danh sách có sẵn | Phiên bản phải khớp với đối tượng đang sửa. |
| Vào | `maNhom, phanCong[]` | Khi chia sẻ/phân công | Thành viên hoạt động trong đúng nhóm; áp dụng GT-25. |
| Vào | `xacNhanTachNguonKeHoach` | Khi chuyển phạm vi có dòng nguồn khác phạm vi đích | Xác nhận giữ lượng/đơn vị như dòng tay, tách nguồn và giữ dấu vết cũ; không xác nhận thì không chuyển. Làm rõ theo quyết định V-QD03 tại `Thiet_Ke_Chi_Tiet/TV2_Dang_The_Vinh.md`, chọn phương án TX-05 của thiết kế dữ liệu. |
| Ra | `danhSach, phienBanMoi` | Theo nhánh thành công | Đang lập/Đang mua/Hoàn tất; dòng Chưa mua/Đã mua. |
| Ra | `ketQuaMua` | Theo nhánh thành công | Mã giao dịch và lô từ UC-06, nếu đã xác nhận mua. |
| Ra | `suKienDongBo` | Theo nhánh thành công | Phát sau lưu; thành viên nhận đúng phiên bản mới. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-05 — Quản lý danh sách mua sắm
start
:Chọn phạm vi và hành động danh sách;
:Kiểm tra quyền và tải phiên bản;
if (Chỉ xem?) then (Có)
 :Hiển thị danh sách và bộ lọc;
else (Thay đổi)
 if (Xác nhận mua - EP_MUA?) then (Có)
  :Người mua cung cấp và xác nhận thông tin qua UC-06;
  if (UC-06 thành công?) then (Có)
   :Hiển thị Đã mua và liên kết lô;
  else (Không)
   :Giữ trạng thái trước giao dịch mua;
  endif
 else (CRUD hoặc chia sẻ)
  :Nhập thay đổi; kiểm tra quyền, dữ liệu, phạm vi, phiên bản;
  if (Hợp lệ và xác nhận?) then (Có)
   :Lưu; tăng phiên bản; đồng bộ;
  else (Không)
   :Báo lỗi hoặc hủy, không ghi thay đổi;
  endif
 endif
endif
stop
@enduml
```

## 4.6. Đặc tả UC-06: Nhập thực phẩm đã mua vào kho

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-06 |
| **Tên Use Case** | Nhập thực phẩm đã mua vào kho |
| **Tác nhân chính** | Người nội trợ, Thành viên gia đình |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Xác nhận thực phẩm thực sự đã mua và nhận kết quả nhập vào đúng kho một lần. |
| **Mô tả ngắn** | Người mua xác nhận thông tin thực mua và kiểm tra kết quả nhập kho; hệ thống tự tạo lô, không yêu cầu nhập lại ở UC-07. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Người mua xác nhận thông tin thực mua và kiểm tra kết quả nhập kho; hệ thống tự tạo lô, không yêu cầu nhập lại ở UC-07. |
| **Tiền điều kiện** | Đang ở nhánh mua của UC-05; có quyền trên danh sách và kho cùng phạm vi; có phần lượng Chưa mua để xác nhận. |
| **Kích hoạt** | Người mua chọn xác nhận mua và nhập kho tại EP_MUA của UC-05. |
| **Hậu điều kiện thành công** | Mỗi giao dịch hợp lệ có đúng một lô tương ứng mỗi dòng thực mua; Đã mua, lô và lịch sử mua được lưu nguyên tử. Lặp cùng khóa trả lại kết quả cũ. |
| **Hậu điều kiện thất bại** | Không có lô mồ côi hay trạng thái Đã mua thiếu lô; lỗi nhắc hạn sau commit không đảo giao dịch mua mà được xử lý lại qua INT-01. |
| **Yêu cầu liên quan** | FR-05, FR-06 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-03, BR-12 |
| **Giả định liên quan** | GT-04, GT-05, GT-06, GT-07, GT-14 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Hệ thống | Hiển thị dòng nguồn, kho đích cố định theo phạm vi danh sách và lượng dự kiến. |
| 2 | Tác nhân | Nhập lượng thực mua, đơn vị, hạn dùng và vị trí; xem rồi xác nhận giá trị gợi ý nếu có. |
| 3 | Hệ thống | Kiểm tra quyền hiện tại, lượng dương, đơn vị, ngày hợp lệ, phiên bản và khóa giao dịch. |
| 4 | Tác nhân | Xác nhận mua và nhập kho; một lần xác nhận cho cả kết quả mua và tồn kho. |
| 5 | Hệ thống | Trong một giao dịch: tạo lô theo dòng thực mua, ghi lịch sử mua, cập nhật/tách dòng mua một phần, tăng phiên bản; tính trạng thái danh sách. |
| 6 | Hệ thống | Trả mã lô và giao dịch; đồng bộ sau commit. Lên lịch kiểm tra INT-01 đối với lô vừa tạo. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Mua một phần: phần thực mua tạo lô, nhu cầu còn lại giữ Chưa mua; không nhập kho phần chưa mua. |
| A2 | Khóa giao dịch đã xử lý với cùng nội dung: trả kết quả đã lưu; cùng khóa khác nội dung: từ chối xung đột, không tạo lô khác. |
| A3 | Nhiều lần mua cùng thực phẩm: dùng khóa giao dịch khác, tạo lô riêng theo hạn/vị trí, không tự gộp. |
| A4 | Người dùng hủy trước xác nhận: quay UC-05, không đổi mua hoặc kho. |
| E1 | Thiếu hạn dùng/vị trí hoặc đơn vị không hợp lệ: yêu cầu bổ sung; không tự gán hạn tham khảo làm hạn thật. |
| E2 | Lỗi ghi/xung đột/đã mất quyền: hoàn tác toàn bộ giao dịch, tải dữ liệu mới. |
| E3 | Mất phản hồi sau commit: truy vấn hoặc thử lại cùng khóa; không cấp khóa mới để tránh nhập trùng. |
| E4 | Thông báo/nhắc hạn lỗi sau commit: giữ giao dịch mua, ghi lỗi và thử lại INT-01; UC-16 hiển thị lỗi nếu có. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `maDanhSach, maDong, phienBan` | Có | Dòng nguồn hợp lệ trong phạm vi đang có quyền. |
| Vào | `maGiaoDichMua` | Có | Khóa chống lặp gắn nội dung xác nhận. |
| Vào | `luongThucMua, donVi, ngayHetHan, viTri` | Có | Lượng dương; ngày hạn được người dùng xác nhận, không trước ngày mua; vị trí không rỗng. |
| Ra | `maLo[], maGiaoDichMua` | Theo nhánh thành công | Liên kết mua–kho đã commit. |
| Ra | `luongConThieu, trangThaiDanhSach` | Theo nhánh thành công | Phản ánh mua đủ/một phần; không có trạng thái Đã nhập kho riêng. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-06 — Nhập thực phẩm đã mua vào kho
start
:Người mua kiểm tra dòng và kho đích;
:Nhập lượng thực mua, hạn dùng, vị trí;
if (Xác nhận?) then (Có)
 :Kiểm tra quyền, phiên bản, khóa giao dịch;
 if (Đã xử lý cùng nội dung?) then (Có)
  :Trả kết quả đã lưu;
 else (Chưa)
  :Giao dịch tạo lô + ghi mua + cập nhật dòng;
  if (Commit thành công?) then (Có)
   :Trả mã lô; đồng bộ; lên lịch INT-01;
  else (Không)
   :Hoàn tác cả mua và kho;
  endif
 endif
else (Không)
 :Hủy, không đổi trạng thái;
endif
stop
@enduml
```

## 4.7. Đặc tả UC-07: Quản lý kho thực phẩm

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-07 |
| **Tên Use Case** | Quản lý kho thực phẩm |
| **Tác nhân chính** | Người dùng có quyền trên kho |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Nắm được thực phẩm đang có và ghi nhận chính xác biến động sử dụng, loại bỏ hoặc điều chỉnh. |
| **Mô tả ngắn** | Thêm thủ công; xem/tìm/lọc; sửa thông tin; sử dụng một phần/hết; điều chỉnh nhập sai; loại bỏ; hướng dẫn bảo quản; đọc thông báo và mở lô. Tạo thông báo theo lịch thuộc INT-01. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Thêm thủ công; xem/tìm/lọc; sửa thông tin; sử dụng một phần/hết; điều chỉnh nhập sai; loại bỏ; hướng dẫn bảo quản; đọc thông báo và mở lô. Tạo thông báo theo lịch thuộc INT-01. |
| **Tiền điều kiện** | Có phiên người dùng và quyền trên kho cá nhân/nhóm. Thêm lô thủ công không cần danh sách mua; sửa/sử dụng cần lô tồn tại. |
| **Kích hoạt** | Người dùng mở kho, mở lô từ thông báo hoặc chọn ghi nhận sử dụng sau khi nấu. |
| **Hậu điều kiện thành công** | Tra cứu không đổi tồn; thêm/sửa/sử dụng/loại bỏ tạo biến động đúng nguyên nhân và số lượng. Lô nhập/sửa hạn được gửi kiểm tra INT-01 sau lưu. |
| **Hậu điều kiện thất bại** | Không ghi giảm tồn một phần cho một lần xác nhận nhiều lô; không để tồn âm; lỗi kiểm tra hạn được ghi để thử lại mà không mất biến động đã lưu. |
| **Yêu cầu liên quan** | FR-06, FR-07, FR-09, FR-10; hỗ trợ FR-08 qua INT-01 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-04, BR-05, BR-08, BR-12 |
| **Giả định liên quan** | GT-06, GT-07, GT-08, GT-12, GT-17, GT-22, GT-26 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người dùng | Mở kho trong phạm vi làm việc. |
| 2 | Hệ thống | Kiểm tra quyền và hiển thị lô, lượng còn lại, hạn, vị trí, phiên bản và trạng thái. |
| 3 | Người dùng | Chọn thêm thủ công; nhập thực phẩm, danh mục, lượng, đơn vị, hạn dùng và vị trí, xác nhận. |
| 4 | Hệ thống | Chuẩn hóa thực phẩm/đơn vị, kiểm tra dữ liệu; gắn cờ tên tự nhập cần kiểm duyệt. |
| 5 | Hệ thống | Tạo lô riêng và ghi nguồn nhập thủ công; không tạo giả lịch sử mua qua danh sách nếu không có giao dịch mua. |
| 6 | Hệ thống | Hiển thị lô; gửi sự kiện kiểm tra hạn cho INT-01. Không đợi người dùng mở trang web để chạy kiểm tra định kỳ. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Tra cứu: lọc tên, danh mục, vị trí, trạng thái/hạn; không có kết quả trả danh sách rỗng, không phải lỗi giao dịch. |
| A2 | Sửa: kiểm tra phiên bản rồi cập nhật hạn/vị trí; đổi số lượng phải ghi chênh lệch và nguyên nhân điều chỉnh nhập sai, không giả làm tiêu thụ. |
| A3 | Ghi sử dụng: người dùng nhập lượng đã dùng hoặc lấy đề xuất theo món/khẩu phần; hệ thống đề xuất FEFO trên lô còn hạn, cho chỉnh phân bổ; xác nhận mới trừ kho và ghi tiêu thụ. Hết lượng do sử dụng chuyển Đã dùng hết. |
| A4 | Thiếu tồn khi xác nhận sử dụng: không trừ âm; người dùng giảm về lượng thực dùng khả dụng hoặc chọn lô khác rồi xác nhận lại. Không tự mua thêm. |
| A5 | Loại bỏ: chọn lượng, lý do và xác nhận; giảm tồn, ghi sự kiện riêng. Chỉ loại bỏ do hết hạn vào lãng phí hết hạn; loại bỏ lý do khác tách riêng. Nếu còn lượng thì lô vẫn mang trạng thái hạn; hết lượng do loại bỏ chuyển Đã loại bỏ. |
| A6 | Xóa nhập nhầm: xác nhận điều chỉnh do nhập sai; giữ lịch sử và liên kết mua, không tính thành tiêu thụ/lãng phí. Lô giảm về 0 do thao tác này đóng ở Đã loại bỏ kèm lý do nhập sai. |
| A7 | Hướng dẫn bảo quản: đọc nội dung danh mục hoặc hướng dẫn chung có nhãn; không tự thay hạn sử dụng của lô. |
| A8 | Mở thông báo: kiểm tra quyền hiện tại, mở đúng lô; lô đã dùng hết hoặc hạn đã đổi thì hiển thị dữ liệu hiện tại, không lặp lại thông tin cũ như trạng thái mới. |
| E1 | Dữ liệu không hợp lệ/đơn vị chưa chuẩn hóa: không thực hiện quy đổi; yêu cầu chọn đơn vị chuẩn. |
| E2 | Xung đột phiên bản hoặc mất quyền: tải lại, yêu cầu xác nhận mới; không trừ tồn dựa trên bản cũ. |
| E3 | Lỗi lưu: hoàn tác giao dịch biến động; nếu chỉ INT-01 lỗi sau lưu thì ghi nhận để thử lại, không tạo thêm lô. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `phamVi, maLo, phienBan, thaoTac` | Theo nhánh | Mã lô khi sửa; phiên bản dùng để ghi. |
| Vào | `thucPham, danhMuc, luong, donVi, hanDung, viTri` | Khi thêm/sửa | Lượng thêm > 0; hạn là ngày hợp lệ. Lô quá hạn nhập để đối soát phải được xác nhận và không là tồn khả dụng. |
| Vào | `phanBoLo[], luongDaDung, lyDo, maBienDong` | Khi giảm/điều chỉnh | Không vượt tồn; khóa biến động chống trừ trùng. |
| Vào | `boLoc, maThongBao` | Không | Chỉ đọc dữ liệu cùng phạm vi. |
| Ra | `loKho[], trangThaiHan` | Theo nhánh thành công | Dữ liệu hiện tại, lượng không âm. |
| Ra | `bienDongTon, lichSu` | Theo nhánh thành công | Phân biệt nhập, sử dụng, hết hạn, lý do khác, nhập sai. |
| Ra | `suKienKiemTraHan` | Theo nhánh thành công | Tham chiếu lô/hạn mới cho INT-01, không phải UC. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-07 — Quản lý kho thực phẩm
start
:Mở kho hoặc lô từ thông báo;
:Kiểm tra quyền, tải phiên bản hiện tại;
if (Chỉ xem, lọc hoặc bảo quản?) then (Có)
 :Hiển thị dữ liệu, không ghi tồn;
else (Thay đổi)
 if (Sử dụng hoặc loại bỏ?) then (Có)
  :Nhập lượng và nguyên nhân; phân bổ lô;
 else (Thêm hoặc sửa)
  :Nhập thông tin lô và chênh lệch cần điều chỉnh;
 endif
 :Kiểm tra dữ liệu, quyền, phiên bản và xác nhận;
 if (Hợp lệ?) then (Có)
  :Lưu biến động nguyên tử, không tồn âm;
  :Nếu thêm hoặc sửa hạn, gửi kiểm tra INT-01;
 else (Không)
  :Không ghi; yêu cầu sửa hoặc tải lại;
 endif
endif
stop
@enduml
```

## 4.8. Đặc tả UC-08: Quản lý kế hoạch bữa ăn

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-08 |
| **Tên Use Case** | Quản lý kế hoạch bữa ăn |
| **Tác nhân chính** | Người nội trợ |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Duy trì thực đơn ngày/tuần phù hợp với món ăn, khẩu phần và nhu cầu của gia đình. |
| **Mô tả ngắn** | Tạo ngày/tuần; xem/sửa/xóa; gắn/thay món, đổi khẩu phần và xác nhận; dùng gợi ý từ UC-11 hoặc thư viện UC-10 theo lựa chọn. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Tạo ngày/tuần; xem/sửa/xóa; gắn/thay món, đổi khẩu phần và xác nhận; dùng gợi ý từ UC-11 hoặc thư viện UC-10 theo lựa chọn. |
| **Tiền điều kiện** | Có phiên người dùng và phạm vi hợp lệ; cập nhật/xóa cần kế hoạch tồn tại và có quyền. |
| **Kích hoạt** | Người nội trợ chọn lập ngày/tuần hoặc mở kế hoạch. |
| **Hậu điều kiện thành công** | Kế hoạch Nháp hoặc Đã xác nhận được lưu; bản xem không đổi dữ liệu. Không giữ chỗ/trừ tồn. Danh sách chỉ sinh sau xác nhận qua UC-09. |
| **Hậu điều kiện thất bại** | Không lưu kế hoạch sai; lỗi tạo danh sách sau khi kế hoạch đã lưu không xóa kế hoạch; báo rõ danh sách chưa được tạo. |
| **Yêu cầu liên quan** | FR-11, FR-12 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-05, BR-06, BR-11, BR-12 |
| **Giả định liên quan** | GT-09, GT-16, GT-26 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người nội trợ | Chọn phạm vi, chế độ ngày/tuần và ngày bắt đầu/kết thúc. |
| 2 | Hệ thống | Hiển thị các bữa sáng/trưa/tối; bữa phụ là lựa chọn bổ sung, không bắt điền đủ tất cả bữa. |
| 3 | Người nội trợ | Gắn công thức vào bữa và nhập khẩu phần; có thể tra cứu UC-10 hoặc yêu cầu UC-11 rồi chọn kết quả. |
| 4 | Hệ thống | Kiểm tra công thức có quyền dùng, khẩu phần dương, ngày và định lượng; tính nhu cầu theo ngày nấu, không trừ tồn. |
| 5 | Người nội trợ | Chọn lưu Nháp hoặc xác nhận kế hoạch. |
| 6 | Hệ thống | Lưu kế hoạch và phiên bản; hiển thị bảng nguyên liệu thiếu. Tại EP_THIEU, cung cấp bước xác nhận tạo/cập nhật danh sách qua UC-09. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Xem theo ngày/tuần: chỉ hiển thị kế hoạch có quyền, không bắt người dùng chọn lại công thức. |
| A2 | Cập nhật: thêm/xóa bữa, thay món, đổi khẩu phần; kiểm tra phiên bản và tính lại bảng thiếu; người dùng xác nhận danh sách khi muốn đồng bộ bằng UC-09. |
| A3 | Xóa: xác nhận ẩn kế hoạch; giữ liên kết lịch sử và danh sách đã sinh. Không tự xóa dòng đã mua hoặc bù tồn. |
| A4 | Không dùng AI: chọn món thủ công qua UC-10; việc lập kế hoạch không phụ thuộc dịch vụ AI luôn khả dụng. |
| A5 | EP_THIEU: có thiếu và người dùng đồng ý tạo danh sách; UC-09 tự tính/sinh sau xác nhận. Nếu chưa đồng ý, chỉ giữ bảng thiếu, không tạo danh sách ngầm. |
| E1 | Công thức mất quyền/ngừng sử dụng hoặc định lượng thiếu: yêu cầu thay hoặc bổ sung dữ liệu trước khi xác nhận tính nhu cầu. |
| E2 | Phiên bản kế hoạch thay đổi: tải lại; không ghi đè. |
| E3 | Lỗi UC-09 sau khi lưu kế hoạch: giữ kế hoạch, đánh dấu kết quả tạo danh sách chưa thành công và cho thử lại cùng khóa. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `phamVi, loaiKeHoach, tuNgay, denNgay` | Khi tạo | Theo ngày hoặc tuần, khoảng ngày hợp lệ. |
| Vào | `buaAn[]` | Khi lưu | Ngày/buổi, mã công thức, khẩu phần > 0; ít nhất một bữa có món. |
| Vào | `maKeHoach, phienBan, thaoTac` | Khi thao tác kế hoạch có sẵn | Kiểm tra quyền, trạng thái và phiên bản. |
| Ra | `keHoach, phienBanMoi` | Theo nhánh thành công | Nháp/Đã xác nhận; không phát sinh trạng thái hoàn thành mới. |
| Ra | `bangNhuCau, bangThieu` | Theo nhánh thành công | Theo ngày nấu và lượng tồn khả dụng; chưa giữ chỗ kho. |
| Ra | `maDanhSach` | Theo nhánh thành công | Chỉ có nếu UC-09 được xác nhận và thành công. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-08 — Quản lý kế hoạch bữa ăn
start
:Chọn ngày hoặc tuần, phạm vi;
if (Xem hoặc xóa?) then (Có)
 :Hiển thị hoặc xác nhận ẩn, giữ lịch sử;
else (Tạo hoặc sửa)
 :Chọn món từ thư viện hoặc gợi ý đã hậu kiểm;
 :Điều chỉnh bữa, ngày, khẩu phần;
 :Kiểm tra dữ liệu, quyền và phiên bản;
 if (Hợp lệ?) then (Có)
  :Lưu Nháp hoặc Đã xác nhận, không trừ kho;
  :Hiển thị nguyên liệu thiếu;
  if (Có thiếu và người dùng xác nhận - EP_THIEU?) then (Có)
   :Thực hiện UC-09;
  else (Không)
   :Giữ kế hoạch, không sinh danh sách;
  endif
 else (Không)
  :Báo lỗi, giữ phiên bản trước;
 endif
endif
stop
@enduml
```

## 4.9. Đặc tả UC-09: Tạo danh sách từ nguyên liệu còn thiếu

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-09 |
| **Tên Use Case** | Tạo danh sách từ nguyên liệu còn thiếu |
| **Tác nhân chính** | Người nội trợ |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Biến phần nguyên liệu thiếu của thực đơn thành danh sách mua sắm đã được xác nhận. |
| **Mô tả ngắn** | Người dùng chọn đích và xác nhận phần thiếu; hệ thống tổng hợp và sinh tự động theo kế hoạch. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Người dùng chọn đích và xác nhận phần thiếu; hệ thống tổng hợp và sinh tự động theo kế hoạch. |
| **Tiền điều kiện** | Có phiên, quyền trên kế hoạch và danh sách đích cùng phạm vi; kế hoạch có món với định lượng chuẩn. |
| **Kích hoạt** | Người nội trợ xác nhận tạo/cập nhật danh sách thiếu tại EP_THIEU hoặc từ kế hoạch đã lưu. |
| **Hậu điều kiện thành công** | Danh sách mới Đang lập hoặc các dòng Chưa mua do kế hoạch sinh được cập nhật; không trùng dòng, không sửa dòng Đã mua, không giữ chỗ/trừ kho. |
| **Hậu điều kiện thất bại** | Không lưu một phần danh sách; nếu thiếu dữ liệu/quy đổi, trả bảng không thể tính và yêu cầu chỉnh; không giả định lượng thiếu bằng 0. |
| **Yêu cầu liên quan** | FR-13 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-06, BR-11, BR-12 |
| **Giả định liên quan** | GT-09, GT-14, GT-16 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người nội trợ | Chọn kế hoạch nguồn, tạo mới hoặc gộp vào danh sách hiện có cùng phạm vi. |
| 2 | Hệ thống | Đọc phiên bản kế hoạch, công thức, kho và danh sách đích; nhân định lượng theo khẩu phần. |
| 3 | Hệ thống | Sắp nhu cầu theo ngày nấu; phân bổ tạm mỗi lượng tồn còn hạn đến ngày nấu một lần, ưu tiên FEFO. Lượng thiếu bằng max(0, nhu cầu trừ lượng đã phân bổ); không giữ chỗ kho. |
| 4 | Hệ thống | Hiển thị bảng thiếu và thay đổi dự kiến. Chỉ cập nhật dòng nguồn kế hoạch; không cộng dồn lần chạy trước, không xóa dòng thêm tay. |
| 5 | Người nội trợ | Kiểm tra, chọn đích và xác nhận ghi danh sách. |
| 6 | Hệ thống | Kiểm tra lại quyền, phiên bản và khóa yêu cầu; nếu dữ liệu đổi thì tính lại và yêu cầu xác nhận mới. |
| 7 | Hệ thống | Lưu nguyên tử danh sách/dòng thiếu với liên kết kế hoạch; trả kết quả và phát đồng bộ. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Không thiếu: trả kết quả đủ nguyên liệu; không tạo danh sách rỗng. |
| A2 | Gộp: cập nhật phần lượng Chưa mua gắn kế hoạch; các dòng thủ công giữ nguyên và được hiển thị để tránh người dùng đặt trùng. Không coi nhu cầu chưa mua trong danh sách là tồn kho. |
| A3 | Thực hiện lại cùng khóa/cùng phiên bản: trả kết quả cũ. Thay đổi kế hoạch: tính lại lượng đích, không cộng thêm lượng cũ; bỏ dòng nguồn đã hết nhu cầu nếu chưa mua. |
| A4 | Dòng nguồn đã mua: giữ lịch sử và lô; tồn kho mới đã phản ánh lượng mua. Nếu vẫn thiếu, tạo phần nhu cầu còn thiếu riêng, không sửa giao dịch cũ. |
| E1 | Đơn vị không quy đổi được hoặc công thức không có định lượng: liệt kê mục lỗi; không tạo danh sách sai. |
| E2 | Kho/kế hoạch/danh sách đổi hoặc mất quyền: không ghi; tải bản mới, hiển thị chênh lệch và xác nhận lại. |
| E3 | Lỗi lưu/mất phản hồi: hoàn tác khi chưa commit; thử lại cùng khóa nếu chưa biết trạng thái, tránh sinh trùng. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `maKeHoach, phienBanKeHoach` | Có | Kế hoạch có ít nhất một bữa với công thức hợp lệ. |
| Vào | `cheDoDich, maDanhSachDich` | Có theo chế độ | Tạo mới hoặc gộp; gộp cần danh sách cùng phạm vi có quyền sửa. |
| Vào | `xacNhanThieu, cacPhienBan, maYeuCau` | Khi ghi | Bảng đã xem, phiên bản nguồn và đích, khóa chống lặp. |
| Ra | `bangThieu` | Theo nhánh thành công | Mã nguyên liệu, lượng, đơn vị, ngày cần dùng và nguồn kế hoạch. |
| Ra | `maDanhSach, dongDaTaoHoacCapNhat` | Theo nhánh thành công | Bảo toàn dòng đã mua/thủ công và lịch sử. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-09 — Tạo danh sách từ nguyên liệu còn thiếu
start
:Chọn kế hoạch và đích danh sách;
:Đọc nhu cầu, kho và phiên bản;
:Quy đổi; phân bổ tồn còn hạn theo ngày nấu;
if (Đủ dữ liệu tính?) then (Có)
 if (Có thiếu?) then (Có)
  :Hiển thị bảng thiếu và thay đổi dự kiến;
  :Người dùng xác nhận;
  :Kiểm tra lại phiên bản và khóa yêu cầu;
  if (Không đổi và hợp lệ?) then (Có)
   :Ghi danh sách nguyên tử, chống trùng;
  else (Không)
   :Tính lại và yêu cầu xác nhận mới;
  endif
 else (Không)
  :Thông báo đủ nguyên liệu, không tạo danh sách;
 endif
else (Không)
 :Liệt kê mục không thể quy đổi;
endif
stop
@enduml
```

## 4.10. Đặc tả UC-10: Khám phá công thức món ăn

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-10 |
| **Tên Use Case** | Khám phá công thức món ăn |
| **Tác nhân chính** | Người dùng |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Tìm và hiểu một công thức phù hợp cùng lượng nguyên liệu sẵn có và cần bổ sung. |
| **Mô tả ngắn** | Tìm theo nguyên liệu/tên, lọc khẩu vị/dị ứng/ràng buộc, xem hướng dẫn và nguyên liệu bổ sung; nối tới lưu, lập kế hoạch hoặc ghi sử dụng theo lựa chọn. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Tìm theo nguyên liệu/tên, lọc khẩu vị/dị ứng/ràng buộc, xem hướng dẫn và nguyên liệu bổ sung; nối tới lưu, lập kế hoạch hoặc ghi sử dụng theo lựa chọn. |
| **Tiền điều kiện** | Có phiên người dùng; công thức/nguồn dữ liệu được phép truy cập. Không bắt buộc kho có nguyên liệu để xem thư viện. |
| **Kích hoạt** | Người dùng tìm công thức, mở công thức đã lưu hoặc xem gợi ý đã hậu kiểm từ UC-11. |
| **Hậu điều kiện thành công** | Hiển thị công thức và nguyên liệu sẵn có/cần bổ sung theo lượng và khẩu phần; không tạo mua, không tự trừ kho. |
| **Hậu điều kiện thất bại** | Không hiển thị công thức ngoài quyền hoặc kết quả đối chiếu giả; lỗi đọc được báo rõ, không đổi tồn. |
| **Yêu cầu liên quan** | FR-14, FR-16, FR-17 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-05, BR-06, BR-07 |
| **Giả định liên quan** | GT-09, GT-10, GT-15, GT-18 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người dùng | Chọn nguyên liệu từ kho hoặc nhập từ khóa/tiêu chí tra cứu. |
| 2 | Hệ thống | Tìm trong thư viện được phép dùng; lọc ràng buộc cứng, xếp theo nguyên liệu phù hợp. |
| 3 | Người dùng | Chọn công thức và số khẩu phần. |
| 4 | Hệ thống | Tải định lượng, hướng dẫn, nguồn công thức và thẻ dị ứng; công thức AI phải là kết quả đã hậu kiểm. |
| 5 | Hệ thống | Đối chiếu từng lượng cần với kho khả dụng ở phạm vi hiện tại; nguyên liệu người dùng nhập để tìm không được coi là tồn kho. |
| 6 | Hệ thống | Hiển thị công thức, phần sẵn có/thiếu và lựa chọn EP_LUU; không thay đổi lượng tồn. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Mở trực tiếp từ yêu thích/kế hoạch/AI: bỏ bước tìm kiếm, vẫn kiểm tra quyền và đối chiếu với kho hiện tại. |
| A2 | Đổi khẩu phần: tính lại định lượng và lượng thiếu; không cập nhật kế hoạch nếu chưa có xác nhận tại UC-08. |
| A3 | EP_LUU: người dùng chọn lưu/bỏ lưu hoặc đánh dấu món phổ biến; thực hiện UC-12. |
| A4 | Đã nấu: người dùng chuyển sang nhánh ghi sử dụng của UC-07; công thức chỉ đề xuất lượng, người dùng phải xác nhận lượng thực tế. |
| A5 | Muốn lập thực đơn hoặc mua phần thiếu: chuyển UC-08, sau đó UC-09 trên kế hoạch; không tự sinh mua chỉ vì mở công thức. |
| E1 | Không có kết quả: hiển thị rỗng và đề nghị đổi tiêu chí hoặc chủ động yêu cầu UC-11, không tự gửi dữ liệu AI. |
| E2 | Công thức ngừng sử dụng/mất quyền: không dùng làm món mới, nêu lý do; lịch sử vẫn có bản tham chiếu. |
| E3 | Không đủ dữ liệu dị ứng/định lượng: nêu rõ không thể xác minh hoặc tính lượng thiếu, không tuyên bố an toàn. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `nguyenLieuTimKiem[], tuKhoa, boLoc` | Không nếu mở trực tiếp | Không làm tăng tồn; bộ lọc cứng không bị nới lỏng âm thầm. |
| Vào | `maCongThuc, khauPhan, phamVi` | Khi xem chi tiết | Khẩu phần > 0; công thức đúng quyền. |
| Vào | `ngayDuKienNau` | Không | Nếu có thì tồn phải còn hạn đến ngày đó. |
| Ra | `congThuc[], huongDan` | Theo nhánh thành công | Kèm nguồn và định lượng theo khẩu phần. |
| Ra | `doiChieuNguyenLieu` | Theo nhánh thành công | Lượng có/thiếu, đơn vị và cảnh báo chưa xác minh. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-10 — Khám phá công thức món ăn
start
:Tìm hoặc mở công thức;
:Kiểm tra quyền và ràng buộc;
if (Có công thức hợp lệ?) then (Có)
 :Nhập khẩu phần, đối chiếu kho hiện tại;
 :Hiển thị hướng dẫn và nguyên liệu có/thiếu;
 if (Lưu hoặc đánh dấu - EP_LUU?) then (Có)
  :Thực hiện UC-12;
 else (Không)
  :Giữ dữ liệu kho không đổi;
 endif
else (Không)
 :Thông báo không có kết quả hoặc dữ liệu chưa xác minh;
endif
stop
@enduml
```

## 4.11. Đặc tả UC-11: Gợi ý món ăn bằng AI

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-11 |
| **Tên Use Case** | Gợi ý món ăn bằng AI |
| **Tác nhân chính** | Người nội trợ |
| **Tác nhân phụ** | Dịch vụ AI/LLM (hỗ trợ sinh ứng viên) |
| **Mục tiêu** | Nhận gợi ý món ăn khả thi từ kho thực và ràng buộc người ăn đã được hậu kiểm. |
| **Mô tả ngắn** | Gợi ý theo kho, khẩu vị, dị ứng, dinh dưỡng; ưu tiên nguyên liệu sắp hết hạn; AI bên ngoài chỉ hỗ trợ sinh ứng viên. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Gợi ý theo kho, khẩu vị, dị ứng, dinh dưỡng; ưu tiên nguyên liệu sắp hết hạn; AI bên ngoài chỉ hỗ trợ sinh ứng viên. |
| **Tiền điều kiện** | Có phiên người dùng, phạm vi có quyền, ít nhất một nguyên liệu khả dụng và bộ ràng buộc người ăn có thể kiểm tra. Dịch vụ AI có thể lỗi nên cần dự phòng. |
| **Kích hoạt** | Người nội trợ chủ động yêu cầu gợi ý món ăn. |
| **Hậu điều kiện thành công** | Chỉ hiển thị ứng viên đã hậu kiểm; phần thiếu được gắn nhãn, không trở thành tồn kho; không tự lưu kế hoạch hoặc trừ kho. |
| **Hậu điều kiện thất bại** | Không hiển thị đầu ra AI chưa kiểm tra. Nếu dự phòng không có kết quả thì báo rõ; không bịa gợi ý để che lỗi. |
| **Yêu cầu liên quan** | FR-12, FR-17 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-05, BR-07 |
| **Giả định liên quan** | GT-09, GT-10, GT-15, GT-18 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người nội trợ | Chọn người ăn, khẩu phần, ưu tiên và xác nhận yêu cầu gợi ý. |
| 2 | Hệ thống | Đọc lô còn hạn trong phạm vi, số lượng, đơn vị và ràng buộc được phép dùng; hợp nhất dị ứng người ăn, không gửi danh tính thừa. |
| 3 | Hệ thống | Chuẩn hóa yêu cầu qua AI Facade; gửi dữ liệu tối thiểu đến Dịch vụ AI/LLM. |
| 4 | Dịch vụ AI/LLM | Trả ứng viên món ăn, nguyên liệu/định lượng, khẩu phần, bước chế biến và thông tin liên quan. |
| 5 | Hệ thống | Kiểm tra cấu trúc, tên nguyên liệu, đơn vị, định lượng, dị ứng và ràng buộc cứng. Nguyên liệu chưa xác định được không được coi là an toàn; loại ứng viên không xác minh được. |
| 6 | Hệ thống | Đối chiếu kho thực: không có/không đủ thì gắn cần bổ sung; loại món vi phạm; xếp hạng phần còn lại theo khẩu vị và tận dụng lô sắp hết hạn. |
| 7 | Hệ thống | Hiển thị món đã hậu kiểm, nguồn AI, nguyên liệu có/thiếu, cảnh báo và giới hạn đánh giá dinh dưỡng; không ghi kho. |
| 8 | Người nội trợ | Chọn xem UC-10, lưu UC-12 hoặc lập kế hoạch UC-08; mỗi hành động cần xác nhận riêng, không mặc định người dùng đã nấu. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | AI lỗi/quá hạn: dùng thư viện nội bộ với cùng kiểm tra ràng buộc và đối chiếu kho; thông báo đang dùng dự phòng, không giả làm kết quả AI. |
| A2 | Kho thay đổi trước lúc hiển thị: đọc lại phần liên quan và hậu kiểm; gắn thời điểm dữ liệu. Trước thao tác sử dụng vẫn kiểm tra lại trong UC-07. |
| A3 | Nguyên liệu hợp lệ nhưng chưa có trong kho: chỉ xuất hiện ở cần bổ sung; người dùng phải mua/nhập thật qua UC-06 hoặc UC-07 mới thành tồn. |
| E1 | Kho rỗng hoặc không có lô còn hạn: báo thiếu dữ liệu gợi ý từ kho; có thể chủ động tra cứu UC-10, không tự tạo nguyên liệu. |
| E2 | Người ăn chưa đủ dữ liệu/ràng buộc chưa chuẩn hóa: yêu cầu làm rõ, không tự bỏ dị ứng hoặc khẳng định món an toàn. |
| E3 | Tất cả ứng viên bị loại: trả không có món phù hợp, có thể thử thư viện; tuyệt đối không nới lỏng ràng buộc cứng. |
| E4 | AI trả văn bản không đúng cấu trúc hoặc nội dung yêu cầu sửa kho/quyền: coi là dữ liệu không tin cậy, từ chối thực thi và ghi lỗi không chứa dữ liệu nhạy cảm. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `phamVi, nguoiAn[], khauPhan` | Có | Người ăn và hồ sơ chỉ truy cập khi có quyền; khẩu phần > 0. |
| Vào | `uuTienSapHetHan, rangBuocBoSung` | Không | Không được bỏ ràng buộc cứng đã xác nhận. |
| Vào | `tonKhoHienTai, rangBuocDaChuanHoa` | Hệ thống đọc | Lô còn hạn và lượng thực tế; chỉ gửi dữ liệu tối thiểu ra AI. |
| Ra | `goiYDaHauKiem[]` | Theo nhánh thành công | Công thức, nguồn, nguyên liệu có/thiếu, giải thích ưu tiên. |
| Ra | `ketQuaKiemTra, nguonDuPhong` | Theo nhánh thành công | Cảnh báo thiếu dữ liệu hoặc lý do không có kết quả; không phải tư vấn dinh dưỡng định lượng. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-11 — Gợi ý món ăn bằng AI
start
:Người dùng yêu cầu gợi ý, chọn người ăn và khẩu phần;
:Đọc kho thực và ràng buộc được phép dùng;
if (Đủ dữ liệu?) then (Có)
 :AI Facade gửi yêu cầu tối thiểu đến AI/LLM;
 if (Có phản hồi hợp lệ?) then (Có)
  :Nhận ứng viên;
 else (Không)
  :Lấy ứng viên thư viện, báo chế độ dự phòng;
 endif
 :Kiểm tra cấu trúc, nguyên liệu, định lượng, dị ứng;
 :Loại món vi phạm hoặc không xác minh được;
 :Đối chiếu kho; tách phần cần bổ sung;
 if (Còn món phù hợp?) then (Có)
  :Hiển thị gợi ý đã hậu kiểm;
  :Chờ người dùng chọn UC-10, UC-12 hoặc UC-08;
 else (Không)
  :Báo không có món phù hợp;
 endif
else (Không)
 :Yêu cầu bổ sung dữ liệu, không tự bịa tồn;
endif
stop
@enduml
```

## 4.12. Đặc tả UC-12: Quản lý công thức cá nhân

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-12 |
| **Tên Use Case** | Quản lý công thức cá nhân |
| **Tác nhân chính** | Người dùng |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Duy trì bộ sưu tập công thức và món thường dùng để truy cập lại thuận tiện. |
| **Mô tả ngắn** | Xem/tìm trong bộ sưu tập, lưu/bỏ lưu yêu thích, lưu bản AI đã hậu kiểm, đánh dấu/bỏ dấu món phổ biến cá nhân/nhóm; không quản trị thư viện chung. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Xem/tìm trong bộ sưu tập, lưu/bỏ lưu yêu thích, lưu bản AI đã hậu kiểm, đánh dấu/bỏ dấu món phổ biến cá nhân/nhóm; không quản trị thư viện chung. |
| **Tiền điều kiện** | Có phiên người dùng; có quyền xem công thức và quyền ghi trong phạm vi áp dụng cờ phổ biến. |
| **Kích hoạt** | Người dùng mở bộ sưu tập, chọn lưu từ UC-11 hoặc thao tác EP_LUU khi xem UC-10. |
| **Hậu điều kiện thành công** | Bộ sưu tập/cờ được cập nhật đúng phạm vi; lưu công thức AI tạo bản riêng có nguồn; không đổi tồn hay phát sinh lượt nấu. |
| **Hậu điều kiện thất bại** | Không lưu một phần công thức AI hoặc cờ sai phạm vi; bộ sưu tập trước đó được giữ. |
| **Yêu cầu liên quan** | FR-15 |
| **Quy tắc nghiệp vụ** | BR-01, BR-05, BR-09, BR-12 |
| **Giả định liên quan** | GT-11, GT-18, GT-19, GT-27 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người dùng | Mở công thức hoặc bộ sưu tập, chọn lưu. |
| 2 | Hệ thống | Kiểm tra quyền và nguồn; nếu AI thì kiểm tra đối tượng đã hậu kiểm, định lượng và hướng dẫn đầy đủ. |
| 3 | Người dùng | Xác nhận lưu vào bộ sưu tập cá nhân. |
| 4 | Hệ thống | Lưu liên kết yêu thích duy nhất theo tài khoản/công thức; bản AI lưu riêng kèm nguồn, không tự đưa vào thư viện chung. |
| 5 | Hệ thống | Hiển thị bộ sưu tập đã cập nhật. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Bỏ yêu thích: xóa liên kết cá nhân, không xóa công thức chung hoặc liên kết kế hoạch. |
| A2 | Đánh dấu món phổ biến: chọn phạm vi cá nhân/nhóm có quyền, bật/tắt cờ; không dùng như xếp hạng toàn hệ thống hoặc lượt tiêu thụ. |
| A3 | Xem/lọc bộ sưu tập: hiển thị mục hiện hành; công thức ngừng sử dụng vẫn có dấu hiệu lịch sử, không gợi ý dùng mới. |
| A4 | Lưu lặp cùng công thức/nguồn: trả liên kết hiện có, không nhân bản bộ sưu tập. |
| E1 | Mất quyền hoặc công thức bị gỡ: từ chối thay đổi, giữ thông tin lịch sử được phép xem. |
| E2 | Bản AI chưa hậu kiểm/thiếu dữ liệu: yêu cầu kiểm tra trước khi lưu làm công thức sử dụng. |
| E3 | Lỗi lưu/xung đột cờ: tải lại giá trị hiện hành, không lật cờ hai lần khi thử lại. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `maCongThuc, thaoTac` | Có | Lưu/bỏ lưu/đặt cờ phổ biến; gửi giá trị đích thay vì lệnh đảo mù. |
| Vào | `phamVi, phienBan` | Theo nhánh | Yêu thích luôn cá nhân; phổ biến theo phạm vi có quyền. |
| Vào | `banCongThucAI` | Khi lưu AI | Nguồn, định lượng, khẩu phần và hướng dẫn đã hậu kiểm. |
| Ra | `boSuuTap, coPhoBien` | Theo nhánh thành công | Phạm vi và giá trị hiện hành. |
| Ra | `maCongThucCaNhan` | Theo nhánh thành công | Nếu tạo bản lưu AI; không công khai tự động. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-12 — Quản lý công thức cá nhân
start
:Mở bộ sưu tập hoặc chọn lưu công thức;
:Kiểm tra quyền, nguồn và dữ liệu công thức;
if (Hợp lệ?) then (Có)
 if (Công thức AI mới?) then (Có)
  :Lưu bản cá nhân đã hậu kiểm kèm nguồn;
 endif
 :Ghi giá trị yêu thích hoặc phổ biến theo phạm vi;
 :Trả trạng thái, không ghi lượt nấu;
else (Không)
 :Từ chối hoặc yêu cầu bổ sung kiểm tra;
endif
stop
@enduml
```

## 4.13. Đặc tả UC-13: Phân tích và báo cáo tiêu thụ thực phẩm

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-13 |
| **Tên Use Case** | Phân tích và báo cáo tiêu thụ thực phẩm |
| **Tác nhân chính** | Người nội trợ |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Đánh giá mua sắm, tiêu thụ và lãng phí để điều chỉnh kế hoạch của hộ gia đình. |
| **Mô tả ngắn** | Xem thực phẩm đã mua, xu hướng sử dụng, lô quá hạn còn tồn, lượng đã loại bỏ do hết hạn; lọc theo ngày, danh mục và nhóm. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Xem thực phẩm đã mua, xu hướng sử dụng, lô quá hạn còn tồn, lượng đã loại bỏ do hết hạn; lọc theo ngày, danh mục và nhóm. |
| **Tiền điều kiện** | Có phiên người dùng và quyền đọc báo cáo phạm vi cá nhân/nhóm. |
| **Kích hoạt** | Người nội trợ mở báo cáo, chọn thời gian và phạm vi. |
| **Hậu điều kiện thành công** | Hiển thị số liệu mua, sử dụng, lãng phí hết hạn đúng phạm vi/thời gian/đơn vị; không đổi giao dịch gốc. |
| **Hậu điều kiện thất bại** | Lỗi truy vấn không bị hiển thị thành số 0; không có dữ liệu là kết quả rỗng hợp lệ, không phải lỗi. |
| **Yêu cầu liên quan** | FR-18, FR-19, FR-20 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-08 |
| **Giả định liên quan** | GT-08, GT-12, GT-17 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Người nội trợ | Chọn phạm vi, khoảng ngày và loại báo cáo. |
| 2 | Hệ thống | Kiểm tra quyền, khoảng ngày và đơn vị tổng hợp. |
| 3 | Hệ thống | Đọc giao dịch mua từ UC-06, biến động sử dụng/loại bỏ từ UC-07; loại bỏ bản ghi lặp theo khóa giao dịch. |
| 4 | Hệ thống | Tổng hợp theo thực phẩm và đơn vị chuẩn; không cộng khối lượng với thể tích hay số đếm không quy đổi được. |
| 5 | Hệ thống | Hiển thị mua, sử dụng, loại bỏ do hết hạn riêng; các lô quá hạn còn tồn là cảnh báo riêng, chưa tính là lãng phí đã ghi nhận. |
| 6 | Người nội trợ | Điều chỉnh bộ lọc hoặc xem chi tiết số liệu có quyền để lập kế hoạch mua tiếp theo. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Không có giao dịch trong kỳ: hiển thị bảng rỗng/0 kèm nhãn không có phát sinh. |
| A2 | Nhập thủ công không có giao dịch mua: thể hiện nguồn nhập khác nếu cần, không tính vào thực phẩm đã mua qua danh sách. |
| A3 | Loại bỏ do hư hỏng/lý do khác hoặc điều chỉnh nhập sai: tách riêng, không đưa vào báo cáo lãng phí do hết hạn. |
| A4 | Danh mục bị ngừng dùng/tài khoản vô hiệu hóa: lịch sử vẫn được tính theo phạm vi và mốc giao dịch, không mất dữ liệu. |
| E1 | Khoảng ngày không hợp lệ hoặc mất quyền nhóm: yêu cầu sửa/từ chối. |
| E2 | Thiếu quy đổi: trình bày từng đơn vị riêng và cảnh báo, không tính một tổng sai. |
| E3 | Lỗi nguồn dữ liệu: thông báo chưa tải được báo cáo; không hiển thị kết quả cũ như dữ liệu vừa cập nhật. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `phamVi, tuNgay, denNgay, loaiBaoCao` | Có | Từ ngày ≤ đến ngày; kiểm tra quyền mỗi lần truy vấn. |
| Vào | `danhMuc, donViTongHop` | Không | Chỉ quy đổi tương thích theo BR-02. |
| Ra | `bangMua, bangSuDung, bangLangPhi` | Theo nhánh thành công | Theo thời gian/thực phẩm/đơn vị; truy vết được giao dịch. |
| Ra | `loQuaHanConTon, mocDuLieu` | Theo nhánh thành công | Tách khỏi lãng phí đã xác nhận. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-13 — Phân tích và báo cáo tiêu thụ thực phẩm
start
:Chọn phạm vi, kỳ và bộ lọc;
:Kiểm tra quyền và ngày;
if (Hợp lệ?) then (Có)
 :Đọc mua, sử dụng và loại bỏ;
 :Chuẩn hóa đơn vị tương thích;
 :Tách quá hạn còn tồn khỏi lãng phí đã ghi;
 :Hiển thị bảng và dữ liệu chi tiết;
else (Không)
 :Báo lỗi, không hiển thị dữ liệu ngoài quyền;
endif
stop
@enduml
```

## 4.14. Đặc tả UC-14: Quản lý dữ liệu nền và nội dung

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-14 |
| **Tên Use Case** | Quản lý dữ liệu nền và nội dung |
| **Tác nhân chính** | Quản trị viên |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Duy trì bộ dữ liệu nền và nội dung hợp lệ, nhất quán để các chức năng nghiệp vụ sử dụng. |
| **Mô tả ngắn** | Quản lý thực phẩm chuẩn, danh mục, đơn vị/quy đổi, hướng dẫn bảo quản, thư viện công thức và duyệt nội dung; không gộp quản trị tài khoản. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Quản lý thực phẩm chuẩn, danh mục, đơn vị/quy đổi, hướng dẫn bảo quản, thư viện công thức và duyệt nội dung; không gộp quản trị tài khoản. |
| **Tiền điều kiện** | Có phiên Quản trị viên. Đối tượng chỉnh sửa có phiên bản; kiểm duyệt cần mục chờ xử lý. |
| **Kích hoạt** | Quản trị viên mở dữ liệu nền hoặc hàng đợi kiểm duyệt. |
| **Hậu điều kiện thành công** | Danh mục/đơn vị/công thức chuẩn hoặc quyết định kiểm duyệt được lưu; tham chiếu lịch sử bảo toàn; nội dung riêng không tự công khai. |
| **Hậu điều kiện thất bại** | Không ghi dữ liệu chuẩn dở dang hoặc tự sửa hàng loạt số lượng lịch sử; quyết định chưa lưu vẫn ở trạng thái trước. |
| **Yêu cầu liên quan** | FR-23, FR-24 |
| **Quy tắc nghiệp vụ** | BR-01, BR-02, BR-09, BR-12 |
| **Giả định liên quan** | GT-12, GT-18, GT-19, GT-27 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Quản trị viên | Chọn loại dữ liệu, tạo mới hoặc mở bản ghi để cập nhật. |
| 2 | Hệ thống | Hiển thị dữ liệu, phiên bản, các tham chiếu và ràng buộc của loại đối tượng. |
| 3 | Quản trị viên | Nhập/sửa tên, danh mục, đơn vị hoặc nội dung công thức, rồi xem bản thay đổi. |
| 4 | Hệ thống | Kiểm tra tính duy nhất, đơn vị/hệ số, định lượng và tham chiếu; hiển thị ảnh hưởng dự kiến. |
| 5 | Quản trị viên | Xác nhận lưu. |
| 6 | Hệ thống | Lưu dữ liệu và audit log nguyên tử; tăng phiên bản, dùng dữ liệu mới cho các thao tác tiếp theo, không viết lại lịch sử cũ. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Danh mục/thực phẩm: quản lý tên, phân nhóm và hướng dẫn bảo quản; giá trị ngày bảo quản chỉ là gợi ý, không sửa hạn lô đã nhập. |
| A2 | Đơn vị: xác định đại lượng và hệ số > 0. Không tự quy đổi quả/bó/gói sang kg; thay tỷ lệ không được hồi tố giao dịch cũ, giữ phiên bản quy đổi. |
| A3 | Công thức: nhập khẩu phần gốc, nguyên liệu chuẩn với lượng > 0, bước chế biến và thẻ dị ứng. Không coi thiếu thẻ dị ứng là bằng chứng an toàn. |
| A4 | Xóa/ngừng dùng: có tham chiếu thì chỉ chuyển Ngừng sử dụng; không xóa dây chuyền kho/kế hoạch. Mục không tham chiếu có thể xóa sau xác nhận, có nhật ký. |
| A5 | Kiểm duyệt: xem mục Chờ kiểm duyệt, chọn Đã duyệt/Đã chuẩn hóa/Bị từ chối. Chuẩn hóa cần mã đích và kiểm tra đại lượng; từ chối cần lý do. Chỉ sửa liên kết có căn cứ, giữ nguồn và lịch sử. |
| A6 | Phê duyệt nội dung riêng: không tự đăng công thức cá nhân hay thông tin nhóm ra thư viện; cần căn cứ cho phép chia sẻ theo GT-27. |
| E1 | Tên trùng, đơn vị mâu thuẫn, thiếu định lượng hoặc liên kết không hợp lệ: từ chối, chỉ rõ trường sửa. |
| E2 | Mục đã được xử lý ở phiên khác: tải trạng thái mới, không ghi đè quyết định. |
| E3 | Lỗi lưu: hoàn tác dữ liệu cùng audit; không thông báo thành công nếu chưa commit. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `loaiDoiTuong, thaoTac, maDoiTuong, phienBan` | Theo nhánh | Tạo/sửa/ngừng dùng/xóa/kiểm duyệt. |
| Vào | `ten, danhMuc, donVi, daiLuong, heSo` | Theo loại | Định danh duy nhất; hệ số hợp lệ trong cùng đại lượng. |
| Vào | `khauPhanGoc, nguyenLieu[], buocNau[], theDiUng` | Khi công thức | Định lượng và khẩu phần dương; nguyên liệu chuẩn. |
| Vào | `maMucDuyet, quyetDinh, maChuanDich, lyDo` | Khi kiểm duyệt | Mã đích khi chuẩn hóa; lý do khi từ chối. |
| Ra | `banGhiChuan, phienBanMoi` | Theo nhánh thành công | Đang sử dụng/Ngừng sử dụng; lịch sử không bị xóa. |
| Ra | `quyetDinhDuyet, auditLog` | Theo nhánh thành công | Trạng thái duyệt, người xử lý, lý do và ảnh hưởng. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-14 — Quản lý dữ liệu nền và nội dung
start
:Quản trị viên chọn đối tượng dữ liệu;
:Kiểm tra quyền, phiên bản và tham chiếu;
if (Kiểm duyệt?) then (Có)
 :Chọn duyệt, chuẩn hóa hoặc từ chối có lý do;
 :Kiểm tra mã đích và phạm vi công khai;
else (Danh mục, đơn vị, công thức)
 :Nhập dữ liệu; kiểm tra định lượng và quy đổi;
 if (Xóa nhưng đã có tham chiếu?) then (Có)
  :Đề nghị Ngừng sử dụng thay cho xóa;
 endif
endif
if (Hợp lệ và xác nhận?) then (Có)
 :Lưu dữ liệu và audit nguyên tử;
else (Không)
 :Giữ dữ liệu cũ, báo lỗi hoặc hủy;
endif
stop
@enduml
```

## 4.15. Đặc tả UC-15: Quản lý tài khoản người dùng

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-15 |
| **Tên Use Case** | Quản lý tài khoản người dùng |
| **Tác nhân chính** | Quản trị viên |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Quản lý vòng đời tài khoản người dùng mà không làm mất quyền hợp lệ và lịch sử liên quan. |
| **Mô tả ngắn** | Tìm/xem, tạo người dùng, sửa thông tin, khóa/mở khóa, vô hiệu hóa (xóa mềm); không tạo thêm Quản trị viên. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Tìm/xem, tạo người dùng, sửa thông tin, khóa/mở khóa, vô hiệu hóa (xóa mềm); không tạo thêm Quản trị viên. |
| **Tiền điều kiện** | Có phiên Quản trị viên; tài khoản mục tiêu có phiên bản nếu sửa/khóa/vô hiệu hóa. |
| **Kích hoạt** | Quản trị viên mở quản lý tài khoản và chọn hành động. |
| **Hậu điều kiện thành công** | Tài khoản được tạo/cập nhật đúng trạng thái; khóa/vô hiệu hóa thu hồi phiên; vô hiệu hóa trưởng nhóm thực hiện chuyển quyền hoặc ngừng nhóm theo GT-20. |
| **Hậu điều kiện thất bại** | Không thay đổi tài khoản/quyền một phần; không xóa dữ liệu lịch sử hộ gia đình. |
| **Yêu cầu liên quan** | FR-22 |
| **Quy tắc nghiệp vụ** | BR-01, BR-09, BR-12 |
| **Giả định liên quan** | GT-01, GT-12, GT-20 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Quản trị viên | Tìm tài khoản hoặc chọn tạo mới người dùng. |
| 2 | Hệ thống | Hiển thị thông tin được phép quản trị và trạng thái; không hiển thị mật khẩu. |
| 3 | Quản trị viên | Chọn hành động, nhập thay đổi hoặc lý do khóa/vô hiệu hóa. |
| 4 | Hệ thống | Kiểm tra định danh duy nhất, quyền và phiên bản; không cho xóa/khóa tài khoản quản trị duy nhất qua luồng này. |
| 5 | Quản trị viên | Xác nhận thay đổi và ảnh hưởng. |
| 6 | Hệ thống | Lưu tài khoản/audit; nếu khóa hoặc vô hiệu hóa thì thu hồi phiên ngay, kiểm tra quyền mỗi yêu cầu tiếp theo. |
| 7 | Hệ thống | Nếu vô hiệu hóa trưởng nhóm, chuyển cho thành viên hoạt động tham gia sớm nhất; nếu không còn ai thì ngừng nhóm, bảo toàn dữ liệu. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Tạo tài khoản: khởi tạo hồ sơ/phạm vi cá nhân và vai trò người dùng; không nhận ADMIN từ biểu mẫu tùy ý. |
| A2 | Sửa thông tin: kiểm tra định danh trùng; không chỉnh tùy tiện dữ liệu dị ứng riêng không thuộc mục tiêu quản trị tài khoản. |
| A3 | Khóa: trạng thái Bị khóa; mở khóa thành Hoạt động. Đã vô hiệu hóa không được tự mở lại bằng luồng mở khóa. |
| A4 | Tìm/xem: chỉ đọc thông tin phục vụ quản trị, không cấp quyền đọc kho cá nhân. |
| E1 | Tài khoản không tồn tại, phiên bản thay đổi hoặc thao tác lên quản trị duy nhất: từ chối có lý do. |
| E2 | Lỗi giao dịch chuyển quyền khi vô hiệu hóa: hoàn tác toàn bộ quyết định liên quan, không để nhóm hoạt động mất trưởng nhóm. |
| E3 | Yêu cầu lặp: trả trạng thái đích đã đạt; không tạo thêm tài khoản hoặc chuyển quyền lần hai. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `thaoTac, maTaiKhoan, phienBan` | Theo nhánh | Tạo mới không cần mã tài khoản; thao tác khác cần đối tượng tồn tại. |
| Vào | `hoTen, email, tenDangNhap` | Khi tạo/sửa | Định danh duy nhất, đúng định dạng. |
| Vào | `lyDo` | Khi khóa/vô hiệu hóa | Lưu audit, không chứa bí mật. |
| Ra | `taiKhoan, trangThai` | Theo nhánh thành công | Hoạt động/Bị khóa/Đã vô hiệu hóa. |
| Ra | `ketQuaThuHoiPhien, chuyenQuyenNhom, auditLog` | Theo nhánh thành công | Ảnh hưởng liên quan đã lưu nhất quán. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-15 — Quản lý tài khoản người dùng
start
:Quản trị viên chọn tài khoản và hành động;
:Kiểm tra quyền, định danh và phiên bản;
if (Được phép?) then (Có)
 :Hiển thị ảnh hưởng và yêu cầu xác nhận;
 :Lưu tài khoản và audit;
 if (Khóa hoặc vô hiệu hóa?) then (Có)
  :Thu hồi phiên;
 endif
 if (Vô hiệu hóa trưởng nhóm?) then (Có)
  :Chuyển quyền hoặc ngừng nhóm, giữ lịch sử;
 endif
 :Commit cùng các thay đổi liên quan;
else (Không)
 :Từ chối, không đổi dữ liệu;
endif
stop
@enduml
```

## 4.16. Đặc tả UC-16: Giám sát hệ thống và cảnh báo dữ liệu

| Thuộc tính | Nội dung |
|---|---|
| **Mã Use Case** | UC-16 |
| **Tên Use Case** | Giám sát hệ thống và cảnh báo dữ liệu |
| **Tác nhân chính** | Quản trị viên |
| **Tác nhân phụ** | Không có tác nhân hệ thống bên ngoài hỗ trợ riêng. |
| **Mục tiêu** | Đánh giá hoạt động hệ thống, chẩn đoán cảnh báo và ghi nhận việc xử lý có căn cứ. |
| **Mô tả ngắn** | Xem hiệu suất, mức sử dụng, lỗi dữ liệu, lỗi đồng bộ, AI và INT-01; lọc, xem chi tiết, ghi nhận hành động xử lý. |
| **Phạm vi** | Hệ thống đi chợ tiện lợi; core và AI cơ bản. |
| **Phạm vi hành vi** | Xem hiệu suất, mức sử dụng, lỗi dữ liệu, lỗi đồng bộ, AI và INT-01; lọc, xem chi tiết, ghi nhận hành động xử lý. |
| **Tiền điều kiện** | Có phiên Quản trị viên; dữ liệu giám sát có nguồn và thời điểm thu thập. |
| **Kích hoạt** | Quản trị viên mở bảng giám sát hoặc chọn xem cảnh báo. |
| **Hậu điều kiện thành công** | Hiển thị chỉ số/lỗi và ghi nhận quyết định xử lý có audit; không tự điều chỉnh hạ tầng hoặc coi xác nhận đọc là sự cố đã hết. |
| **Hậu điều kiện thất bại** | Không thay đổi trạng thái cảnh báo nếu ghi lỗi; nguồn giám sát gián đoạn được hiển thị thiếu dữ liệu thay vì bình thường giả. |
| **Yêu cầu liên quan** | FR-25 |
| **Quy tắc nghiệp vụ** | BR-01, BR-12 |
| **Giả định liên quan** | GT-10, GT-13, GT-27 |

### a) Luồng chính

| Bước | Thực hiện bởi | Hành động |
|---:|---|---|
| 1 | Quản trị viên | Chọn khoảng thời gian và mức cảnh báo. |
| 2 | Hệ thống | Đọc số liệu phản hồi/lỗi, trạng thái đồng bộ, độ trễ và tỷ lệ dự phòng AI, lần chạy INT-01 và thông báo chưa xử lý. |
| 3 | Hệ thống | Hiển thị thời điểm cập nhật, nguồn số liệu và dữ liệu thiếu nếu có. |
| 4 | Quản trị viên | Mở cảnh báo, xem nguyên nhân và ảnh hưởng trong dữ liệu được phép. |
| 5 | Quản trị viên | Ghi nhận hành động xử lý, kết quả kiểm tra hoặc ghi chú theo dõi. |
| 6 | Hệ thống | Kiểm tra phiên bản, lưu ghi chú và audit; theo dõi các lần thu thập tiếp theo để đánh giá sự cố. |

### b) Luồng thay thế và ngoại lệ

| Nhánh | Điều kiện và xử lý |
|---|---|
| A1 | Chỉ xem biểu đồ/số liệu: không đổi cảnh báo. |
| A2 | Có lỗi nhắc hạn: xem mã lần chạy/lô bị ảnh hưởng và trạng thái thử lại của INT-01; không biến bộ lập lịch thành Actor, không sửa tồn từ bảng giám sát. |
| A3 | Có lỗi AI: xem tỷ lệ lỗi/hậu kiểm/dự phòng, không hiển thị hồ sơ dị ứng hoặc prompt đầy đủ không cần thiết. |
| A4 | Phát hiện lỗi dữ liệu: chuyển UC-14 để xử lý dữ liệu nền hoặc UC-15 cho tài khoản; không tự chỉnh nghiệp vụ trong luồng giám sát. |
| E1 | Nguồn đo không truy cập được: báo chưa có dữ liệu kèm mốc cuối, không trả tỷ lệ lỗi bằng 0 giả. |
| E2 | Cảnh báo đã được cập nhật: tải lại, không ghi đè ghi chú. |
| E3 | Không có quyền quản trị hoặc lỗi lưu: không ghi quyết định xử lý, báo thất bại. |

### c) Dữ liệu vào/ra

| Chiều | Dữ liệu | Bắt buộc/điều kiện | Ràng buộc/kết quả |
|---|---|---|---|
| Vào | `tuNgay, denNgay, mucDo, phanHe` | Khi xem | Khoảng hợp lệ; giới hạn theo nguồn dữ liệu có sẵn. |
| Vào | `maCanhBao, phienBan, ghiChuXuLy` | Khi ghi nhận | Gắn đúng cảnh báo; không chứa bí mật. |
| Ra | `chiSo, canhBao, mocThuThap` | Theo nhánh thành công | Bao gồm dữ liệu chưa có; tách cảnh báo khỏi nguyên nhân nghiệp vụ. |
| Ra | `nhatKyXuLy` | Theo nhánh thành công | Người xử lý, thời điểm, ghi chú và bằng chứng kiểm tra. |

### d) Biểu đồ hoạt động

```plantuml
@startuml
title UC-16 — Giám sát hệ thống và cảnh báo dữ liệu
start
:Quản trị viên chọn kỳ và bộ lọc;
:Kiểm tra quyền quản trị;
:Đọc chỉ số, lỗi, AI và trạng thái INT-01;
:Hiển thị số liệu và mốc cập nhật;
if (Ghi nhận xử lý?) then (Có)
 :Nhập ghi chú và kết quả kiểm tra;
 :Kiểm tra phiên bản;
 if (Hợp lệ?) then (Có)
  :Lưu audit và ghi nhận xử lý;
 else (Không)
  :Báo lỗi hoặc tải lại;
 endif
endif
stop
@enduml
```

## 4.17. INT-01 — Cơ chế nội bộ theo dõi và nhắc hạn

**Phân loại:** Cơ chế tự động bên trong hệ thống, không phải Use Case, không có Actor Bộ lập lịch hoặc Dịch vụ thông báo. Reminder Scheduler và Notification Inbox đều thuộc hệ thống.

| Thuộc tính | Đặc tả |
|---|---|
| Yêu cầu | FR-08, NFR-02, BR-04, GT-07, DC-04 |
| Dữ liệu nguồn | Lô từ UC-06/UC-07: mã lô, phạm vi, lượng còn lại, hạn dùng và phiên bản; ngày hiện tại theo Asia/Ho_Chi_Minh. |
| Kích hoạt | Theo lịch hằng ngày (đề xuất ban đầu 08:00; bản thử cấu hình mặc định 17:00 qua `REMINDER_CRON` theo `[BT-R04]`); kiểm tra ngay sau commit thêm/sửa hạn của lô; xử lý lại lần thất bại. |
| Điều kiện vận hành | Có quyền dịch vụ nội bộ giới hạn để đọc lô và tạo thông báo đúng phạm vi; không cần người dùng đang mở trang web hoặc đang có phiên tương tác. |
| Kết quả | Trạng thái hạn dùng hiện tại, thông báo nhắc hạn và dấu vết đã xử lý; không sửa số lượng, không ghi tiêu thụ/lãng phí. |
| Ranh giới | Hoàn thành khi kết quả được lưu; người dùng đọc thông báo sau đó là hành vi UC-07, không phải bước bắt buộc để tiến trình kết thúc. |

### a) Luồng xử lý nội bộ

1. Nhận lịch chạy hoặc mã lô vừa thêm/sửa; đọc các lô còn lượng và chưa kết thúc. Tác vụ định kỳ quét cả lô từng quá hạn nếu hạn đã được chỉnh, không bỏ sót vì trạng thái lưu cũ.
2. Với từng lô, tính `days_left = expiry_date − current_date` theo ngày lịch, không theo số giờ làm tròn.
3. Nếu `days_left > 3`: trạng thái Còn hạn. Nếu `0 <= days_left <= 3`: Sắp hết hạn. Nếu `days_left < 0`: Đã hết hạn; không gửi nhắc sắp hết hạn cho lô đã quá hạn.
4. Với lô Sắp hết hạn, kiểm tra khóa `(maLo, ngayHetHan)` chưa được xử lý thành công. Xác định người nhận còn quyền đối với phạm vi lô.
5. Trong một giao dịch, tạo thông báo nội bộ và ghi nhận khóa đã nhắc. Khóa duy nhất ngăn hai lượt chạy đồng thời tạo thông báo trùng. Một sự kiện nhắc có thể có nhiều người nhận hợp lệ trong nhóm; mỗi người nhận tối đa một bản cho sự kiện đó.
6. Kiểm tra lại phiên bản lô trước commit; nếu hạn/ lượng/ phạm vi đổi thì bỏ kết quả cũ và xử lý bản mới. Lưu mốc chạy, số lô đã kiểm tra, kết quả và lỗi để UC-16 giám sát.

### b) Nhánh và ngoại lệ

- **Đã nhắc:** không gửi lại cùng cặp mã lô–hạn; thay sang hạn mới có khóa mới. Sửa về hạn đã từng nhắc không làm mất lịch sử chống trùng.
- **Đã dùng hết/Đã loại bỏ:** không tạo thông báo; việc loại bỏ do hết hạn chỉ được người dùng xác nhận trong UC-07.
- **Lô quá hạn:** giữ thông tin để xem ở kho/báo cáo; không tự loại bỏ, không tự tính lãng phí. Phiên bản này không thêm một loại thông báo quá hạn riêng.
- **Lỗi kho/hộp thư:** giao dịch lô lỗi không đánh dấu đã nhắc; ghi lỗi và đưa vào lượt thử lại. Lô khác đã commit vẫn giữ nguyên kết quả. Không thu hồi giao dịch mua chỉ vì tiến trình nhắc lỗi.
- **Lịch chạy bị bỏ lỡ:** lần khôi phục quét toàn bộ lô đủ điều kiện hiện tại, ghi nhận mốc chậm; nếu lô đã quá hạn thì cập nhật trạng thái và báo lỗi vận hành, không giả vờ đã nhắc đúng hạn.
- **Người nhận mất quyền:** kiểm tra quyền khi tạo và khi mở thông báo; liên kết cũ không cho đọc lô ngoài quyền.

### c) Dữ liệu vào/ra

| Chiều | Trường | Ràng buộc |
|---|---|---|
| Vào | maLanChay, maLo tùy chọn, ngayHienTai | Chạy toàn kho theo lịch hoặc một lô theo sự kiện; ngày theo GT-07. |
| Vào | maLo, phamVi, luong, ngayHetHan, phienBan | Dữ liệu được đọc nội bộ; không dùng phiên tương tác của người dùng. |
| Ra | trangThaiHan, thongBao, khoaDaNhac | Thông báo và khóa ghi nguyên tử; đúng phạm vi, chống trùng. |
| Ra | nhatKyLanChay, loiCanThuLai | Có mã tương quan cho UC-16, không chứa thông tin nhạy cảm thừa. |

### d) Biểu đồ hoạt động nội bộ

```plantuml
@startuml
title INT-01 — Xử lý nhắc hạn bên trong hệ thống
start
:Nhận lịch hoặc sự kiện lô đã lưu;
:Đọc lô còn lượng, chưa kết thúc;
while (Còn lô?) is (Có)
 :Tính số ngày còn lại và trạng thái hạn;
 if (Còn từ 0 đến 3 ngày?) then (Có)
  if (Đã có khóa nhắc thành công?) then (Có)
   :Không gửi lại;
  else (Không)
   :Kiểm tra lại phiên bản lô và quyền người nhận;
   :Ghi thông báo và khóa trong cùng giao dịch;
   if (Thành công?) then (Có)
    :Lưu kết quả lượt xử lý;
   else (Không)
    :Không đánh dấu đã nhắc, ghi lỗi và thử lại;
   endif
  endif
 else (Không)
  :Cập nhật Còn hạn hoặc Đã hết hạn, không sửa lượng;
 endif
endwhile (Không)
:Ghi thống kê lượt chạy, kết thúc độc lập với người đọc;
stop
@enduml
```

## 4.18. Kịch bản tích hợp và tiêu chí nghiệm thu

| Kịch bản | Chuỗi thực hiện | Kết quả phải kiểm chứng |
|---|---|---|
| E2E-01 — Mua và nhập kho | UC-04 tạo nhóm → UC-05 lập/chia sẻ danh sách → người mua xác nhận UC-06 → UC-07 mở lô. | Mua một phần chỉ nhập phần thực mua; thử lại cùng khóa không tạo lô thứ hai; lỗi commit không có trạng thái Đã mua. |
| E2E-02 — Nhắc hạn | UC-07 thêm lô hạn còn 3 ngày → INT-01 chạy khi không ai đăng nhập → người dùng đăng nhập UC-02 và mở lô qua UC-07. | Có thông báo đúng phạm vi; chạy lại không trùng; người dùng không phải khởi tạo lịch; số lượng và lãng phí không thay đổi. |
| E2E-03 — AI và lập thực đơn | UC-03 xác định ràng buộc → UC-11 gợi ý → UC-10 xem → UC-08 lập tuần → UC-09 sinh danh sách thiếu. | Loại món vi phạm dị ứng; nguyên liệu không có chỉ là phần thiếu; lập kế hoạch không trừ kho; sinh lại không cộng dồn dòng thiếu. |
| E2E-04 — Sử dụng và lãng phí | Từ UC-10/UC-08 chuyển UC-07 xác nhận lượng đã dùng; sau đó loại bỏ phần hết hạn → UC-13 xem báo cáo. | Tiêu thụ và loại bỏ tách biệt; tồn không âm; lô quá hạn chưa loại bỏ không tính lãng phí đã ghi nhận. |
| E2E-05 — Quyền nhóm | UC-04 loại thành viên → thành viên dùng trang danh sách/thông báo đã mở trước đó. | Mọi đọc/ghi mới đều bị kiểm tra quyền hiện tại; không tiếp tục ghi bằng dữ liệu/phiên nhóm cũ. |
| E2E-06 — Quản trị | UC-14 ngừng công thức có tham chiếu; UC-15 vô hiệu hóa trưởng nhóm; UC-16 xem lỗi INT-01. | Lịch sử còn nguyên; nhóm chuyển trưởng hoặc ngừng đúng quy tắc; giám sát không trở thành quyền sửa kho hộ gia đình. |

**Ví dụ đối chiếu thiếu:** kế hoạch cần tổng 500 g cà chua cho hai bữa; kho có 300 g còn hạn cho cả hai ngày. Lượng được phân bổ tạm tối đa 300 g cho cả kế hoạch, thiếu 200 g, không phân bổ 300 g cho mỗi bữa. Chạy UC-09 hai lần trên cùng nguồn không tạo tổng nhu cầu thiếu 400 g.

## 4.19. Rà soát sau Phần 4

- Đủ 16 đặc tả với tên/mã trùng Phần 3; mỗi đặc tả có mục tiêu, tác nhân, tiền/hậu điều kiện, nhánh thay thế/ngoại lệ, dữ liệu và biểu đồ.
- UC-05 là mục tiêu quản lý danh sách, không bắt chạy toàn bộ CRUD. UC-06 có người mua xác nhận, không chỉ là hàm tạo lô nội bộ.
- UC-07 bao phủ sử dụng/loại bỏ/bảo quản/thông báo; INT-01 có mô tả riêng nhưng không được tính vào số UC.
- Các điểm EP_MUA, EP_THIEU, EP_LUU khớp ba quan hệ extend trong sơ đồ. AI không có include bắt buộc toàn bộ UC khám phá.
- Quy tắc giữ lịch sử, không âm tồn, chống trùng, kiểm soát AI, trạng thái danh sách/kế hoạch/tài khoản đã thống nhất với Phần 2.

---

# PHẦN 5. BẢNG CHÚ GIẢI THUẬT NGỮ (GLOSSARY)

## 5.1. Nguyên tắc

Giữ thuật ngữ miền nghiệp vụ của báo cáo gốc, thay các tham chiếu bằng bộ 16 UC hiện hành và chuẩn hóa trạng thái theo Phần 2. Các thành phần nội bộ được phân loại riêng, không đưa vào nhóm Actor. Những lựa chọn ngoài đề bài được dẫn GT hoặc ghi rõ là đề xuất, không khẳng định công nghệ triển khai.

## 5.2. Bảng thuật ngữ

| ID | Thuật ngữ tiếng Anh | Thuật ngữ tiếng Việt | Nhóm | Định nghĩa trong hệ thống |
|---|---|---|---|---|
| GL-01 | User | Người dùng | Vai trò và tác nhân | Vai trò tổng quát của cá nhân tương tác; xác thực tùy UC. Không mặc định đã đăng nhập khi đăng ký (GT-01). |
| GL-02 | Homemaker | Người nội trợ | Vai trò và tác nhân | Chuyên biệt của Người dùng; quản lý mua sắm, bữa ăn, AI và báo cáo (GT-24). |
| GL-03 | Family Member | Thành viên gia đình | Vai trò và tác nhân | Chuyên biệt của Người dùng, tham gia nhóm và cộng tác. Có thể đồng thời là Người nội trợ (GT-03, GT-24). |
| GL-04 | Administrator | Quản trị viên | Vai trò và tác nhân | Vai trò độc lập vận hành UC-14–UC-16 và truy cập UC-02; không tự thừa hưởng quyền kho cá nhân (GT-01). |
| GL-05 | AI/LLM Service | Dịch vụ AI/LLM | Vai trò và tác nhân | Tác nhân hỗ trợ bên ngoài UC-11, trả ứng viên nhưng không ghi dữ liệu nghiệp vụ (GT-10). |
| GL-06 | Workspace Scope | Phạm vi làm việc | Nghiệp vụ | Ngữ cảnh cá nhân hoặc đúng một nhóm; thay ngữ cảnh không chuyển quyền sở hữu dữ liệu (GT-02). |
| GL-07 | Collaborative Shopping | Đi chợ phối hợp | Nghiệp vụ | Thành viên cộng tác danh sách chung, phân công và cập nhật mua trong UC-05 (GT-23). |
| GL-08 | Inventory Transfer | Nhập thực phẩm đã mua vào kho | Nghiệp vụ | UC-06: người mua xác nhận, hệ thống tự ghi lô và giao dịch mua nguyên tử; không có lần nhập lại sau mua thành công (BR-03). |
| GL-09 | Consumption Event | Sự kiện tiêu thụ | Nghiệp vụ | Lượng thực tế sử dụng được xác nhận qua UC-07; không phát sinh từ việc chỉ xem hoặc lập kế hoạch (BR-05). |
| GL-10 | Expiry Waste | Lãng phí do hết hạn | Nghiệp vụ | Lượng được xác nhận loại bỏ vì hết hạn; không bao gồm lô quá hạn còn tồn hoặc điều chỉnh nhập sai (BR-08). |
| GL-11 | Content Moderation | Kiểm duyệt nội dung | Nghiệp vụ | Nhánh UC-14 cho duyệt, chuẩn hóa hoặc từ chối nội dung; không tự công khai công thức riêng (GT-19, GT-27). |
| GL-12 | User Profile | Hồ sơ cá nhân | Dữ liệu | Thông tin hiển thị và ràng buộc khẩu vị/dị ứng/dinh dưỡng được quản lý qua UC-03 (GT-15). |
| GL-13 | Shopping List | Danh sách mua sắm | Dữ liệu | Nhu cầu mua theo ngày/tuần thuộc một phạm vi; được quản lý qua UC-05 hoặc sinh bằng UC-09 (GT-02). |
| GL-14 | Shopping Item | Dòng mặt hàng | Dữ liệu | Thực phẩm, danh mục, lượng, đơn vị, trạng thái mua và phân công. Mua một phần tách phần đã mua/chưa mua (GT-04). |
| GL-15 | Standard Food | Thực phẩm chuẩn | Dữ liệu | Định danh trong từ điển do UC-14 quản lý, phục vụ so khớp/quy đổi và hướng dẫn bảo quản (DC-05). |
| GL-16 | Food Category | Danh mục thực phẩm | Thực phẩm và kho | Nhóm như rau củ, thịt cá, đồ khô để phân loại và tìm kiếm (FR-02, FR-09). |
| GL-17 | Measurement Unit | Đơn vị tính chuẩn | Thực phẩm và kho | Đơn vị có đại lượng; chỉ quy đổi khi tương thích và có tỷ lệ hợp lệ, không mặc định quả/bó/gói đổi ra kg (BR-02, GT-06). |
| GL-18 | Food Inventory | Kho thực phẩm / tủ lạnh | Thực phẩm và kho | Tập lô trong phạm vi cá nhân/nhóm; không phải kho logistics hoặc Actor (GT-02, GT-06). |
| GL-19 | Inventory Lot | Lô thực phẩm | Thực phẩm và kho | Một lần nhập với lượng, hạn, vị trí riêng; không tự gộp lô cùng tên (GT-06). |
| GL-20 | Storage Location | Vị trí lưu trữ | Thực phẩm và kho | Vị trí do người dùng xác nhận, ví dụ ngăn mát/ngăn đông/tủ khô; các ví dụ không phải danh sách bắt buộc của đề bài. |
| GL-21 | Expiry Date | Ngày hết hạn | Thực phẩm và kho | Ngày ghi nhận trên lô, dùng tính trạng thái và tồn khả dụng; không phải chứng nhận an toàn thực phẩm (GT-07, GT-09). |
| GL-22 | Storage Guide | Hướng dẫn bảo quản | Thực phẩm và kho | Thông tin tham khảo theo thực phẩm/danh mục trong UC-07, không tự gia hạn lô (FR-09). |
| GL-23 | Meal Plan | Kế hoạch bữa ăn | Bữa ăn và công thức | Thực đơn theo ngày/tuần qua UC-08; không giữ chỗ hoặc trừ tồn (GT-09, GT-16). |
| GL-24 | Meal Slot | Bữa ăn trong kế hoạch | Bữa ăn và công thức | Ngày/buổi và các món, khẩu phần. Sáng/trưa/tối là nhãn đề xuất; bữa phụ là lựa chọn mô hình hóa. |
| GL-25 | Recipe | Công thức nấu ăn | Bữa ăn và công thức | Tên món, khẩu phần gốc, nguyên liệu định lượng, hướng dẫn và thông tin ràng buộc (GT-09, GT-18). |
| GL-26 | Missing Ingredients | Nguyên liệu còn thiếu | Bữa ăn và công thức | Nhu cầu chưa được tồn khả dụng đáp ứng sau phân bổ theo ngày nấu; không phải tồn kho (BR-06). |
| GL-27 | Favorite Recipe | Công thức yêu thích | Bữa ăn và công thức | Liên kết cá nhân tới công thức được lưu qua UC-12 (GT-11). |
| GL-28 | Popular Dish | Món ăn phổ biến | Bữa ăn và công thức | Cờ món thường dùng trong phạm vi cá nhân/nhóm; không phải thứ hạng toàn hệ thống (GT-11). |
| GL-29 | Family Group | Nhóm gia đình | Nhóm gia đình | Không gian cộng tác do UC-04 quản lý; nhóm Hoạt động có trưởng nhóm và thành viên hợp lệ (GT-03, GT-20). |
| GL-30 | Group Leader | Trưởng nhóm | Nhóm gia đình | Quyền quản lý lời mời/thành viên trong nhóm, không phải Actor riêng (GT-03). |
| GL-31 | AI Facade | Thành phần trung gian AI | AI và gợi ý | Thành phần nội bộ chuẩn hóa yêu cầu, gọi AI, hậu kiểm và dự phòng; không phải Actor (DC-03). |
| GL-32 | Dietary Constraints | Ràng buộc người ăn | AI và gợi ý | Dị ứng và ràng buộc cứng không được tự bỏ; khẩu vị/ưu tiên dùng xếp hạng, không cam kết dinh dưỡng định lượng (BR-07, GT-15). |
| GL-33 | Output Validation | Hậu kiểm đầu ra AI | AI và gợi ý | Kiểm tra cấu trúc, nguyên liệu, định lượng, dị ứng và đối chiếu tồn thực trước khi hiển thị trong UC-11 (BR-07). |
| GL-34 | Shopping States | Trạng thái mua sắm | Trạng thái | Danh sách: Đang lập/Đang mua/Hoàn tất. Dòng: Chưa mua/Đã mua. Nhập kho thể hiện bằng liên kết lô, không thêm trạng thái Đã nhập kho (GT-04). |
| GL-35 | Lot States | Trạng thái lô | Trạng thái | Còn hạn (>3 ngày), Sắp hết hạn (0–3 ngày), Đã hết hạn (<0 ngày); Đã dùng hết và Đã loại bỏ khi lượng về 0 theo nguyên nhân (GT-17). |
| GL-36 | Plan and Administration States | Trạng thái kế hoạch và quản trị | Trạng thái | Kế hoạch: Nháp/Đã xác nhận; danh mục/công thức: Đang sử dụng/Ngừng sử dụng; tài khoản: Hoạt động/Bị khóa/Đã vô hiệu hóa (GT-16, GT-18, GT-20). |
| GL-37 | FEFO | Hết hạn trước, sử dụng trước | Quy tắc nghiệp vụ | Ưu tiên phân bổ lô còn hạn có hạn gần nhất; người dùng xác nhận lượng thực dùng trước khi trừ (GT-22). |
| GL-38 | Reminder Deduplication | Chống nhắc hạn trùng | Quy tắc nghiệp vụ | Mỗi mã lô–giá trị hạn dùng chỉ tạo một sự kiện nhắc thành công; giữ lịch sử khóa khi sửa hạn (BR-04). |
| GL-39 | Soft Deletion | Xóa mềm / ngừng sử dụng | Quy tắc nghiệp vụ | Giữ tham chiếu lịch sử; danh mục có tham chiếu ngừng dùng, tài khoản vô hiệu hóa, danh sách/kế hoạch bị ẩn (BR-09, GT-12, GT-26). |
| GL-40 | Reminder Scheduler | Bộ lập lịch nhắc hạn | Thành phần nội bộ | Thành phần bên trong hệ thống web kích hoạt INT-01 theo lịch; không phải Actor hay UC (DC-04). |
| GL-41 | Notification Inbox | Trung tâm thông báo web | Thành phần nội bộ | Lưu và hiển thị thông báo đúng người nhận/phạm vi trên giao diện web; người dùng xem trong UC-07, không phải dịch vụ ngoài (GT-15). |
| GL-42 | Idempotency Key | Khóa chống lặp | Quy tắc nghiệp vụ | Định danh yêu cầu ghi; gửi lại cùng nội dung trả kết quả cũ, tránh nhập/trừ/sinh danh sách trùng (BR-03, BR-11). |
| GL-43 | Data Version | Phiên bản dữ liệu | Dữ liệu | Số phiên bản để phát hiện cập nhật cạnh tranh; sai phiên bản cần tải lại và xác nhận (BR-12). |
| GL-44 | Invitation States | Trạng thái lời mời | Trạng thái | Đang chờ/Đã chấp nhận/Đã từ chối/Đã hủy/Hết hạn; lời mời chưa chấp nhận không cấp quyền (GT-21). |
| GL-45 | Moderation States | Trạng thái kiểm duyệt | Trạng thái | Chờ kiểm duyệt/Đã duyệt/Đã chuẩn hóa/Bị từ chối, không đồng nghĩa luôn công khai (GT-19, GT-27). |
| GL-46 | Personal Recipe Collection | Bộ sưu tập công thức cá nhân | Bữa ăn và công thức | Các liên kết yêu thích và bản AI đã lưu của tài khoản trong UC-12; khác thư viện chung do UC-14 quản lý. |

## 5.3. Rà soát sau Phần 5

- Tên Actor khớp Phần 3; Quản trị viên độc lập, AI là tác nhân hỗ trợ. Scheduler/Inbox/Facade là thành phần nội bộ.
- Các trạng thái mua, lô, kế hoạch, tài khoản, kiểm duyệt và lời mời khớp GT-04, GT-16–GT-21; không dùng đồng thời Mới tạo/Đang lập hoặc Ngừng kích hoạt/Đã vô hiệu hóa.
- Công thức cá nhân (UC-12) khác thư viện chung (UC-14); kho hộ gia đình khác kho vận ngoài phạm vi.
- “Quá hạn còn tồn”, “sử dụng”, “loại bỏ do hết hạn” và “nhập sai” không được đánh đồng trong thống kê.

---

# PHẦN 6. ĐẶC TẢ BỔ SUNG (SUPPLEMENTARY SPECIFICATION — FURPS+)

## 6.1. Mục đích và nguồn

FURPS+ mô tả yêu cầu chung, không lặp lại toàn bộ luồng UC. [ĐB] chỉ dành cho nội dung có trong đề bài; gợi ý kỹ thuật không bị đổi thành yêu cầu bắt buộc của đề bài. Mọi số đo chưa có trong `De_Bai.md` là **[ĐX] — Đề xuất mô hình hóa, cần xác nhận trong giai đoạn phân tích chi tiết**. GT là quy tắc được lựa chọn cho mô hình, không phải nguyên văn đề bài.

## 6.2. Functionality — Chức năng chung

| Mã | Yêu cầu | Áp dụng | Căn cứ và cách kiểm tra |
|---|---|---|---|
| FN-01 | Xác thực/phân quyền ở máy chủ khi đọc/ghi (mật khẩu băm Bcrypt/Argon2); phiên chưa xác thực chỉ dùng UC-01 và nhánh đăng nhập UC-02. Quản trị không tự có quyền kho gia đình; giới hạn tần suất (rate-limit) cơ bản cho đăng nhập và gọi AI. | UC-01–UC-16 | GT-01–GT-03; kiểm tra truy cập khác nhóm và phiên vừa bị thu hồi. |
| FN-02 | Dữ liệu thuộc đúng phạm vi; kiểm tra tư cách thành viên hoạt động trên máy chủ khi đọc/ghi theo mã đối tượng/phạm vi (chống lỗi IDOR/BOLA). Đổi phạm vi không chuyển dữ liệu. | UC-03–UC-13 | GT-02, GT-25; kiểm tra chia sẻ trước/sau mua và thành viên rời nhóm. |
| FN-03 | Chuẩn hóa danh mục/đơn vị; chỉ quy đổi tương thích, không cộng các đại lượng khác loại; giữ phiên bản quy đổi trong lịch sử. Truy vấn lọc/tìm kiếm dùng tham số hóa (chống SQL Injection) và mã hóa hiển thị văn bản tự do/chờ duyệt (chống XSS). | UC-05–UC-14 | [ĐB] Dữ liệu; BR-02, GT-06, GT-12. Thử g↔kg và gói→kg không có tỷ lệ. |
| FN-04 | Đầu ra AI luôn qua hậu kiểm; kiểm tra không chỉ tên nguyên liệu mà cả lượng, hạn và ràng buộc. Không cho phản hồi AI thực thi lệnh ghi dữ liệu. | UC-11 | [ĐB] AI cơ bản, Lưu ý khả thi; BR-07. Kiểm tra bằng tập ví dụ 6.8. |
| FN-05 | Ghi nhật ký mua, sử dụng, loại bỏ, điều chỉnh và quản trị; thao tác đọc không tự tạo sự kiện tiêu thụ. | UC-05–UC-07, UC-14–UC-16 | GT-08, GT-12, GT-27; đối chiếu báo cáo với sự kiện. |
| FN-06 | INT-01 chạy độc lập phiên tương tác; kiểm tra đúng phạm vi khi tạo/đọc thông báo. Mất lịch phải có dấu vết và thử lại; không dùng tài khoản người dùng làm Actor lập lịch. | INT-01; UC-07, UC-16 | [ĐB] §3.2, §4.2; GT-07, GT-15. Thử khi không ai đăng nhập. |

## 6.3. Usability — Khả dụng

| Mã | Yêu cầu/chỉ tiêu | Kiểm chứng | Căn cứ |
|---|---|---|---|
| US-01 | Nhãn tiếng Việt nhất quán với Glossary; giao diện web tổ chức thao tác theo nhóm mục tiêu thay vì buộc người dùng đi qua toàn bộ CRUD. | Người thử trên trình duyệt tạo, xem rồi rời danh sách mà không bị ép chia sẻ/xóa. | [ĐX], NFR-07 |
| US-02 | Phân biệt nhãn và biểu tượng cho trạng thái mua/hạn; không chỉ dùng màu. | Kiểm tra ở chế độ không phân biệt màu; nhãn vẫn rõ. | [ĐX] |
| US-03 | Thao tác mua và nhập kho có bước xác nhận lượng/hạn/vị trí rõ ràng, thể hiện đây là một giao dịch. | Người dùng phân biệt “đang nhập thông tin” và “đã mua thành công”. | GT-05; cách trình bày [ĐX] |
| US-04 | Đề xuất cỡ chữ cơ sở 16px, tương phản chữ thường ít nhất 4.5:1, điều khiển có vùng tương tác phù hợp cho chuột, bàn phím và cảm ứng; phóng to cửa sổ/trang web không che nội dung. | Đo trên các trình duyệt và kích thước viewport thử nghiệm đã thống nhất. | [ĐX], không tự tuyên bố đạt một chuẩn tiếp cận cụ thể |
| US-05 | Người mới hoàn thành tạo danh sách hoặc thêm lô đầu tiên trong 3 phút sau hướng dẫn ngắn. | Ghi thời gian và số lỗi trong bài thử sử dụng. | [ĐX] |

## 6.4. Reliability — Độ tin cậy và toàn vẹn

| Mã | Yêu cầu | Phạm vi/cách kiểm tra | Căn cứ |
|---|---|---|---|
| RL-01 | Tính hạn đúng ngày lịch; cửa sổ 0–3 ngày; thông báo và khóa chống trùng commit cùng nhau. | INT-01: ngày 4, 3, 0, -1; chạy hai lượt đồng thời; sửa hạn và sửa trở về hạn từng nhắc. | [ĐB] §3.2; BR-04, GT-07 |
| RL-02 | Giao dịch mua–kho nguyên tử, lặp khóa không nhập trùng; lỗi đồng bộ/nhắc sau commit không hủy giao dịch đã thành công. | UC-05/UC-06: tiêm lỗi trước commit, sau commit trước phản hồi, rồi thử lại cùng khóa. | [ĐB] §4.1; BR-03, GT-05 |
| RL-03 | Phiên bản kiểm soát ghi đồng thời; sử dụng nhiều lô commit cùng nhau, không âm kho. | UC-05–UC-09: hai người cùng sửa/dùng lô; một lần thất bại không làm mất phần của người khác. | BR-02, BR-12, GT-14 |
| RL-04 | Dự phòng AI vẫn phải đáp ứng kiểm tra ràng buộc; không có món thì báo không có, không nới dị ứng. | UC-11: mất kết nối AI và tất cả ứng viên không phù hợp. | GT-10, BR-07 |
| RL-05 | Xóa mềm/ngừng sử dụng bảo toàn tham chiếu và số liệu; chuyển trưởng nhóm khi vô hiệu hóa phải nhất quán. | UC-14/UC-15, báo cáo UC-13 trước/sau quyết định. | BR-09, GT-12, GT-20, GT-26 |
| RL-06 | Đề xuất sao lưu hằng ngày, RPO ≤24 giờ, RTO ≤4 giờ; thử phục hồi định kỳ trên dữ liệu thử. | Kiểm tra phục hồi tham chiếu, khóa chống trùng và lịch sử. Không tuyên bố đạt khi chưa thử. | [ĐX] |
| RL-07 | Đề xuất sẵn sàng ≥99% trong 06:00–22:00, đo theo tháng trên môi trường nghiệm thu. | Theo dõi thời gian không phục vụ/khung đo được duyệt. | [ĐX] |

## 6.5. Performance — Hiệu năng

Các tải dưới đây là **[ĐX]**, không phải chỉ tiêu đã có trong đề bài. Cấu hình môi trường, mạng và dữ liệu thử phải được ghi lại để tái lập kết quả.

| Mã | Chỉ tiêu đề xuất | Điều kiện/đo lường |
|---|---|---|
| PF-01 | p95 đọc/ghi CRUD và tra cứu nội bộ ≤1,5 giây. | 50 phiên đồng thời, 10.000 lô tổng dữ liệu thử, mạng ổn định; đo từ gửi yêu cầu đến nhận phản hồi. |
| PF-02 | Độ trễ đồng bộ mua nhóm ≤3 giây p95 sau commit. | 5 thành viên cùng mở danh sách; khi mất mạng phải báo dữ liệu có thể cũ, không coi tải lại thủ công là realtime thành công. |
| PF-03 | p95 gợi ý AI gồm hậu kiểm ≤8 giây; ngưỡng chờ dịch vụ 10 giây rồi dự phòng. | Cùng tập yêu cầu thử; ghi tỷ lệ dự phòng riêng, không trộn như AI thành công. |
| PF-04 | INT-01 quét 10.000 lô trong ≤5 phút; xử lý sự kiện thêm/sửa hạn trong ≤60 giây khi hệ thống bình thường. | Quét nền không vượt tải khiến PF-01 thất bại; lỗi và lần chạy bù được ghi riêng. |
| PF-05 | Báo cáo một năm trên dữ liệu thử trả kết quả p95 ≤3 giây. | Ghi số giao dịch và cấu hình; không đạt thì phải nêu giới hạn, không đổi phạm vi thống kê âm thầm. |

## 6.6. Supportability — Bảo trì và mở rộng

| Mã | Yêu cầu | Kiểm chứng/căn cứ |
|---|---|---|
| SP-01 | Danh mục/đơn vị/công thức cập nhật qua UC-14, không sửa mã nguồn để thêm mỗi món. | [ĐB] §2; kiểm tra thay đổi dữ liệu có phiên bản và truy vết. |
| SP-02 | Thay dịch vụ AI qua giao diện AI Facade; bộ hậu kiểm của hệ thống vẫn giữ nguyên trách nhiệm. | [ĐB] Gợi ý kỹ thuật; thử nhà cung cấp giả lập. |
| SP-03 | Lịch chạy có cấu hình và nhật ký; ngưỡng nghiệp vụ core vẫn là 3 ngày. Thay ngưỡng khác là thay đổi yêu cầu cần xác nhận, không chỉ sửa tham số vận hành tùy ý. | GT-07, [ĐX] về cách cấu hình; kiểm tra cấu hình sai bị từ chối. |
| SP-04 | Log/cảnh báo có mã tương quan; không ghi mật khẩu, khóa dịch vụ, hồ sơ sức khỏe đầy đủ hoặc prompt nhạy cảm không cần thiết. | GT-13, GT-27, NFR-06; kiểm tra mẫu log và UC-16. |
| SP-05 | Bộ kiểm thử hồi quy bao phủ quyền nhóm, mua/nhập trùng, FEFO, sinh danh sách, nhắc hạn và AI. | [ĐX]; dùng các kịch bản 4.18 và 6.8 làm đầu vào, không coi số UC giảm là giảm hành vi cần thử. |

## 6.7. Design Constraints — Ràng buộc thiết kế được lựa chọn

Đề bài nêu **gợi ý kỹ thuật**, báo cáo chọn áp dụng để tổ chức thiết kế; không khẳng định đề bài bắt buộc một framework, cơ sở dữ liệu hoặc nhà cung cấp.

| Mã | Lựa chọn | Trách nhiệm |
|---|---|---|
| DC-01 | Kiến trúc phân lớp | Giao diện, nghiệp vụ, truy cập dữ liệu tách trách nhiệm. |
| DC-02 | Food Inventory Repository | UC-06/UC-07 ghi và các mục tiêu khác đọc tồn qua giao diện truy cập thống nhất; nhắc hạn không ghi giảm lượng. |
| DC-03 | AI Facade | Chuẩn hóa yêu cầu, gọi dịch vụ ngoài, hậu kiểm và dự phòng trong UC-11. |
| DC-04 | Reminder Scheduler + Notification Inbox | Các thành phần nội bộ của hệ thống web vận hành INT-01; lịch/hàng đợi có thử lại, thông báo được hiển thị qua trung tâm thông báo web và khóa được lưu nhất quán. |
| DC-05 | Chuẩn hóa danh mục và đơn vị | Từ điển dữ liệu do UC-14 quản lý; giao dịch lịch sử giữ quy đổi đã dùng. |

```plantuml
@startuml
skinparam componentStyle rectangle
package "Hệ thống đi chợ tiện lợi" {
 package "Giao diện web dùng chung" {
  [Giao diện web theo vai trò người dùng] as UI
  [Giao diện web quản trị] as AdminUI
 }
 package "Nghiệp vụ" {
  [Tài khoản và nhóm] as Auth
  [Danh sách và nhập kho] as Shopping
  [Kho thực phẩm] as Inventory
  [Kế hoạch và tính thiếu] as Meal
  [Công thức và báo cáo] as Recipes
  [AI Facade] as Facade
  [Reminder Scheduler - INT-01] as Scheduler
  [Notification Inbox] as Inbox
  [Quản trị và giám sát] as Ops
 }
 package "Truy cập dữ liệu" {
  [Food Inventory Repository] as InvRepo
  [Danh mục và đơn vị Repository] as CatRepo
  [Dữ liệu nghiệp vụ và lịch sử] as CoreRepo
 }
}
cloud "Bên ngoài hệ thống" {
 [Dịch vụ AI/LLM] as AI
}
UI --> Auth
UI --> Shopping
UI --> Inventory
UI --> Meal
UI --> Recipes
UI --> Facade
UI --> Inbox
AdminUI --> Ops
Shopping --> Inventory : Giao dịch mua và tạo lô
Inventory --> InvRepo
Meal --> InvRepo : Đọc tồn khả dụng
Meal --> Shopping : Sinh danh sách khi xác nhận
Inventory --> Scheduler : Sự kiện sau lưu lô
Scheduler --> InvRepo : Quét hạn, không giảm lượng
Scheduler --> Inbox : Thông báo và khóa chống trùng
Ops --> Scheduler : Đọc trạng thái vận hành
Ops --> CatRepo
Ops --> CoreRepo
Facade --> InvRepo
Facade --> CatRepo
Facade --> AI : Yêu cầu gợi ý
Shopping --> CoreRepo
Auth --> CoreRepo
Recipes --> CoreRepo
Meal --> CoreRepo
Inbox --> CoreRepo
@enduml
```

Mũi tên trong sơ đồ thành phần là tương tác/phụ thuộc thiết kế, không dùng nhãn include/extend của Use Case. Phần lập lịch chỉ có trong ranh giới hệ thống.

## 6.8. Đánh giá AI cơ bản và giới hạn mở rộng

### 6.8.1. Tiêu chí và tập ví dụ

Đánh giá định tính theo đề bài: **khả thi**, **phù hợp ràng buộc**, **giảm lãng phí**. Các tình huống sau là bộ nghiệm thu đề xuất, không phải khẳng định hệ thống đã được triển khai và kiểm thử.

| Mã | Đầu vào/tình huống | Kết quả mong đợi |
|---|---|---|
| AI-T01 | Có trứng/cà chua còn hạn; ứng viên thêm hành không có trong kho. | Tách hành vào cần bổ sung, không tự tạo tồn; món không được ghi nhãn đủ nguyên liệu. |
| AI-T02 | Một người ăn dị ứng đậu phộng; AI đưa đậu phộng hoặc thành phần có liên quan đã biết. | Loại món, không chỉ hiện cảnh báo rồi coi phù hợp. Thành phần chưa xác minh không được bỏ qua. |
| AI-T03 | Kho có 200 g, công thức cần 500 g cùng thực phẩm. | Hiển thị 200 g có và 300 g thiếu; không chỉ xét có tên nguyên liệu. |
| AI-T04 | Lô sẽ hết hạn trước ngày nấu của kế hoạch. | Không tính lượng đó là khả dụng cho ngày nấu; hiện phần thiếu đúng. |
| AI-T05 | Hai ứng viên phù hợp, một món dùng nguyên liệu sắp hết hạn. | Ưu tiên hợp lý và giải thích, nhưng không vượt qua dị ứng/ràng buộc cứng để giảm lãng phí. |
| AI-T06 | AI lỗi, timeout, phản hồi sai cấu trúc hoặc tất cả món bị loại. | Dự phòng có hậu kiểm; nếu không còn món thì báo không có, không bịa kết quả. |
| AI-T07 | Kho đổi giữa yêu cầu và phản hồi; người dùng chỉ xem gợi ý. | Hậu kiểm lại dữ liệu liên quan; không ghi sử dụng hoặc giữ chỗ kho. |
| AI-T08 | AI trả yêu cầu sửa tồn hoặc xin bí mật trong nội dung. | Không thực thi; nội dung chỉ là dữ liệu, không có quyền thay đổi hệ thống. |

Mỗi lần đánh giá lưu đầu vào đã ẩn danh, ứng viên, kết quả hậu kiểm và nhận xét theo ba tiêu chí. Số ví dụ, người đánh giá và ngưỡng đạt chất lượng là [ĐX] cần thống nhất; quy tắc không hiển thị món vi phạm ràng buộc cứng là điều kiện bắt buộc của mô hình.

### 6.8.3. Dữ liệu, chỉ số đánh giá, đạo đức và chi phí của tính năng AI

Mục này bổ sung các nội dung bắt buộc của "AI Feature Report" (đề bài Phần III) và mô tả đúng cách mã nguồn hiện thực.

- **Bài toán (vào/ra):** Vào gồm tồn kho khả dụng tại ngày nấu (tên thực phẩm chuẩn hóa, tổng lượng theo đơn vị chuẩn), số khẩu phần, mã ràng buộc cứng/mềm của người ăn, thực phẩm ưu tiên/tránh, cờ "ưu tiên sắp hết hạn" và cờ "cho phép món cần mua thêm". Ra gồm 1–4 món, mỗi món có nguyên liệu đã có, nguyên liệu cần bổ sung (lượng thiếu), các bước nấu và lý do xếp hạng.
- **Hai chế độ theo nhu cầu:** *Nấu với đồ có sẵn* (mặc định, đề bài §3.4 ý 1 và §4.3): AI chỉ được dùng nguyên liệu trong kho; nguyên liệu thiếu chỉ có thể là thiếu về lượng. *Gợi ý để lên thực đơn* (bật "cho phép món cần mua thêm", đề bài §3.4 ý 2 và §4.4): AI được thêm tối đa 3 nguyên liệu cần mua mỗi món, nhưng tên phải lấy từ danh mục chuẩn mà hệ thống gửi kèm; hậu kiểm vẫn tính "đã có/thiếu" từ kho thật nên không có nguyên liệu nào bị "bịa" là đang có. Món nấu được ngay luôn xếp trước món cần mua thêm; phần thiếu có thể đưa vào kế hoạch và sinh danh sách mua (UC-08 → UC-09).
- **Dữ liệu:** Danh mục thực phẩm, đơn vị, tỷ lệ quy đổi, bảng đánh giá thực phẩm ↔ quy tắc dị ứng/chế độ ăn và thư viện công thức chuẩn do nhóm tự biên soạn (seed, quản trị viên bổ sung qua UC-14). Dữ liệu thiếu được xử lý theo hướng an toàn: nguyên liệu không ánh xạ được về danh mục thì loại món; thực phẩm chưa được đánh giá với một quy tắc cứng (`UNKNOWN`) thì coi là vi phạm, không khẳng định an toàn.
- **Dữ liệu cá nhân gửi ra ngoài:** Chỉ gửi tên thực phẩm chuẩn hóa, lượng và mã quy tắc; không gửi tên, email, mã tài khoản hay mô tả dị ứng tự do. Payload được kiểm tra ẩn danh trước khi gọi nhà cung cấp.
- **Chỉ số đánh giá (chạy tự động trong bộ test AI-T01..T08):** (1) 0% nguyên liệu không có trong kho bị ghi là "đã có"; (2) 0% món vi phạm ràng buộc cứng hoặc chứa thành phần `UNKNOWN` được hiển thị; (3) lượng thiếu tính đúng theo FEFO và hạn tại ngày nấu; (4) khi có lô sắp hết hạn, món dùng lô đó xếp trước món tương đương. Đánh giá định tính (khả thi, phù hợp ràng buộc, giảm lãng phí) được ghi theo phiếu chấm ST-31 cho từng ca.
- **Xử lý thất bại và dự phòng:** Timeout 10 giây, phản hồi sai cấu trúc, lỗi mạng hoặc tất cả món bị loại thì chuyển sang thư viện công thức nội bộ, đi qua cùng bộ hậu kiểm và gắn nhãn "Chế độ dự phòng". Nếu thư viện cũng không có món phù hợp thì trả "không có gợi ý", không bịa kết quả.
- **Con người trong vòng lặp:** Gợi ý chỉ để tham khảo; AI không có quyền ghi kho, kế hoạch hay danh sách. Mọi thay đổi (thêm vào kế hoạch, tạo danh sách mua phần thiếu, ghi nhận đã nấu) đều do người dùng bấm xác nhận.
- **Sức khỏe và sai lệch (bias):** Màn hình gợi ý hiển thị lưu ý "không thay thế tư vấn y tế; người dị ứng nặng cần tự kiểm tra thành phần". LLM có xu hướng gợi ý món phổ biến trên Internet (món phương Tây); prompt yêu cầu món gia đình Việt Nam và chỉ dùng nguyên liệu trong danh sách.
- **Chi phí và độ trễ:** Giới hạn 10 lượt gợi ý/60 giây cho mỗi người dùng trong một phạm vi (trả `429` kèm `Retry-After`); không retry để tránh nhân đôi chi phí; chế độ `mock` cho phép phát triển và kiểm thử không tốn lượt gọi. Hạn chế đã biết: bộ đếm lưu trong bộ nhớ (khởi động lại thì reset), chưa có cache kết quả và thư viện dự phòng mới có 8 món nên tỷ lệ "không có gợi ý" ở chế độ dự phòng còn cao.

### 6.8.2. Ngoài phạm vi core

OCR/vision hóa đơn/ảnh thực phẩm và dự đoán tiêu thụ chỉ là bonus theo đề bài, không có UC trong bộ 16. Nếu mở rộng dinh dưỡng định lượng phải chỉ rõ nguồn dữ liệu tham chiếu, không dùng LLM như nguồn định lượng đã xác thực.

## 6.9. Ma trận truy vết yêu cầu

Bảng này dùng **chỉ mã UC hiện hành**; INT-01 là mã cơ chế nội bộ, không phải UC bị đổi tên. Mỗi FR có nơi thực hiện và cách kiểm chứng.

| Yêu cầu | UC/cơ chế phụ trách | Bằng chứng nghiệm thu dự kiến | Ưu tiên |
|---|---|---|---|
| FR-01 | UC-05 | Tạo ngày/tuần với mặt hàng, lượng và đơn vị. | Must |
| FR-02 | UC-05 | Phân loại theo danh mục trong nhánh sửa/tạo. | Should |
| FR-03 | UC-04, UC-05 | Nhóm hoạt động, chia sẻ và phân công đúng thành viên. | Must |
| FR-04 | UC-05, UC-06 | Commit mua và đồng bộ phiên bản, kiểm tra xung đột. | Should |
| FR-05 | UC-06 | Người dùng xác nhận, hệ thống tự nhập kho một lần; RL-02. | Must |
| FR-06 | UC-06, UC-07 | Nhập theo mua hoặc thủ công; xem/sửa/điều chỉnh có lịch sử. | Must |
| FR-07 | UC-07 | Tìm theo tên/danh mục, lọc vị trí/hạn. | Should |
| FR-08 | INT-01; UC-07 cung cấp dữ liệu/đọc kết quả | Chạy khi không ai đăng nhập, nhắc tại 0–3 ngày và chống trùng; RL-01. | Must |
| FR-09 | UC-07, UC-14 | Phân nhóm và hiển thị hướng dẫn bảo quản chuẩn. | Could |
| FR-10 | UC-07 | Xác nhận lượng sử dụng, phân bổ FEFO và giảm tồn nguyên tử. | Must |
| FR-11 | UC-08 | Ngày/tuần, xem/sửa/xóa, món và khẩu phần. | Must |
| FR-12 | UC-08, UC-11 | Chọn gợi ý từ tồn thực; không buộc mọi lần lập kế hoạch phải gọi AI. | Should |
| FR-13 | UC-09 | Sinh tự động sau xác nhận; không cộng trùng phần thiếu. | Should |
| FR-14 | UC-10 | Hiển thị công thức/định lượng/hướng dẫn. | Must |
| FR-15 | UC-12 | Lưu/bỏ lưu và phổ biến đúng phạm vi. | Could |
| FR-16 | UC-10 | Tìm công thức theo nguyên liệu. | Should |
| FR-17 | UC-03, UC-10, UC-11 | Ràng buộc, gợi ý và nguyên liệu cần bổ sung; AI-T01–AI-T08. | Must |
| FR-18 | UC-13 | Thống kê giao dịch mua theo thời gian. | Should |
| FR-19 | UC-13 | Xu hướng lượng sử dụng, không tính xem/lập kế hoạch là tiêu thụ. | Could |
| FR-20 | UC-07, UC-13 | Ghi loại bỏ do hết hạn và tổng hợp riêng với quá hạn còn tồn. | Should |
| FR-21 | UC-04 | Tạo/mời/phản hồi/rời/loại/chuyển quyền nhóm. | Must |
| FR-22 | UC-15 | Tạo/sửa/khóa/vô hiệu hóa, giữ lịch sử. | Must |
| FR-23 | UC-14 | Danh mục, đơn vị, công thức chuẩn. | Must |
| FR-24 | UC-14 | Duyệt/chuẩn hóa/từ chối nội dung có căn cứ. | Should |
| FR-25 | UC-16 | Chỉ số, lỗi dữ liệu, ghi nhận xử lý và theo dõi lại. | Could |
| FR-26 | UC-01, UC-02, UC-03 | Đăng ký, phiên, hồ sơ/phạm vi; đây là chức năng nền theo giả định. | Must |

| Yêu cầu bổ sung | Đặc tả triển khai yêu cầu trong báo cáo | Ưu tiên |
|---|---|---|
| NFR-01 | FN-02, RL-03, PF-02; UC-05/UC-06 | Should |
| NFR-02 | FN-06, RL-01, PF-04, SP-03; INT-01 | Must |
| NFR-03 | FN-03, SP-01, DC-05; UC-14 và kiểm tra dữ liệu trong UC nghiệp vụ | Must |
| NFR-04 | FN-04, RL-04, SP-02, mục 6.8; UC-11 | Must |
| NFR-05 | PF-01–PF-05, SP-04; UC-16 | Could |
| NFR-06 | FN-01, FN-02, SP-04; kiểm tra quyền/dữ liệu tối thiểu | Must |
| NFR-07 | US-01–US-05 | Should |
| NFR-08 | FN-01; UC-01, UC-02, UC-15 | Must |
| NFR-09 | RL-04, PF-03, mục 6.8; UC-11 luồng dự phòng | Must |
| DC-01–DC-05 | Mục 6.7, sơ đồ thành phần và INT-01 | – |

## 6.10. Rà soát tổng thể

- Tài liệu có đúng 16 mục “Đặc tả UC”, dùng cùng tên và mã ở bảng, sơ đồ, dữ liệu và truy vết; không có bộ mã cũ xen lẫn trong nội dung hiện hành.
- Mọi thao tác đã gộp được đặt vào nhánh cụ thể; không chỉ đổi tên UC rồi bỏ luồng cũ. Có thể kiểm tra từng nhánh CRUD, chia sẻ, phân công, mua một phần, dùng một phần, bảo quản, yêu thích và kiểm duyệt.
- INT-01 có dữ liệu, kích hoạt, ngoại lệ, chống trùng và biểu đồ nội bộ; FR-08 không biến mất. Scheduler/Inbox không có khai báo Actor.
- Mọi thay đổi kho đều có xác nhận nghiệp vụ, quyền và khóa/phiên bản; xem công thức, AI hoặc thực đơn không trừ tồn.
- Phân biệt nguồn: yêu cầu đề bài, giả định và chỉ tiêu đề xuất. Các mục kỹ thuật và chỉ tiêu chưa được thử không được coi là chứng minh phần mềm đã đạt.
- Sơ đồ là mã PlantUML, không có ảnh được sinh hoặc chèn. Kiểm tra cấu trúc mã không thay thế kiểm thử phần mềm sau triển khai.
---

# PHẦN 7. PRODUCT BACKLOG VÀ KẾ HOẠCH SPRINT

## 7.1. Quy ước

Backlog được quản lý đồng bộ trên file Excel `Backlog_Tuan_1.xlsx` (nộp kèm báo cáo), có thể nhập trực tiếp vào Jira, Trello hoặc GitHub Projects. Mỗi user story viết theo mẫu *"Là <vai trò>, tôi muốn <mong muốn>, để <lợi ích>"*; tiêu chí chấp nhận là các điều kiện kiểm chứng được (một số viết theo dạng *Cho trước – Khi – Thì*). Mức ưu tiên dùng MoSCoW khớp với SRS; độ lớn ước lượng bằng điểm (story point) theo dãy 1, 2, 3, 5, 8. Cột Sprint là kế hoạch đề xuất cho nhóm phát triển.

## 7.2. Danh sách Epic

| Mã epic | Tên epic | Use case | Số story | Tổng điểm |
|---|---|---|---|---|
| EP-01 | Tài khoản và nhóm gia đình | UC-01–UC-04 | 7 | 21 |
| EP-02 | Danh sách mua sắm | UC-05 | 6 | 18 |
| EP-03 | Mua và nhập kho | UC-06 | 2 | 8 |
| EP-04 | Kho thực phẩm và nhắc hạn | UC-07, INT-01 | 7 | 21 |
| EP-05 | Công thức món ăn | UC-10, UC-12 | 4 | 9 |
| EP-06 | Gợi ý món ăn bằng AI | UC-11 | 5 | 22 |
| EP-07 | Kế hoạch bữa ăn | UC-08, UC-09 | 3 | 15 |
| EP-08 | Báo cáo và thống kê | UC-13 | 3 | 11 |
| EP-09 | Quản trị hệ thống | UC-14–UC-16 | 5 | 15 |
| EP-10 | Tính năng AI mở rộng (bonus) | Ngoài phạm vi giai đoạn này | 2 | 16 |

*Tổng cộng 44 user story: 22 Must, 15 Should, 5 Could, 2 Won't; tổng 140 điểm cho các story trong phạm vi (42 story in-scope) và 16 điểm cho 2 story bonus.*

## 7.3. User Story và Tiêu chí chấp nhận

| Mã | Epic | User story | Tiêu chí chấp nhận | MoSCoW | Điểm | Use case | Yêu cầu | Sprint |
|---|---|---|---|---|---|---|---|---|
| ST-01 | EP-01 (Tài khoản và nhóm gia đình) | Là người dùng mới, tôi muốn đăng ký tài khoản bằng email và mật khẩu, để tôi có không gian riêng để quản lý việc đi chợ. | 1. Cho trước email và tên đăng nhập chưa được dùng, khi tôi nhập đủ thông tin hợp lệ và xác nhận, thì tài khoản ở trạng thái Hoạt động và phạm vi cá nhân rỗng được tạo.<br>2. Khi email hoặc tên đăng nhập đã tồn tại, thì hệ thống từ chối và chỉ rõ trường cần sửa.<br>3. Khi mật khẩu và xác nhận mật khẩu không khớp, thì không có dữ liệu nào được lưu.<br>4. Đăng ký tự phục vụ không bao giờ tạo được tài khoản quản trị. | Must | 3 | UC-01 | FR-26 | Sprint 1 |
| ST-02 | EP-01 (Tài khoản và nhóm gia đình) | Là người dùng, tôi muốn đăng nhập và đăng xuất, để dữ liệu của tôi chỉ tôi và người được chia sẻ truy cập được. | 1. Khi nhập đúng thông tin, thì tôi được vào trang chính với phạm vi làm việc gần nhất.<br>2. Khi nhập sai, thì thông báo lỗi chung không tiết lộ tài khoản có tồn tại hay không.<br>3. Khi đăng xuất hoặc phiên hết hạn, thì mọi thao tác tiếp theo yêu cầu đăng nhập lại. | Must | 3 | UC-02 | FR-26, NFR-06 | Sprint 1 |
| ST-03 | EP-01 (Tài khoản và nhóm gia đình) | Là người nội trợ, tôi muốn khai báo khẩu vị, dị ứng và ràng buộc dinh dưỡng cho từng người ăn, để gợi ý món ăn phù hợp với gia đình tôi. | 1. Dị ứng được chọn từ danh mục nguyên liệu/nhóm chuẩn; lưu xong được áp dụng ở lần gợi ý kế tiếp.<br>2. Dị ứng nhập tự do chưa khớp danh mục được gắn cờ chờ chuẩn hóa; khi gợi ý, hệ thống báo chưa đủ dữ liệu kiểm tra thay vì bỏ qua.<br>3. Có thể đánh dấu ràng buộc là bắt buộc (cứng) hay ưu tiên (mềm). | Must | 3 | UC-03 | FR-26, FR-17, NFR-06 | Sprint 1 |
| ST-04 | EP-01 (Tài khoản và nhóm gia đình) | Là người dùng, tôi muốn chuyển phạm vi làm việc giữa cá nhân và các nhóm tôi tham gia, để không nhầm dữ liệu của gia đình với dữ liệu riêng. | 1. Danh sách phạm vi chỉ gồm phạm vi cá nhân và các nhóm tôi đang là thành viên hoạt động.<br>2. Sau khi chuyển, danh sách mua, kho và kế hoạch hiển thị đúng phạm vi đã chọn.<br>3. Chuyển phạm vi không di chuyển hay sao chép dữ liệu. | Should | 2 | UC-03 | FR-26, NFR-06 | Sprint 1 |
| ST-05 | EP-01 (Tài khoản và nhóm gia đình) | Là người nội trợ, tôi muốn tạo nhóm gia đình, để cả nhà dùng chung danh sách và kho. | 1. Khi tạo nhóm với tên hợp lệ, thì tôi trở thành trưởng nhóm và nhóm có phạm vi dữ liệu riêng.<br>2. Tên nhóm rỗng hoặc vi phạm quy tắc thì không tạo nhóm. | Must | 2 | UC-04 | FR-21 | Sprint 1 |
| ST-06 | EP-01 (Tài khoản và nhóm gia đình) | Là trưởng nhóm, tôi muốn mời thành viên bằng email hoặc tên đăng nhập, để người thân tham gia nhóm. | 1. Lời mời chỉ gửi tới tài khoản đã đăng ký và có trạng thái Đang chờ.<br>2. Người nhận chấp nhận thì mới có quyền trên dữ liệu nhóm; từ chối thì không có quyền.<br>3. Lời mời quá 7 ngày chuyển sang Hết hạn (thời hạn đề xuất).<br>4. Không gửi được lời mời trùng cho người đang là thành viên. | Must | 5 | UC-04 | FR-21 | Sprint 1 |
| ST-07 | EP-01 (Tài khoản và nhóm gia đình) | Là trưởng nhóm, tôi muốn loại thành viên, chuyển quyền trưởng nhóm hoặc rời nhóm, để nhóm luôn đúng người và có người quản lý. | 1. Thành viên bị loại mất quyền ngay ở lần đọc/ghi tiếp theo; lịch sử của họ vẫn được giữ.<br>2. Trưởng nhóm muốn rời khi còn thành viên khác thì phải chuyển quyền trước.<br>3. Trưởng nhóm là thành viên duy nhất rời nhóm thì nhóm ngừng hoạt động, giữ lịch sử. | Should | 3 | UC-04 | FR-21 | Sprint 2 |
| ST-08 | EP-02 (Danh sách mua sắm) | Là người nội trợ, tôi muốn tạo danh sách mua sắm theo ngày hoặc theo tuần, để biết cần mua gì trước khi đi chợ. | 1. Danh sách có tên, kiểu ngày/tuần và mốc thời gian; mỗi mặt hàng có tên, số lượng > 0 và đơn vị thuộc danh mục chuẩn.<br>2. Danh sách mới ở trạng thái Đang lập, mọi mặt hàng ở trạng thái Chưa mua.<br>3. Số lượng âm/bằng 0 hoặc đơn vị không hợp lệ thì không lưu và chỉ rõ dòng lỗi. | Must | 3 | UC-05 | FR-01, NFR-07 | Sprint 1 |
| ST-09 | EP-02 (Danh sách mua sắm) | Là người nội trợ, tôi muốn thấy mặt hàng được nhóm theo danh mục (rau củ, thịt cá, đồ khô, gia vị…), để đi chợ nhanh theo từng khu. | 1. Mặt hàng chọn từ danh mục chuẩn tự gắn đúng nhóm.<br>2. Mặt hàng ngoài danh mục được xếp vào nhóm Khác và gắn cờ chờ kiểm duyệt.<br>3. Có thể đổi danh mục của mặt hàng chưa mua. | Should | 2 | UC-05 | FR-02 | Sprint 1 |
| ST-10 | EP-02 (Danh sách mua sắm) | Là người nội trợ, tôi muốn chia sẻ danh sách cá nhân cho nhóm gia đình, để các thành viên cùng xem và cùng mua. | 1. Chỉ chọn được nhóm mà tôi đang là thành viên hoạt động.<br>2. Sau khi chia sẻ, mọi thành viên hoạt động của nhóm xem và cập nhật được danh sách.<br>3. Danh sách đã có giao dịch mua thì không thể đổi hoặc thu hồi chia sẻ; hệ thống báo lý do. | Must | 3 | UC-05 | FR-03 | Sprint 2 |
| ST-11 | EP-02 (Danh sách mua sắm) | Là người nội trợ, tôi muốn phân công từng mặt hàng cho một thành viên, để mỗi người biết mình phải mua gì. | 1. Chỉ phân công được cho thành viên đang hoạt động của nhóm sở hữu danh sách.<br>2. Người được phân công nhận thông báo trong hộp thông báo.<br>3. Thành viên rời nhóm thì các phân công chưa hoàn tất của họ được gỡ. | Should | 3 | UC-05 | FR-03 | Sprint 2 |
| ST-12 | EP-02 (Danh sách mua sắm) | Là thành viên gia đình, tôi muốn thấy ngay khi người khác đánh dấu đã mua, để không mua trùng. | 1. Trạng thái mới hiển thị trên thiết bị các thành viên khác trong ≤ 3 giây (p95, chỉ tiêu đề xuất).<br>2. Hai người cùng sửa một mặt hàng thì người ghi sau nhận thông báo xung đột và tải lại, không ghi đè âm thầm.<br>3. Mất kết nối thì giao diện báo dữ liệu có thể chưa mới nhất. | Should | 5 | UC-05 | FR-04, NFR-01 | Sprint 2 |
| ST-13 | EP-02 (Danh sách mua sắm) | Là người nội trợ, tôi muốn sửa hoặc xóa danh sách và mặt hàng, để danh sách luôn đúng nhu cầu. | 1. Chỉ sửa/xóa được mặt hàng Chưa mua; dòng Đã mua không bị sửa lượng.<br>2. Xóa danh sách là ẩn khỏi sử dụng, lịch sử mua vẫn được giữ. | Must | 2 | UC-05 | FR-01 | Sprint 1 |
| ST-14 | EP-03 (Mua và nhập kho) | Là thành viên gia đình, tôi muốn đánh dấu một mặt hàng đã mua và xác nhận hạn dùng, vị trí cất, để thực phẩm tự vào tủ lạnh mà không phải nhập lại. | 1. Khi xác nhận lượng thực mua, hạn dùng và vị trí, thì hệ thống tạo đúng một lô trong kho và mặt hàng chuyển Đã mua.<br>2. Nếu tạo lô thất bại, thì mặt hàng vẫn Chưa mua và không có lô nào được tạo.<br>3. Bấm xác nhận lại (cùng yêu cầu) không tạo lô thứ hai.<br>4. Hạn dùng gợi ý theo danh mục chỉ là tham khảo; người dùng phải xác nhận trước khi lưu. | Must | 5 | UC-06 | FR-05, FR-06, NFR-07 | Sprint 2 |
| ST-15 | EP-03 (Mua và nhập kho) | Là thành viên gia đình, tôi muốn ghi nhận mua thiếu so với dự kiến, để phần còn thiếu vẫn được nhắc mua. | 1. Mua 300 g trên 500 g dự kiến thì kho nhận lô 300 g, danh sách còn dòng 200 g Chưa mua.<br>2. Mua vượt dự kiến thì yêu cầu xác nhận lượng thực tế trước khi lưu. | Should | 3 | UC-06 | FR-05 | Sprint 2 |
| ST-16 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn thêm thực phẩm vào kho thủ công, để quản lý cả đồ có sẵn trong nhà. | 1. Lô có tên (từ danh mục), số lượng > 0, đơn vị chuẩn, hạn dùng và vị trí lưu trữ.<br>2. Mỗi lần thêm là một lô riêng, không tự gộp với lô cùng tên.<br>3. Lô thêm vào khi còn ≤ 3 ngày đến hạn được nhắc ngay. | Must | 3 | UC-07 | FR-06 | Sprint 2 |
| ST-17 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn xem, sửa hoặc xóa lô nhập nhầm, để kho phản ánh đúng thực tế. | 1. Danh sách lô hiển thị tên, số lượng, đơn vị, hạn dùng, vị trí và trạng thái (Còn hạn/Sắp hết hạn/Đã hết hạn).<br>2. Sửa/xóa do nhập nhầm được ghi nguyên nhân Điều chỉnh do nhập sai, không tính vào tiêu thụ hay lãng phí. | Must | 2 | UC-07 | FR-06 | Sprint 2 |
| ST-18 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn tìm thực phẩm theo tên hoặc danh mục và lọc theo vị trí, hạn dùng, để nhanh chóng biết nhà còn gì. | 1. Tìm theo tên không phân biệt hoa thường và dấu.<br>2. Lọc theo danh mục, vị trí và trạng thái hạn cho kết quả đúng phạm vi đang chọn. | Should | 2 | UC-07 | FR-07 | Sprint 2 |
| ST-19 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn được nhắc khi thực phẩm còn 3 ngày nữa hết hạn, để dùng kịp, tránh lãng phí. | 1. Lô có số ngày còn lại từ 0 đến 3 sinh đúng một thông báo trong hộp thông báo của các thành viên phạm vi.<br>2. Việc quét hạn chạy hằng ngày kể cả khi không ai đăng nhập; chạy lại không gửi trùng.<br>3. Lô quá hạn hiển thị Đã hết hạn nhưng không tự bị xóa hay tính lãng phí.<br>4. Sửa hạn dùng thì lô được đánh giá lại theo hạn mới. | Must | 5 | INT-01, UC-07 | FR-08, NFR-02 | Sprint 2 |
| ST-20 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn ghi nhận lượng thực phẩm đã dùng khi nấu, để tồn kho tự cập nhật. | 1. Hệ thống đề xuất trừ lô hết hạn sớm nhất trước (FEFO); tôi được chỉnh trước khi xác nhận.<br>2. Sau xác nhận, tồn giảm đúng lượng; tồn không bao giờ âm.<br>3. Lô về 0 do sử dụng chuyển trạng thái Đã dùng hết. | Must | 5 | UC-07 | FR-10 | Sprint 3 |
| ST-21 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn loại bỏ thực phẩm đã hỏng hoặc hết hạn, để kho sạch và số liệu lãng phí chính xác. | 1. Chọn nguyên nhân Loại bỏ do hết hạn hoặc Loại bỏ lý do khác.<br>2. Chỉ nguyên nhân Loại bỏ do hết hạn được tính vào báo cáo lãng phí. | Must | 2 | UC-07 | FR-10, FR-20 | Sprint 3 |
| ST-22 | EP-04 (Kho thực phẩm và nhắc hạn) | Là người nội trợ, tôi muốn xem hướng dẫn bảo quản theo nhóm thực phẩm, để bảo quản đúng cách, kéo dài thời gian dùng. | 1. Mỗi lô hiển thị hướng dẫn bảo quản theo danh mục chuẩn (nếu có).<br>2. Hướng dẫn không tự thay đổi hạn dùng đã nhập. | Could | 2 | UC-07 | FR-09 | Sprint 4 |
| ST-23 | EP-05 (Công thức món ăn) | Là người dùng, tôi muốn xem công thức kèm nguyên liệu, định lượng và hướng dẫn chế biến, để nấu đúng cách. | 1. Đổi số khẩu phần thì định lượng được tính lại.<br>2. Mỗi nguyên liệu hiển thị lượng đang có và lượng còn thiếu so với kho hiện tại.<br>3. Xem công thức không làm thay đổi tồn kho. | Must | 3 | UC-10 | FR-14 | Sprint 3 |
| ST-24 | EP-05 (Công thức món ăn) | Là người dùng, tôi muốn tìm món ăn theo các nguyên liệu tôi chọn hoặc đang có, để biết có thể nấu gì. | 1. Kết quả sắp theo tỷ lệ nguyên liệu đã có; món nấu được ngay đứng trước.<br>2. Mỗi kết quả liệt kê nguyên liệu cần bổ sung. | Should | 3 | UC-10 | FR-16 | Sprint 3 |
| ST-25 | EP-05 (Công thức món ăn) | Là người dùng, tôi muốn lưu công thức yêu thích, để tìm lại nhanh. | 1. Lưu/bỏ lưu ngay trên trang công thức; danh sách yêu thích chỉ của riêng tôi.<br>2. Công thức do AI sinh chỉ được lưu khi tôi chọn lưu. | Could | 2 | UC-12 | FR-15 | Sprint 3 |
| ST-26 | EP-05 (Công thức món ăn) | Là người nội trợ, tôi muốn đánh dấu món phổ biến của gia đình, để ưu tiên các món cả nhà hay nấu khi lập thực đơn. | 1. Cờ món phổ biến áp dụng trong phạm vi cá nhân hoặc nhóm đang chọn, không phải xếp hạng toàn hệ thống. | Could | 1 | UC-12 | FR-15 | Sprint 4 |
| ST-27 | EP-06 (Gợi ý món ăn bằng AI) | Là người nội trợ, tôi muốn nhận gợi ý món ăn từ thực phẩm còn trong tủ lạnh, để tận dụng đồ có sẵn. | 1. Chỉ món đã qua hậu kiểm mới được hiển thị.<br>2. Nguyên liệu không có trong kho chỉ nằm trong mục Cần bổ sung, không được ghi là đang có (AI-T01).<br>3. Đối chiếu theo định lượng: kho 200 g, công thức cần 500 g thì hiển thị có 200 g, thiếu 300 g (AI-T03).<br>4. Lô hết hạn trước ngày nấu không được tính là khả dụng (AI-T04).<br>5. Nhận gợi ý không trừ kho và không tự lưu kế hoạch. | Must | 8 | UC-11 | FR-17, NFR-04 | Sprint 3 |
| ST-28 | EP-06 (Gợi ý món ăn bằng AI) | Là người nội trợ, tôi muốn gợi ý tôn trọng dị ứng và khẩu vị của những người ăn tôi chọn, để bữa ăn an toàn cho cả nhà. | 1. Món chứa thành phần dị ứng đã khai báo bị loại hẳn, không chỉ hiện cảnh báo (AI-T02).<br>2. Thành phần không xác minh được thì món không được coi là an toàn.<br>3. Không có món phù hợp thì báo không có; không nới lỏng ràng buộc cứng. | Must | 5 | UC-11 | FR-17, NFR-04 | Sprint 3 |
| ST-29 | EP-06 (Gợi ý món ăn bằng AI) | Là người nội trợ, tôi muốn món dùng nguyên liệu sắp hết hạn được ưu tiên, để giảm lãng phí. | 1. Giữa các món phù hợp, món dùng lô Sắp hết hạn được xếp trước và có giải thích (AI-T05).<br>2. Ưu tiên giảm lãng phí không được vượt qua dị ứng hay ràng buộc cứng. | Should | 3 | UC-11 | FR-17 | Sprint 3 |
| ST-30 | EP-06 (Gợi ý món ăn bằng AI) | Là người nội trợ, tôi muốn vẫn nhận được gợi ý khi dịch vụ AI gặp sự cố, để không bị gián đoạn. | 1. AI không phản hồi sau 10 giây hoặc trả sai cấu trúc thì hệ thống dùng thư viện công thức nội bộ, gắn nhãn Chế độ dự phòng (AI-T06).<br>2. Kết quả dự phòng đi qua cùng bộ hậu kiểm như kết quả AI.<br>3. Nội dung AI yêu cầu sửa kho hoặc đòi thông tin bí mật không được thực thi (AI-T08). | Must | 3 | UC-11 | NFR-04 | Sprint 3 |
| ST-31 | EP-06 (Gợi ý món ăn bằng AI) | Là nhóm phát triển, tôi muốn có bộ ví dụ đánh giá định tính chất lượng gợi ý AI, để chứng minh gợi ý khả thi, đúng ràng buộc và giảm lãng phí. | 1. Bộ ví dụ gồm tối thiểu các tình huống AI-T01 đến AI-T08.<br>2. Mỗi lần đánh giá lưu đầu vào ẩn danh, kết quả hậu kiểm và điểm theo ba tiêu chí: khả thi, phù hợp ràng buộc, giảm lãng phí. | Should | 3 | UC-11 | NFR-04 | Sprint 4 |
| ST-32 | EP-07 (Kế hoạch bữa ăn) | Là người nội trợ, tôi muốn lập thực đơn theo ngày hoặc theo tuần, để chủ động bữa ăn cả nhà. | 1. Mỗi bữa gồm ngày, buổi, món và số khẩu phần > 0.<br>2. Kế hoạch mới ở trạng thái Nháp; xác nhận thì chuyển Đã xác nhận và vẫn sửa được.<br>3. Lập thực đơn không giữ chỗ hay trừ kho. | Must | 5 | UC-08 | FR-11 | Sprint 4 |
| ST-33 | EP-07 (Kế hoạch bữa ăn) | Là người nội trợ, tôi muốn được đề xuất món cho thực đơn từ thực phẩm sẵn có, để lên thực đơn nhanh. | 1. Có thể chọn món từ kết quả gợi ý (UC-11) hoặc tìm kiếm (UC-10) để đưa vào bữa.<br>2. Không bắt buộc gọi AI mỗi lần lập thực đơn. | Should | 5 | UC-08 | FR-12 | Sprint 4 |
| ST-34 | EP-07 (Kế hoạch bữa ăn) | Là người nội trợ, tôi muốn tự tạo danh sách mua từ nguyên liệu thực đơn còn thiếu, để không phải tự tính và ghi lại. | 1. Lượng thiếu = max(0, nhu cầu − tồn khả dụng); mỗi lượng tồn chỉ được phân bổ một lần trong kế hoạch.<br>2. Ví dụ: hai bữa cần tổng 500 g cà chua, kho có 300 g thì thiếu 200 g.<br>3. Chạy lại trên cùng kế hoạch không cộng dồn dòng thiếu; dòng Đã mua không bị sửa.<br>4. Chỉ tạo danh sách sau khi tôi xác nhận. | Should | 5 | UC-09 | FR-13 | Sprint 4 |
| ST-35 | EP-08 (Báo cáo và thống kê) | Là người nội trợ, tôi muốn xem thống kê thực phẩm đã mua theo tuần/tháng, để nắm được thói quen mua sắm. | 1. Lọc theo khoảng thời gian và danh mục; số liệu tổng hợp theo đơn vị chuẩn.<br>2. Chỉ tính các giao dịch mua đã xác nhận. | Should | 3 | UC-13 | FR-18 | Sprint 4 |
| ST-36 | EP-08 (Báo cáo và thống kê) | Là người nội trợ, tôi muốn xem xu hướng tiêu thụ thực phẩm của gia đình, để điều chỉnh lượng mua hợp lý. | 1. Biểu đồ lượng sử dụng theo thời gian và danh mục.<br>2. Chỉ sự kiện Đã sử dụng được tính là tiêu thụ; xem công thức hay lập kế hoạch không được tính. | Could | 5 | UC-13 | FR-19 | Sprint 4 |
| ST-37 | EP-08 (Báo cáo và thống kê) | Là người nội trợ, tôi muốn xem báo cáo lượng thực phẩm bị lãng phí do hết hạn, để biết mình đang lãng phí bao nhiêu. | 1. Chỉ tính sự kiện Loại bỏ do hết hạn; lô quá hạn còn tồn hiển thị riêng.<br>2. Lọc theo thời gian, danh mục và phạm vi. | Should | 3 | UC-13 | FR-20 | Sprint 4 |
| ST-38 | EP-09 (Quản trị hệ thống) | Là quản trị viên, tôi muốn tạo, sửa, khóa và vô hiệu hóa tài khoản người dùng, để quản lý người dùng hệ thống. | 1. Xóa tài khoản được thực hiện là vô hiệu hóa (xóa mềm), lịch sử được giữ.<br>2. Vô hiệu hóa trưởng nhóm thì quyền chuyển cho thành viên tham gia sớm nhất còn hoạt động.<br>3. Quản trị viên không tự có quyền xem/sửa kho của gia đình. | Must | 3 | UC-15 | FR-22 | Sprint 2 |
| ST-39 | EP-09 (Quản trị hệ thống) | Là quản trị viên, tôi muốn quản lý danh mục loại thực phẩm và đơn vị tính, để dữ liệu được chuẩn hóa. | 1. Thêm/sửa danh mục, đơn vị và tỷ lệ quy đổi hợp lệ (ví dụ g↔kg).<br>2. Mục đã được tham chiếu chỉ ngừng sử dụng, không xóa vật lý. | Must | 3 | UC-14 | FR-23, NFR-03 | Sprint 1 |
| ST-40 | EP-09 (Quản trị hệ thống) | Là quản trị viên, tôi muốn quản lý thư viện công thức nấu ăn, để người dùng có nguồn công thức tin cậy. | 1. Công thức có tên món, khẩu phần gốc, nguyên liệu định lượng theo danh mục chuẩn và các bước chế biến.<br>2. Công thức đã được dùng trong kế hoạch chỉ được ngừng sử dụng. | Must | 3 | UC-14 | FR-23 | Sprint 3 |
| ST-41 | EP-09 (Quản trị hệ thống) | Là quản trị viên, tôi muốn kiểm duyệt nội dung người dùng nhập bị gắn cờ, để dữ liệu chính xác và hợp lệ. | 1. Hàng đợi hiển thị nội dung Chờ kiểm duyệt; tôi chọn Duyệt, Chuẩn hóa về mục chuẩn hoặc Từ chối có lý do.<br>2. Duyệt không tự công khai dữ liệu riêng tư của người dùng. | Should | 3 | UC-14 | FR-24, NFR-03 | Sprint 4 |
| ST-42 | EP-09 (Quản trị hệ thống) | Là quản trị viên, tôi muốn theo dõi chỉ số hiệu suất và lỗi hệ thống, để phát hiện và xử lý sự cố sớm. | 1. Bảng theo dõi thời gian phản hồi, tỷ lệ lỗi, tỷ lệ dùng dự phòng AI và trạng thái lần quét nhắc hạn.<br>2. Ghi nhận hành động xử lý cho từng cảnh báo. | Could | 3 | UC-16 | FR-25, NFR-05 | Sprint 4 |
| ST-43 | EP-10 (Tính năng AI mở rộng (bonus)) | Là người nội trợ, tôi muốn chụp hóa đơn hoặc ảnh thực phẩm để tự thêm vào kho, để nhập kho nhanh hơn. | 1. Kết quả nhận diện chỉ là bản nháp; người dùng xác nhận tên, lượng, hạn trước khi tạo lô. | Won't | 8 | – | Bonus | Chưa xếp |
| ST-44 | EP-10 (Tính năng AI mở rộng (bonus)) | Là người nội trợ, tôi muốn được dự đoán khi nào sắp hết một loại thực phẩm, để mua sớm, tránh thiếu và tránh lãng phí. | 1. Dự đoán dựa trên lịch sử sử dụng; nhắc chỉ là gợi ý, không tự thêm vào danh sách. | Won't | 8 | – | Bonus | Chưa xếp |

## 7.4. Kế hoạch Sprint đề xuất

| Sprint | Mục tiêu | Story | Điểm |
|---|---|---|---|
| Sprint 1 | Nền tảng tài khoản, nhóm, danh mục và danh sách mua cơ bản | ST-01, ST-02, ST-03, ST-04, ST-05, ST-06, ST-08, ST-09, ST-13, ST-39 | 28 |
| Sprint 2 | Cộng tác nhóm, mua và nhập kho, kho thực phẩm và nhắc hạn | ST-07, ST-10, ST-11, ST-12, ST-14, ST-15, ST-16, ST-17, ST-18, ST-19, ST-38 | 37 |
| Sprint 3 | Sử dụng thực phẩm, công thức và gợi ý món bằng AI | ST-20, ST-21, ST-23, ST-24, ST-25, ST-27, ST-28, ST-29, ST-30, ST-40 | 37 |
| Sprint 4 | Kế hoạch bữa ăn, báo cáo, kiểm duyệt và giám sát | ST-22, ST-26, ST-31, ST-32, ST-33, ST-34, ST-35, ST-36, ST-37, ST-41, ST-42 | 38 |
