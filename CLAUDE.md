## TRẠNG THÁI
Cập nhật: 2026-12-25
- Pha: sửa theo góp ý của thầy, nhánh `update-theo-review-cua-thay`
- Đang làm: xong. Đơn vị tự tạo theo phạm vi (migration 004, API U01–U02, ô đơn vị `unit-field.ts`); cân hàng và ngắt dòng toàn giao diện (`scripts/ui-audit.mjs`); sửa chờ AI và mất kết nối DB; dọn SOLID (bảng ở `docs/Tai_Lieu_He_Thong.md` §2.1); `npm test` 858/858
- Việc tiếp theo: mở PR vào `main` khi Hiệp quyết; nợ đã biết: danh mục quản trị còn rẽ nhánh theo loại, `ShoppingService` lớn, đơn vị tự tạo chưa quy đổi được
- Chờ người dùng: có (PR)
- Lưu ý: test DB cần Docker + container dctl-pg (55432; nếu winnat giữ cổng thì chạy `net stop winnat; net start winnat` bằng admin); không chạy hai lượt test DB song song; Tailscale Serve trên máy còn cổng 443 và 8444 của dự án khác, demo chỉ dùng 8443
- Hồ sơ: `.team/` (spec, tasks, trace, decisions, report), tài liệu `docs/Giao_Dien_v4.md`, mockup https://claude.ai/artifact/VZRbT2p1nrrTD3AXMBw6t3

# CLAUDE.md

Đồ án "Đi chợ tiện lợi" (môn Thiết kế và xây dựng phần mềm). Node ≥ 22, TypeScript strict, Express 4, PostgreSQL ≥ 15, SPA TypeScript thuần, PWA + Web Push. Tài liệu hệ thống: `docs/Tai_Lieu_He_Thong.md` (đọc trước khi sửa luồng lớn).

## Lệnh

```bash
npm run typecheck          # tsc --noEmit
npm run test:unit          # không cần DB
npm test                   # tự build trước (pretest), cần TEST_DATABASE_URL
npm start                  # build rồi chạy dist/bootstrap/server.js, đọc .env
npm run seed:demo          # dữ liệu mẫu, chỉ trên DB dev
```

- `TEST_DATABASE_URL` phải trỏ tới DB có tên kết thúc bằng `_test`: test chạy `DROP SCHEMA public CASCADE`.
- Postgres nhanh bằng Docker: `docker run -d --name dctl-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=dichotienloi_dev -p 127.0.0.1:5432:5432 postgres:16-alpine`, sau đó `docker exec dctl-pg createdb -U postgres dichotienloi_test`, rồi đặt `TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/dichotienloi_test` và `BOOTSTRAP_ADMIN_PASSWORD` (8–72 byte).
- Test UI/E2E import từ `dist/`, nên chạy qua `npm test` (có build) thay vì gọi `vitest` trực tiếp sau khi sửa client.

## Kiến trúc (bị test kiểm tra)

- `src/domain`, `src/application`, `src/contracts` **không** import `express`, `pg` hay `src/adapters`. `presentation` không import `adapters`. Kiểm tra ở `tests/security/security-regression.test.ts`.
- Adapter mới implement interface trong `contracts/`, chỉ được ghép ở `src/bootstrap/container.ts`.
- Kiểm quyền luôn qua `IAccessGuard`; không có quyền thì trả 404 (không phải 403) để không lộ dữ liệu.

## Khi thêm hoặc đổi

- **Migration:** không sửa tệp đã có (sai checksum là server không khởi động). Thêm `src/adapters/sql/migrations/00N_*.sql`.
- **Bảng mới:** sửa số bảng trong `tests/integration/db/migration-full-49.test.ts` và `tests/security/security-regression.test.ts`, cập nhật `docs/Thiet_Ke_Co_So_Du_Lieu.md`.
- **Route mới:** sửa số route (hiện 97) trong `tests/security/security-regression.test.ts`, thêm mô tả vào `docs/Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/`.
- **Biến môi trường:** thêm vào `src/bootstrap/config.ts`, `.env.example` và bảng cấu hình trong README cùng tài liệu hệ thống.
- DELETE không được có body (middleware `rejectBodyOnNoPayloadMethods`); dùng query hoặc POST `/…/remove`.

## Quy ước

- Mọi số lượng dùng `decimal.js` / chuỗi thập phân, DB là `NUMERIC(18,6)`; không dùng `number` cho số lượng.
- Ngày nghiệp vụ là chuỗi `YYYY-MM-DD` theo giờ Việt Nam (`APP_TIMEZONE`); dùng helper trong `src/domain/shared/clock.ts`, không dùng `new Date()` trực tiếp trong domain (lấy từ `Clock`).
- Chữ hiển thị bằng tiếng Việt, không đưa mã tài liệu nội bộ (`UI-xx`, `A23`, `[BT-R01]`) ra giao diện.
- Sửa giao diện xong thì chạy `node scripts/ui-audit.mjs <địa chỉ>` (cách cài ở đầu tệp): dò nhãn gãy dòng, dòng lệch lề, chữ tràn ở 360/412/1366px. Dòng danh sách dùng `createListRow`, dòng thêm dùng `tone: 'add'`; trong một danh sách thì mọi dòng cùng có hoặc cùng không có `lead`.
- Đơn vị tự tạo thuộc về một phạm vi (`measurement_unit.owner_scope_id`); đường ghi số lượng phải truyền `scopeId` vào `normalize`/`toStandardQuantity`.
- Client chỉ dựng DOM bằng `createEl`/`textContent` (CSP `script-src 'self'`, không inline script, không `innerHTML`).
- Payload gửi AI không được chứa UUID hay `@` (`assertAnonymizedProviderPayload` sẽ ném lỗi).
- Push chỉ gửi sau khi transaction đã commit và không được làm hỏng luồng chính nếu lỗi.

## Bí mật

`AI_API_KEY`, `VAPID_PRIVATE_KEY`, mật khẩu admin chỉ để trong `.env` (đã ignore). Không commit, không ghi vào tài liệu hay log.

## Git

Làm trên nhánh tính năng, không commit thẳng `main`. Commit message tiếng Việt, dạng `feat:`, `fix:`, `docs:`.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **di_cho_tien_loi** (6154 symbols, 19720 relationships, 277 execution flows). Use the GitNexus MCP tools to understand code, assess impact, and navigate safely.

> Index stale? Run `node .gitnexus/run.cjs analyze` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? `npx gitnexus analyze` (npm 11 crash → `npm i -g gitnexus`; #1939).

## Always Do

- **MUST run impact analysis before editing any symbol.** Before modifying a function, class, or method, run `impact({target: "symbolName", direction: "upstream"})` and report the blast radius (direct callers, affected processes, risk level) to the user.
- **MUST run `detect_changes()` before committing** to verify your changes only affect expected symbols and execution flows. For regression review, compare against the default branch: `detect_changes({scope: "compare", base_ref: "main"})`.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- When exploring unfamiliar code, use `query({search_query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `context({name: "symbolName"})`.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method without first running `impact` on it.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit changes without running `detect_changes()` to check affected scope.

## Resources

| Resource | Use for |
|----------|---------|
| `gitnexus://repo/di_cho_tien_loi/context` | Codebase overview, check index freshness |
| `gitnexus://repo/di_cho_tien_loi/clusters` | All functional areas |
| `gitnexus://repo/di_cho_tien_loi/processes` | All execution flows |
| `gitnexus://repo/di_cho_tien_loi/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
|------|---------------------|
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
