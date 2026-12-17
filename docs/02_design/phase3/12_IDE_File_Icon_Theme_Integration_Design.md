# 12. Thiết Kế Đồng Bộ Hệ Thống Biểu Tượng Tệp & Thư Mục Từ IDE Vào Lịch Sử Commit Và Staging Area (IDE File Icon Theme Integration Design)

Tài liệu này đặc tả chi tiết kiến trúc dịch vụ khám phá và phân giải biểu tượng tệp tin / thư mục từ bộ File Icon Theme đang kích hoạt của môi trường IDE (Antigravity / VS Code), giao thức truy vấn gom lô theo nhu cầu qua kênh RPC định kiểu, cơ chế cấp quyền tài nguyên nội bộ động và lưu đệm đa tầng, cùng quy chuẩn tích hợp giao diện vào cả **Khung Chi Tiết Lịch Sử Commit (`CommitDetails` / `FileTree`)** lẫn **Khu Vực Chuẩn Bị Commit (`StagingArea` / `StagingFileItem`)**.

> [!NOTE]
> Mọi nội dung trong tài liệu này tuân thủ nghiêm ngặt quy chuẩn [RULE-TECHNICAL-DESIGN-BY-WORD](../RULES_DESIGN_SPECIFICATION.md): thiết kế và đặc tả hoàn toàn bằng ngôn ngữ tự nhiên (**Design by Word**), tập trung vào kiến trúc phân tầng, ranh giới an toàn 4 tầng, bảng từ điển dữ liệu I/O, sơ đồ luồng xử lý và ma trận kiểm thử; **tuyệt đối không sử dụng mã nguồn mẫu, mã giả (pseudo-code) hoặc khối code dưới bất kỳ hình thức nào**.
>
> Toàn bộ nhãn giao diện và thông điệp nhật ký hệ thống sử dụng tiếng Anh chuẩn mực. Phần diễn giải tiếng Việt trong tài liệu đóng vai trò đặc tả kiến trúc và kỹ thuật.

---

## 1. Tầm Nhìn, Mục Tiêu & Ranh Giới An Toàn Dữ Liệu 4 Tầng

### 1.1. Mục Tiêu Cốt Lõi

1. **Đồng bộ trọn vẹn hệ thống biểu tượng màu của Antigravity / VS Code vào cả hai phân khu tệp**:
   - **Lịch sử Commit (`FileTree.tsx`)**: Hiển thị chính xác biểu tượng màu đặc trưng cho từng thư mục (phân biệt rõ trạng thái đang đóng và đang mở rộng cho các thư mục như `src`, `docs`, `tests`, `components`, `.github`...) và từng tệp tin trên cả hai chế độ xem **Cây thư mục (`tree`)** lẫn **Danh sách phẳng (`list`)**.
   - **Khu vực Staging (`StagingFileItem.tsx`)**: Hiển thị đồng bộ biểu tượng loại tệp ngay cạnh tên tệp cho toàn bộ danh sách **Staged Changes** và **Changes (Unstaged)**.
2. **Kiến trúc siêu nhẹ không làm phình gói cài đặt (Zero-Bundle-Bloat & Zero-File-Read Overhead)**:
   - Không đóng gói kèm bất kỳ bộ ảnh biểu tượng nào vào tệp `.vsix` của F-GitGraph (tăng trưởng dung lượng tài nguyên tĩnh bằng **0 KB**).
   - Không truyền nguyên tệp cấu hình JSON khổng lồ của Icon Theme sang Webview và không đọc nội dung nhị phân/văn bản của từng tệp `.svg` hay phông chữ vào bộ nhớ Node.js; thay vào đó, chuyển đổi trực tiếp đường dẫn sang địa chỉ tài nguyên nội bộ của Webview để trình duyệt tự nạp lười và lưu đệm gốc theo URL.
3. **Tương thích toàn diện cả hai họ chuẩn File Icon Theme của hệ sinh thái VS Code**:
   - **Họ biểu tượng đồ họa vector / ảnh rời** (như Material Icon Theme, VSCode Icons, Catppuccin Icons, Bearded Icons...): mỗi định nghĩa trỏ tới một tệp `.svg` hoặc `.png` riêng biệt.
   - **Họ biểu tượng phông chữ ký tự** (như bộ Seti mặc định và các theme dùng glyph): mỗi định nghĩa trỏ tới mã điểm ký tự Unicode kết hợp màu sắc riêng và tệp phông chữ `.woff` / `.woff2` / `.ttf`.
4. **Thích ứng thời gian thực (Live Theme Hot-Reload)**: Tự động cập nhật quyền truy cập thư mục tài nguyên, làm mới bảng tra cứu và đẩy thông báo đồng bộ xuống Webview ngay khi người dùng đổi File Icon Theme, chuyển đổi chế độ màu Sáng / Tối / Tương phản cao, hoặc cài đặt / gỡ bỏ tiện ích biểu tượng mà không cần đóng bảng đồ thị.
5. **Suy giảm an toàn không giật khung hình (Zero-Layout-Shift Graceful Fallback)**: Khi người dùng chọn tắt biểu tượng trong IDE, khi tệp ảnh của theme bị thiếu trên đĩa, hoặc trong vài mili-giây đầu tiên chờ phản hồi lô tra cứu mới, giao diện hiển thị ngay biểu tượng vector đơn sắc dự phòng trong cùng khung kích thước cố định $16\text{px} \times 16\text{px}$.

### 1.2. Phân Tách Ranh Giới An Toàn 4 Tầng (4-Tier Safety Boundary)

```mermaid
flowchart TD
    subgraph Tier1["Tầng 1: Giao Diện Webview UI (Preact & Signals - Zero Node.js Runtime)"]
        FileTree["src/webview/components/commit/FileTree.tsx"]
        StagingItem["src/webview/components/staging/StagingFileItem.tsx"]
        ThemeIcon["src/webview/components/ui/ThemeIcon.tsx"]
        IconStore["src/webview/lib/stores/icon-theme.store.ts"]
        RpcClient["src/webview/lib/rpc/rpc-client.ts"]
        RpcHandler["src/webview/lib/rpc/rpc-handler.ts"]

        FileTree --> ThemeIcon
        StagingItem --> ThemeIcon
        ThemeIcon <--> IconStore
        IconStore -->|Gom lô vi nhiệm gửi icons.resolve| RpcClient
        RpcHandler -->|Nhận thông báo icons.themeChanged| IconStore
    end

    subgraph Tier2["Tầng 2: Điều Phối Backend (VS Code Extension Host)"]
        ViewCmd["src/extension/view-command.ts (Cấp localResourceRoots động)"]
        HtmlCsp["src/extension/html.ts (Chính sách CSP img-src & font-src)"]
        RpcServer["src/extension/rpc/rpc-server.ts"]
        IconsHandler["src/extension/handlers/icons.ts"]
        IconService["src/extension/icons/icon-theme-service.ts"]
        ConfigWatch["src/extension/watchers/config.watcher.ts"]
        IdeRegistry["Danh mục Extensions & Cấu hình Workbench của IDE"]

        RpcClient --> RpcServer
        RpcServer --> IconsHandler
        IconsHandler --> IconService
        IconService -->|Đọc manifest JSONC 1 lần & ánh xạ URI| IdeRegistry
        ConfigWatch -->|Theo dõi đổi Icon Theme / Color Theme / Extensions| IconService
        IconService -->|Cập nhật thư mục gốc tài nguyên| ViewCmd
        ConfigWatch -->|Phát thông báo icons.themeChanged| RpcHandler
        ViewCmd --> HtmlCsp
    end

    subgraph Tier3["Tầng 3: Biến Đổi Dữ Liệu An Toàn (GitCliMutator - Không Can Thiệp)"]
        Mutator["src/extension/mutator/gitCliMutator.ts (0 lệnh ghi phát sinh)"]
    end

    subgraph Tier4["Tầng 4: Đọc Tốc Độ Cao & Bố Cục Đồ Thị (F# Core & Git Queries - Không Can Thiệp)"]
        CoreDag["Nhân F# DAG Solver & Bộ Đọc Trạng Thái Git (0 chi phí tính toán phát sinh)"]
    end
```

### 1.3. Cam Kết Bảo Toàn Bất Biến Hình Học & Cô Lập Không Gian Tên SVG

1. **Bảo toàn tuyệt đối hình học đồ thị Phase 1 (100% Geometric Invariance)**:
   - Không chỉnh sửa hay tác động tới nút lục giác `HexagonNode.tsx`, mặt nạ cắt ảnh đại diện `clipPath`, khung phóng đại ảnh đại diện 5x `AvatarZoomPreview.tsx`, hiệu ứng phát quang dòng commit `CommitRow.tsx`, bảng ảo hóa `CommitTable.tsx`, hay nhân tính toán tọa độ DAG bằng F#.
   - Toàn bộ thành phần biểu tượng mới chỉ hoạt động bên trong hai vùng bảng lồng ghép hiện hữu là `CommitDetails.tsx` và `StagingArea.tsx`, tuyệt đối không làm thay đổi chiều cao dòng (`28px` của dòng tệp Staging, cấu trúc danh sách của `FileTree`) hay kích thước khung chứa.
2. **Cô lập tuyệt đối không gian định danh nội bộ SVG (SVG ID Namespace Isolation)**:
   - Nhiều bộ biểu tượng màu phức tạp (như Material Icon Theme hoặc VSCode Icons) sử dụng các thẻ chuyển sắc `linearGradient`, `radialGradient` hoặc `clipPath` với mã định danh ngắn trùng nhau giữa hàng trăm tệp `.svg`.
   - Nếu chèn trực tiếp mã nguồn thẻ SVG của biểu tượng vào cây DOM của Webview, các định danh này sẽ xung đột chéo với nhau và có nguy cơ va chạm với định danh SVG của đồ thị nhánh trung tâm.
   - Do đó, thiết kế bắt buộc mọi biểu tượng dạng tệp ảnh / vector từ theme phải được kết xuất thông qua **phần tử hình ảnh độc lập tham chiếu địa chỉ URI nội bộ** (hoặc lớp phông chữ riêng đối với theme ký tự), đảm bảo mỗi tệp `.svg` được trình duyệt đóng gói trong không gian tài liệu đồ họa hoàn toàn cô lập.
3. **Không phát sinh tương tác Git CLI**:
   - Tính năng này thuần túy đọc siêu dữ liệu giao diện của IDE ở tầng Extension Host, hoàn toàn không gọi tiến trình `git.exe`, không chạm tới thư mục `.git/`, và không phụ thuộc phiên bản Git cài đặt trên máy người dùng.

---

## 2. Đặc Tả Nghiệp Vụ Tầng Extension Host — Dịch Vụ Khám Phá & Phân Giải Biểu Tượng

### 2.1. Chiến Lược Khám Phá Tiện Ích, Cấp Quyền Tài Nguyên Động & Chính Sách CSP

1. **Định vị bộ File Icon Theme đang hoạt động**:
   - Dịch vụ đọc giá trị chuỗi của khóa cấu hình `iconTheme` trong nhóm cấu hình `workbench` của IDE.
   - Nếu giá trị bằng `null` hoặc chuỗi rỗng (người dùng chủ động chọn chế độ không dùng biểu tượng trong IDE), dịch vụ chuyển sang trạng thái **Tắt biểu tượng theme** và trả về siêu dữ liệu có `themeId` bằng `null`.
   - Nếu giá trị là một mã định danh khác rỗng, dịch vụ quét danh sách toàn bộ tiện ích mở rộng đang có trong `vscode.extensions.all` (bao gồm cả tiện ích cài thêm của người dùng lẫn tiện ích tích hợp sẵn của Antigravity / VS Code), tìm mục đóng góp trong mảng `contributes.iconThemes` có trường `id` trùng khớp chính xác với mã định danh đó để thu được: đường dẫn gốc của tiện ích chứa theme (`extensionUri`) và đường dẫn tương đối tới tệp đặc tả JSON của theme.
2. **Cấp quyền thư mục tài nguyên động cho Webview (`localResourceRoots`)**:
   - Mặc định, `WebviewPanel` trong `src/extension/view-command.ts` chỉ cho phép đọc tài nguyên tĩnh trong hai thư mục `media` và `out` của chính F-GitGraph. Nếu không mở quyền cho thư mục của tiện ích chứa Icon Theme, mọi địa chỉ `asWebviewUri` trỏ sang tệp `.svg` hoặc `.woff2` của theme sẽ bị giao thức bảo mật Webview chặn.
   - Khi khởi tạo `WebviewPanel` và mỗi khi sự kiện đổi cấu hình `workbench.iconTheme` hoặc sự kiện thay đổi danh sách tiện ích `vscode.extensions.onDidChange` kích hoạt, Extension Host tính toán lại danh sách `localResourceRoots` bao gồm: thư mục `media` của F-GitGraph, thư mục `out` của F-GitGraph, cộng thêm **đúng một thư mục gốc `extensionUri` của tiện ích chứa bộ Icon Theme đang kích hoạt** (nếu có), sau đó gán cập nhật trực tiếp vào thuộc tính tùy chọn của `Webview`.
   - Nguyên tắc tối quyền (Least Privilege): Chỉ cấp quyền đọc cho đúng tiện ích Icon Theme đang kích hoạt hiện tại, thu hồi quyền của tiện ích cũ ngay khi người dùng chuyển sang theme khác, tuyệt đối không mở quyền đọc toàn ổ đĩa hay thư mục người dùng.
3. **Cập nhật Chính sách Bảo mật Nội dung (`Content-Security-Policy` trong `src/extension/html.ts`)**:
   - Giữ nguyên quy tắc gốc `default-src 'none'` và `img-src` cho nguồn nội bộ `cspSource`, `https:` và `data:`.
   - Bổ sung chỉ thị `font-src` chỉ cho phép nguồn nội bộ `cspSource` của Webview nhằm cho phép trình duyệt nạp hợp lệ các tệp phông chữ biểu tượng nội bộ (như `.woff` / `.woff2` của bộ Seti) mà không mở bất kỳ quyền truy cập phông chữ từ mạng Internet bên ngoài.

### 2.2. Quy Tắc Đọc Tệp Đặc Tả JSONC, Chỉ Mục Ngôn Ngữ & Hợp Nhất Chế Độ Màu

1. **Bộ bóc tách an toàn định dạng JSON có chú thích (JSONC Parser)**:
   - Tệp đặc tả Icon Theme trong hệ sinh thái VS Code được phép chứa chú thích dòng đơn, chú thích khối nhiều dòng và dấu phẩy thừa ở phần tử cuối cùng.
   - Trước khi giải mã cấu trúc JSON, bộ nạp thực hiện bước tiền xử lý quét ký tự theo trạng thái chuỗi để giữ nguyên mọi nội dung nằm trong cặp dấu nháy kép, loại bỏ hoàn toàn chú thích dòng đơn, chú thích khối và dấu phẩy đứng ngay trước ngoặc đóng mảng hoặc ngoặc đóng đối tượng.
   - Tệp đặc tả chỉ được đọc từ ổ đĩa **đúng 1 lần duy nhất** khi khởi tạo hoặc khi người dùng thực sự đổi theme, sau đó cấu trúc chỉ mục đã chuẩn hóa được giữ sẵn trên RAM của Extension Host.
2. **Quy tắc giải quyết đường dẫn tài nguyên chuẩn VS Code & Chống leo thang thư mục**:
   - Theo đặc tả chuẩn của VS Code, mọi đường dẫn tương đối của biểu tượng (`iconPath` trong `iconDefinitions`) và đường dẫn phông chữ (`src.path` trong `fonts`) đều được tính tương đối từ **thư mục cha chứa chính tệp JSON đặc tả của theme** (không tính từ thư mục gốc của tiện ích mở rộng, vì tệp JSON thường nằm trong thư mục con như `icons/` hoặc `dist/`).
   - Sau khi chuẩn hóa đường dẫn tuyệt đối, dịch vụ kiểm tra ràng buộc đường dẫn đích bắt buộc phải nằm bên trong thư mục gốc `extensionUri` của tiện ích mở rộng đó; nếu đường dẫn vượt ra ngoài biên giới tiện ích hoặc trỏ tới giao thức mạng từ xa, định nghĩa biểu tượng đó bị loại bỏ an toàn.
3. **Chỉ mục ánh xạ ngôn ngữ từ hệ thống IDE (`LanguageIdIndex`)**:
   - Nhiều bộ biểu tượng (tiêu biểu là bộ Seti mặc định và một phần Material Icon Theme) gắn biểu tượng cho ngôn ngữ lập trình thông qua bảng `languageIds` (ví dụ `typescript`, `typescriptreact`, `fsharp`, `python`, `rust`, `jsonc`) thay vì lặp lại toàn bộ đuôi tệp trong bảng `fileExtensions`.
   - Dịch vụ quét siêu dữ liệu `contributes.languages` đã nạp sẵn trong bộ nhớ của `vscode.extensions.all` (không tốn bất kỳ thao tác đọc đĩa nào) để xây dựng hai bảng tra cứu chữ thường:
     - Bảng ánh xạ **tên tệp đặc thù sang mã ngôn ngữ** (từ trường `filenames` của ngôn ngữ, ví dụ `dockerfile`, `makefile`, `cmakelists.txt`).
     - Bảng ánh xạ **đuôi mở rộng sang mã ngôn ngữ** (từ trường `extensions` của ngôn ngữ, sau khi bỏ dấu chấm đầu và chuyển về chữ thường).
4. **Hợp nhất biến thể giao diện Sáng / Tối / Tương phản cao (`ColorThemeKind` Merging)**:
   - Tệp đặc tả Icon Theme gồm một lớp ánh xạ gốc (dành cho giao diện tối) và hai nhánh ghi đè tùy chọn là `light` (giao diện sáng) và `highContrast` (tương phản cao).
   - Dịch vụ kiểm tra `vscode.window.activeColorTheme.kind` hiện hành:
     - Khi ở chế độ **Tối (`Dark`)**: Sử dụng trực tiếp lớp ánh xạ gốc.
     - Khi ở chế độ **Sáng (`Light`)**: Xếp chồng các bảng ánh xạ trong nhánh `light` đè lên lớp ánh xạ gốc.
     - Khi ở chế độ **Tương phản cao tối (`HighContrast`)**: Xếp chồng nhánh `highContrast` đè lên lớp ánh xạ gốc.
     - Khi ở chế độ **Tương phản cao sáng (`HighContrastLight`)**: Xếp chồng tuần tự nhánh `light` rồi đến nhánh `highContrast` (nếu có) đè lên lớp ánh xạ gốc.
   - Toàn bộ khóa trong các bảng sau hợp nhất (`fileNames`, `fileExtensions`, `folderNames`, `folderNamesExpanded`, `languageIds`) đều được chuẩn hóa về chữ thường để tra cứu tức thời với độ phức tạp $O(1)$.

### 2.3. Thứ Tự Ưu Tiên Phân Giải Biểu Tượng Chuẩn IDE (Resolution Precedence)

```mermaid
sequenceDiagram
    participant UI as Webview (FileTree / StagingFileItem)
    participant Store as icon-theme.store.ts (Preact Signals)
    participant Host as Extension Host (IconsHandler & IconThemeService)
    participant IDE as VS Code / Antigravity Workbench & Theme Extension

    UI->>Store: Yêu cầu biểu tượng cho tên tệp & tên thư mục đang hiển thị
    alt Đã có trong bộ nhớ đệm phiên (Cache Hit) hoặc Theme = None
        Store-->>UI: Trả về ngay ResolvedIcon hoặc tín hiệu dùng SVG dự phòng (0ms, 0 RPC)
    else Chưa có trong bộ nhớ đệm (Cache Miss)
        Store->>Store: Gom toàn bộ khóa chưa có trong cùng vi nhiệm (queueMicrotask)
        Store->>Host: Gửi 1 yêu cầu RPC duy nhất icons.resolve (files[], folders[])
        alt Chưa nạp chỉ mục của Icon Theme hiện hành
            Host->>IDE: Đọc workbench.iconTheme, activeColorTheme & tệp JSONC 1 lần
            Host->>Host: Cập nhật localResourceRoots & lập bảng tra cứu chữ thường O(1)
        end
        Host->>Host: Phân giải từng tệp (fileNames -> fileExtensions kép/đơn -> languageIds -> file)
        Host->>Host: Phân giải từng thư mục cho cả 2 trạng thái Đóng & Mở + chuyển sang asWebviewUri
        Host-->>Store: Trả về IconResolveResult (theme meta, files map, folders map)
        Store->>Store: Đồng bộ thẻ phông chữ (nếu có) & gộp kết quả nguyên tử (batch)
        Store-->>UI: Tự động kích hoạt kết xuất lại đúng các biểu tượng vừa nạp
    end

    Note over Host,IDE: Khi người dùng đổi Icon Theme hoặc đổi giao diện Dark/Light
    IDE->>Host: Sự kiện onDidChangeConfiguration / onDidChangeActiveColorTheme
    Host->>Host: Tăng số phiên bản (version++), cập nhật localResourceRoots & xóa chỉ mục cũ
    Host-->>Store: Đẩy thông báo RPC icons.themeChanged (themeId, version, fonts)
    Store->>Store: Xóa bộ nhớ đệm phiên & tăng tín hiệu themeVersion
    UI->>Store: Tự động gom lô nạp lại biểu tượng theo theme mới
```

1. **Quy trình phân giải 4 cấp cho Tệp tin (nhận vào tên tệp cơ sở đã tách khỏi đường dẫn thư mục)**:
   - Chuẩn hóa tên tệp về chữ thường (bỏ khoảng trắng thừa hoặc dấu gạch chéo cuối nếu có; nếu chuỗi rỗng hoặc chứa ký tự NUL thì trả về `null` ngay).
   - **Cấp 1 — Khớp chính xác toàn bộ tên tệp (`fileNames`)**: Tra cứu nguyên tên tệp chữ thường trong bảng `fileNames` (nhận diện chính xác các tệp cấu hình đặc biệt như `package.json`, `tsconfig.json`, `pnpm-lock.yaml`, `.gitignore`, `vite.config.ts`).
   - **Cấp 2 — Khớp hậu tố đuôi tệp từ dài nhất đến ngắn nhất (`fileExtensions`)**: Duyệt lần lượt từng vị trí dấu chấm `.` trong tên tệp từ trái sang phải, lấy phần hậu tố phía sau dấu chấm (nếu khác rỗng) để tra cứu trong bảng `fileExtensions`. Cách duyệt từ trái sang phải đảm bảo các đuôi tệp ghép chuyên biệt như `test.ts`, `test.tsx`, `d.ts`, `config.js`, `module.css` luôn được ưu tiên khớp trước đuôi đơn `ts`, `tsx`, `js`, `css`.
   - **Cấp 3 — Khớp theo mã ngôn ngữ IDE (`languageIds`)**: Nếu hai cấp trên chưa khớp, dịch vụ tra cứu mã ngôn ngữ trong `LanguageIdIndex` (ưu tiên khớp toàn bộ tên tệp đặc thù trước, sau đó duyệt hậu tố đuôi tệp từ dài nhất đến ngắn nhất), mỗi khi tìm được một `languageId` thì kiểm tra trong bảng `languageIds` của theme.
   - **Cấp 4 — Biểu tượng tệp mặc định của theme (`file`)**: Nếu tất cả các cấp chuyên biệt đều không khớp, sử dụng mã định nghĩa biểu tượng mặc định `file` của theme. Nếu theme không khai báo hoặc định nghĩa bị hỏng, trả về `null`.
2. **Quy trình phân giải kép cho Thư mục (nhận vào tên thư mục đơn cấp)**:
   - Chuẩn hóa tên thư mục về chữ thường và giải quyết đồng thời **cả hai trạng thái** trong cùng một lần tra cứu để thao tác bấm đóng/mở thư mục trên Webview đạt độ trễ **0ms** mà không cần gọi lại RPC:
     - **Trạng thái Đóng (`closed`)**: Tra cứu tên thư mục trong bảng `folderNames` $\rightarrow$ dự phòng về định nghĩa `folder` mặc định của theme $\rightarrow$ dự phòng về `null`.
     - **Trạng thái Mở (`open`)**: Tra cứu tên thư mục trong bảng `folderNamesExpanded` $\rightarrow$ dự phòng sang bảng `folderNames` của chính tên thư mục đó (cho các theme dùng chung 1 biểu tượng màu cho cả đóng và mở) $\rightarrow$ dự phòng sang định nghĩa `folderExpanded` mặc định $\rightarrow$ dự phòng sang định nghĩa `folder` mặc định $\rightarrow$ dự phòng về `null`.
3. **Biên dịch định nghĩa biểu tượng sang dữ liệu hiển thị an toàn**:
   - Nếu bản ghi trong `iconDefinitions` chứa đường dẫn tệp ảnh (`iconPath`): chuyển đường dẫn tuyệt đối đã kiểm định sang chuỗi URL nội bộ thông qua `webview.asWebviewUri`, xuất đối tượng biến thể URI (`kind: "uri"`).
   - Nếu bản ghi chứa ký tự phông chữ (`fontCharacter`): giải mã chuỗi ký hiệu mã điểm lục phân (dạng dấu gạch chéo ngược theo sau bởi mã hex) thành ký tự chuỗi Unicode thực tế, kết hợp với tên họ phông chữ đã gắn hậu tố phiên bản theme (nhằm tránh xung đột bộ đệm phông chữ khi đổi theme), mã màu chữ `fontColor` (nếu có) và kích thước chữ `fontSize` (nếu có), xuất đối tượng biến thể ký tự (`kind: "glyph"`).

---

## 3. Hợp Đồng Từ Điển Dữ Liệu & Giao Thức RPC

### 3.1. Từ Điển Kiểu Dữ Liệu Biểu Tượng Chia Sẻ (`src/types/icon-theme.ts`)

Tệp kiểu dữ liệu mới `src/types/icon-theme.ts` (được tái xuất qua `src/types/index.ts`) tuyệt đối không phụ thuộc vào bất kỳ thư viện Node.js hay `vscode` nào để dùng chung an toàn cho cả Webview và Extension Host:

| Tên Kiểu Dữ Liệu | Cấu Trúc Trường & Kiểu Chi Tiết | Ý Nghĩa Nghiệp Vụ & Ràng Buộc |
| :--- | :--- | :--- |
| **`IconFontSource`** | - `uri`: `string`<br>- `format`: `string` | Một nguồn tệp phông chữ đã chuyển sang URI nội bộ Webview kèm định dạng chuẩn CSS (`woff2`, `woff`, `truetype`, `opentype`). |
| **`IconThemeFontFace`** | - `fontFamily`: `string`<br>- `src`: `IconFontSource[]`<br>- `weight`?: `string`<br>- `style`?: `string`<br>- `size`?: `string` | Đặc tả một họ phông chữ biểu tượng cần đăng ký động vào tài liệu Webview khi bộ theme hiện hành sử dụng biểu tượng dạng ký tự. |
| **`ResolvedUriIcon`** | - `kind`: `"uri"`<br>- `uri`: `string` | Biểu tượng đồ họa vector/ảnh được kết xuất qua thẻ hình ảnh độc lập trỏ tới địa chỉ `asWebviewUri`. |
| **`ResolvedGlyphIcon`** | - `kind`: `"glyph"`<br>- `text`: `string`<br>- `fontFamily`: `string`<br>- `color`?: `string`<br>- `fontSize`?: `string` | Biểu tượng dạng ký tự phông chữ kèm ký tự Unicode đã giải mã, tên họ phông chữ, màu sắc định danh và cỡ chữ tùy chọn. |
| **`ResolvedIcon`** | Hợp kiểu phân biệt (`ResolvedUriIcon \| ResolvedGlyphIcon`) | Kết quả phân giải của một biểu tượng đơn lẻ dựa trên trường khóa phân biệt `kind`. |
| **`ResolvedFolderIcon`** | - `closed`: `ResolvedIcon \| null`<br>- `open`: `ResolvedIcon \| null` | Cặp biểu tượng cho hai trạng thái đóng và mở của cùng một tên thư mục. |
| **`IconThemeMeta`** | - `themeId`: `string \| null`<br>- `version`: `number`<br>- `fonts`: `IconThemeFontFace[]` | Siêu dữ liệu phiên bản hiện hành của hệ thống Icon Theme. `themeId` bằng `null` khi người dùng tắt biểu tượng trong IDE; `version` là số nguyên tăng đơn điệu mỗi khi đổi theme hoặc chế độ màu. |
| **`IconResolveParams`** | - `files`: `string[]`<br>- `folders`: `string[]` | Tham số đầu vào của truy vấn gom lô: danh sách tên tệp cơ sở và danh sách tên thư mục đơn cấp cần phân giải. |
| **`IconResolveResult`** | - `theme`: `IconThemeMeta`<br>- `files`: `Record<string, ResolvedIcon \| null>`<br>- `folders`: `Record<string, ResolvedFolderIcon>` | Kết quả phản hồi truy vấn gom lô. Mọi khóa trong `files` và `folders` đều được chuẩn hóa về chữ thường để khớp trực tiếp với khóa bộ nhớ đệm phía Webview. |

### 3.2. Hợp Đồng Phương Thức Truy Vấn & Thông Báo Đẩy RPC (`src/types/rpc.types.ts`)

Mở rộng hệ thống RPC định kiểu hiện hữu tại `src/types/rpc.types.ts`, đăng ký bộ xử lý trong `src/extension/rpc/handlers.ts` và bộ lắng nghe thông báo trong `src/webview/lib/rpc/rpc-handler.ts`:

| Phân Loại | Định Danh Thông Điệp | Chiều Truyền | Cấu Trúc Dữ Liệu (`params` / `message` / `result`) | Quy Tắc Kiểm Định & Hạn Ngạch An Toàn |
| :---: | :--- | :---: | :--- | :--- |
| **Query Request** | **`icons.resolve`** | Webview $\rightarrow$ Extension Host | - **Tham số (`params`)**: `IconResolveParams`<br>- **Kết quả (`result`)**: `IconResolveResult` | - Kiểm định kiểu dữ liệu đầu vào: `files` và `folders` bắt buộc là mảng chuỗi (nếu sai kiểu, chuẩn hóa về mảng rỗng thay vì làm sập kênh RPC).<br>- Giới hạn an toàn mỗi lô tối đa **500 tên tệp** và **500 tên thư mục**; bỏ qua phần tử rỗng, quá 255 ký tự hoặc chứa ký tự NUL; tự động trích xuất phần tên cơ sở cuối cùng nếu đầu vào vô tình lẫn dấu gạch chéo đường dẫn.<br>- Thời gian thực thi trên RAM dưới **2ms** sau lần nạp chỉ mục đầu tiên. |
| **Push Notification** | **`icons.themeChanged`** | Extension Host $\rightarrow$ Webview | - **Nội dung (`message`)**: `IconThemeMeta` | Được phát qua `rpcNotify.notify` mỗi khi cấu hình `workbench.iconTheme` thay đổi, hoặc `vscode.window.onDidChangeActiveColorTheme` kích hoạt, hoặc tập tiện ích `vscode.extensions.onDidChange` biến động làm ảnh hưởng tới Icon Theme hiện hành. |

### 3.3. Chiến Lược Chịu Lỗi & Suy Giảm An Toàn (Fault Tolerance Matrix)

| STT | Tình Huống Biên / Sự Cố Kỹ Thuật | Cơ Chế Xử Lý Tự Phục Hồi Tại Backend & Webview | Trải Nghiệm Thị Giác Của Người Dùng |
| :-: | :--- | :--- | :--- |
| 1 | Người dùng đặt `workbench.iconTheme` thành `None` (rỗng hoặc không chọn) | Backend trả về siêu dữ liệu có `themeId` rỗng cùng hai bản đồ `files` và `folders` trống. Store phía Webview ghi nhận trạng thái tắt theme và ngừng gửi mọi yêu cầu `icons.resolve` tiếp theo cho đến khi có thông báo `icons.themeChanged` mới. | Hiển thị tức thì bộ biểu tượng vector đơn sắc dự phòng gọn gàng, 0 chi phí IPC. |
| 2 | Tiện ích Icon Theme vừa bị gỡ bỏ hoặc tệp JSON đặc tả không tồn tại / lỗi cú pháp nặng | Backend ghi nhận cảnh báo vào `logger.warn` (tiếng Anh), không ném ngoại lệ ra ngoài và trả về `themeId: null` an toàn. | Hiển thị biểu tượng vector đơn sắc dự phòng, bảng `CommitDetails` và `StagingArea` hoạt động bình thường 100%. |
| 3 | Một tệp `.svg` cụ thể bị thiếu trên ổ đĩa dù có tên trong JSON (khiến thẻ hình ảnh báo lỗi nạp) | Thành phần `ThemeIcon.tsx` bắt sự kiện lỗi nạp ảnh cục bộ trên đúng phần tử đó và chuyển trạng thái nội bộ của phần tử sang kết xuất SVG đơn sắc dự phòng. | Không bao giờ xuất hiện biểu tượng "ảnh vỡ" của trình duyệt; các tệp khác trong cùng danh sách vẫn giữ nguyên biểu tượng màu. |
| 4 | Yêu cầu RPC `icons.resolve` bị quá hạn hoặc lỗi truyền thông tạm thời | Store bắt ngoại lệ trong khối xử lý bất đồng bộ (không để lọt Unhandled Promise Rejection), gán kết quả dự phòng `null` cho các khóa trong lô hiện tại để chống lặp vô hạn. | Giữ nguyên biểu tượng SVG dự phòng mượt mà, không dịch chuyển bố cục. |
| 5 | Tệp đổi tên (`R`) hoặc xóa (`D`) hoặc tên tệp chứa Unicode, khoảng trắng, nhiều dấu chấm (`.test.tsx`), tệp ẩn không tên (`.gitignore`, `Dockerfile`) | Trích xuất tên cơ sở an toàn theo dấu phân tách đường dẫn chuẩn hóa (`/` và `\`); với bản ghi đổi tên/xóa trong `GitFileChange`, nếu `newFilePath` rỗng thì tự động lấy tên từ `oldFilePath`. | Nhận diện chính xác biểu tượng của cả tệp mới, tệp đổi tên, tệp đã xóa, tệp cấu hình ẩn và tệp đa hậu tố. |

---

## 4. Đặc Tả Kiến Trúc Tầng Giao Diện Webview & Quản Lý Trạng Thái

### 4.1. Cây Phân Rã Component & Điểm Ghép Nối Đồng Bộ

- **Thành phần nguyên tử dùng chung mới (`src/webview/components/ui/ThemeIcon.tsx`)**:
  - Thành phần `ThemeFileIcon`: Nhận tên tệp (hoặc đường dẫn tệp), cờ báo tệp đã xóa và lớp định kiểu khung ngoài tùy chọn.
  - Thành phần `ThemeFolderIcon`: Nhận tên thư mục, cờ trạng thái đang mở hay đang đóng và lớp định kiểu khung ngoài tùy chọn.
- **Điểm ghép nối 1 — Khung chi tiết lịch sử Commit (`CommitDetails.tsx`)**:
  - `FileTree.tsx`:
    - *Chế độ cây thư mục (`tree`)*: Mỗi dòng thư mục sử dụng `ThemeFolderIcon` theo tên thư mục và trạng thái đóng/mở hiện tại; mỗi dòng tệp tin sử dụng `ThemeFileIcon` theo tên tệp và trạng thái xóa.
    - *Chế độ danh sách phẳng (`list`)*: Mỗi dòng tệp tin sử dụng `ThemeFileIcon` đồng nhất với chế độ cây thư mục.
- **Điểm ghép nối 2 — Khu vực chuẩn bị Commit (`StagingArea.tsx` bọc trong `CornerCrossFrame.tsx`)**:
  - `StagingPanel.tsx` (hai phân khu *Staged Changes* và *Changes*):
    - `StagingFileItem.tsx`: Giữ nguyên huy hiệu vuông Neon $18\text{px} \times 18\text{px}$ ở đầu dòng, đặt `ThemeFileIcon` ngay kế tiếp trước cụm tên tệp nổi bật + đường dẫn thư mục phụ mờ, và giữ nguyên cụm nút tác vụ Hover-to-Reveal ở cuối dòng.

**Hợp đồng trách nhiệm của hai thành phần nguyên tử trong `src/webview/components/ui/ThemeIcon.tsx`**:
1. **`ThemeFileIcon`**:
   - Đầu vào: Chuỗi `fileName` (tên tệp hoặc đường dẫn tệp), cờ tùy chọn `deleted` (cho biết tệp mang trạng thái xóa `D`), và chuỗi `class` định kiểu khung ngoài tùy chọn.
   - Hành vi: Trích xuất tên tệp cơ sở, đọc kết quả từ `iconThemeStore` đồng thời đăng ký yêu cầu nạp nếu chưa có trong bộ nhớ đệm. Nếu kết quả thuộc họ địa chỉ ảnh URI (và chưa gặp lỗi nạp ảnh), kết xuất phần tử hình ảnh $16\text{px} \times 16\text{px}$; nếu thuộc họ ký tự phông chữ glyph, kết xuất phần tử văn bản ký tự căn giữa $16\text{px} \times 16\text{px}$ với màu gốc từ theme; nếu chưa nạp xong, gặp lỗi nạp ảnh hoặc IDE tắt theme, kết xuất ngay biểu tượng vector tệp đơn sắc dự phòng.
2. **`ThemeFolderIcon`**:
   - Đầu vào: Chuỗi `folderName` (tên thư mục), cờ logic `open` (trạng thái đang mở hay đóng), và chuỗi `class` tùy chọn.
   - Hành vi: Đọc bản ghi `ResolvedFolderIcon` gồm hai nhánh đóng và mở từ `iconThemeStore` theo `folderName`, chọn nhánh tương ứng với cờ `open`. Nếu có biểu tượng hợp lệ từ IDE thì kết xuất biểu tượng màu; nếu không có thì kết xuất đúng biểu tượng vector thư mục đóng hoặc thư mục mở đơn sắc dự phòng hiện hành.

### 4.2. Quản Lý Trạng Thái Phản Ứng & Gom Lô Vi Nhiệm Bằng Preact Signals (`src/webview/lib/stores/icon-theme.store.ts`)

Phân định rạch ròi giữa tín hiệu gốc (`signal`), tín hiệu dẫn xuất (`computed`) và hành động điều phối (`store actions`):

1. **Tín hiệu gốc (`signal`)**:
   - `activeThemeId`: Kiểu `Signal<string | null | undefined>`, khởi tạo `undefined` (`undefined` biểu thị chưa truy vấn lần đầu; `null` biểu thị người dùng tắt Icon Theme; chuỗi khác rỗng là mã bộ Icon Theme đang kích hoạt).
   - `themeVersion`: Kiểu `Signal<number>`, khởi tạo `0`. Đồng bộ với số phiên bản từ Extension Host để chống ghi đè bởi phản hồi RPC cũ đến trễ sau khi đổi theme.
   - `themeFonts`: Kiểu `Signal<IconThemeFontFace[]>`, khởi tạo mảng rỗng. Danh sách phông chữ biểu tượng của theme hiện tại.
   - `fileIconCache`: Kiểu `Signal<ReadonlyMap<string, ResolvedIcon | null>>`, khởi tạo `Map` rỗng. Lưu kết quả phân giải theo khóa tên tệp cơ sở chữ thường.
   - `folderIconCache`: Kiểu `Signal<ReadonlyMap<string, ResolvedFolderIcon>>`, khởi tạo `Map` rỗng. Lưu cặp biểu tượng đóng/mở theo khóa tên thư mục chữ thường.
2. **Tín hiệu dẫn xuất (`computed`)**:
   - `isIconThemeDisabled`: Kiểu `ReadonlySignal<boolean>`, tính từ điều kiện `activeThemeId.value === null`.
   - `hasCustomIconFonts`: Kiểu `ReadonlySignal<boolean>`, tính từ điều kiện `themeFonts.value.length > 0`.
3. **Cơ chế Gom Lô Vi Nhiệm (Microtask Coalescing) & Hành động của Store (`store actions`)**:
   - `ensureIconsQueued(files, folders)`:
     - Nếu `isIconThemeDisabled.value` đang bằng `true`, thoát ngay lập tức (0 thao tác).
     - Chuẩn hóa từng tên về tên cơ sở chữ thường; chỉ những khóa chưa nằm trong `fileIconCache` / `folderIconCache` và chưa nằm trong tập đang bay (`inflightFiles` / `inflightFolders`) mới được đưa vào hàng đợi chờ (`pendingFiles` / `pendingFolders`).
     - Nếu có ít nhất một khóa mới vừa được thêm và chưa có tác vụ xả hàng đợi nào đang đặt lịch, đăng ký **đúng một vi nhiệm (`queueMicrotask`)** duy nhất ở cuối lượt kết xuất Preact hiện tại. Nhờ đó, dù một commit có 200 dòng tệp và 30 thư mục cùng mount đồng thời, toàn bộ yêu cầu cũng được gộp thành **đúng 1 gói RPC `icons.resolve` duy nhất** (sau khi đã khử trùng lặp chỉ còn vài chục khóa tên/đuôi).
   - Hành động xả hàng đợi vi nhiệm:
     - Cắt lát tối đa 500 tên tệp và 500 tên thư mục mỗi lô (nếu còn dư, tự động đặt lịch vi nhiệm kế tiếp), chuyển các khóa sang tập đang bay và gửi truy vấn RPC `icons.resolve` qua `rpcClient`.
     - Khi nhận phản hồi: Nếu `result.theme.version` nhỏ hơn `themeVersion.value` hiện tại (phản hồi cũ trước lúc đổi theme), bỏ qua an toàn. Ngược lại, trong một khối cập nhật nguyên tử (`batch`), cập nhật `activeThemeId`, `themeVersion`, đồng bộ `themeFonts` vào một thẻ định kiểu chuyên biệt duy nhất trên phần đầu tài liệu DOM (`data-icon-theme-fonts`), và gộp toàn bộ kết quả mới vào bản sao của `fileIconCache` cùng `folderIconCache`.
     - Khi gặp lỗi RPC: Xóa khóa khỏi tập đang bay và ghi nhận giá trị dự phòng `null` cho lô đó trong phiên bản hiện tại để ngăn vòng lặp gọi lại liên tục.
   - `applyThemeChanged(meta)`:
     - Được gọi từ `rpc-handler.ts` khi nhận thông báo đẩy `icons.themeChanged`.
     - Trong một khối `batch` nguyên tử: cập nhật `activeThemeId`, `themeVersion`, `themeFonts`, đồng bộ lại thẻ phông chữ DOM, và làm rỗng hoàn toàn `fileIconCache`, `folderIconCache`, tập chờ cùng tập đang bay. Ngay ở nhịp kết xuất tự động kế tiếp của Preact, các thành phần `ThemeFileIcon` / `ThemeFolderIcon` đang mở trên màn hình sẽ tự động gom thành 1 lô mới để tải biểu tượng của theme vừa chuyển.
   - `resetIconThemeStore()`: Đặt lại toàn bộ tín hiệu và tập nội bộ về trạng thái khởi tạo ban đầu (phục vụ kiểm thử đơn vị cô lập).

### 4.3. Bắt Sự Kiện & Bảo Toàn Điều Hướng Bàn Phím (Accessibility & Keyboard Shortcuts)

- Phần tử biểu tượng bên trong `ThemeFileIcon` và `ThemeFolderIcon` thuần túy đóng vai trò trang trí trực quan bên cạnh nhãn văn bản đã có sẵn tên tệp/thư mục, do đó bắt buộc gắn thuộc tính ẩn với trình đọc màn hình (`aria-hidden="true"`), tắt khả năng kéo thả ảnh (`draggable="false"`), và không tự nhận tiêu điểm bàn phím (`tabIndex` không đặt).
- Toàn bộ thao tác chuột và phím tắt hiện hữu trên hai phân khu được bảo toàn 100%:
  - Trên **`CommitDetails.tsx` & `FileTree.tsx`**: Phím `Tab`, `Enter` và `Space` tiếp tục đóng/mở nút thư mục (`aria-expanded`), mở khung so sánh vi sai (`viewDiff`) trên dòng tệp văn bản, và chuyển đổi mượt giữa chế độ `tree` / `list`.
  - Trên **`StagingArea.tsx`**: Phím `Ctrl + Enter` (Windows/Linux) hoặc `Cmd + Enter` (macOS) để tạo commit nhanh, phím `Esc` để đóng hộp thoại xác nhận hủy thay đổi (`DiscardConfirmModal`), cùng thao tác nhấp dòng xem diff và nhấp nút mở tệp giữ nguyên hành vi.

---

## 5. Quy Chuẩn Thẩm Mỹ Cyber-Lab & Tương Tác Vi Mô

### 5.1. Bảo Toàn Khung Đinh Tán Góc (`CornerCrossFrame`) & Đường Viền Phát Quang Inspector

- Phân khu `StagingArea.tsx` giữ nguyên cấu trúc lồng bên trong `CornerCrossFrame.tsx` với 4 đinh tán chữ thập `+` định vị âm `-6px` phông đơn cách và 3 trạng thái phát quang chuẩn (Idle mờ `0.5`, Hover mờ `0.8`, Active/Focus sáng `1.0` màu tím Neon `#a855f7` kèm bóng tỏa `6px`).
- Phân khu `CommitDetails.tsx` giữ nguyên khung viền phát quang tím Neon đặc trưng và chiều cao cố định `COMMIT_DETAILS_HEIGHT`, đảm bảo việc thay biểu tượng tệp/thư mục nâng tầm độ sắc nét bên trong mà không làm xê dịch khung Inspector dù chỉ 1 pixel.

### 5.2. Kích Thước Khung Biểu Tượng, Tách Biệt Độ Rực Màu Gốc & Hover-to-Reveal

1. **Hộp kích thước bất biến chống nhảy dòng (Zero-Layout-Shift Box)**:
   - Mọi biểu tượng (dù là ảnh SVG từ theme, ký tự glyph từ phông chữ hay SVG đơn sắc dự phòng) đều nằm trong hộp khung cố định **$16\text{px} \times 16\text{px}$** (`size-4 shrink-0`, căn giữa hai chiều ngang dọc), đặt cách nhãn tên tệp/thư mục một khoảng đệm cố định (`6px` đến `8px`).
2. **Nguyên tắc bảo toàn màu gốc của Icon Theme kết hợp tín hiệu trạng thái Git**:
   - **Điểm cải tiến thị giác then chốt**: Trong thiết kế cũ của `FileTree.tsx`, biểu tượng mặc định bị ép màu đơn sắc theo màu chữ (`fill-fg`) và làm mờ cứng ở mức `60%`. Nếu áp dụng độ mờ `60%` lên biểu tượng màu của Antigravity, màu sắc đặc trưng của các ngôn ngữ (xanh TypeScript, tím F#, vàng JSON, cam Rust/HTML...) sẽ bị xỉn và nhạt màu trên nền tối Cyber-Lab.
   - **Quy chuẩn mới**:
     - Với biểu tượng màu từ IDE (`"uri"` hoặc `"glyph"`): Hiển thị ở **độ rực màu gốc 100% (`opacity: 1`)** cho tất cả thư mục và các tệp ở trạng thái Thêm mới (`A`), Sửa đổi (`M`), Đổi tên (`R`), Chưa theo dõi (`U`). Riêng đối với tệp mang trạng thái **Đã xóa (`D`)**, biểu tượng giảm nhẹ độ mờ xuống **`65%`** để truyền tải trực quan trạng thái tệp đã bị gỡ bỏ nhưng vẫn nhận diện rõ loại ngôn ngữ của tệp đó.
     - Với biểu tượng SVG đơn sắc dự phòng (khi người dùng tắt theme hoặc chưa có biểu tượng): Hiển thị theo màu chữ giao diện với độ mờ tinh tế **`65%`** để phân tách nhẹ nhàng với chữ tên tệp.
     - Nhãn văn bản tên tệp trong `FileTree.tsx` tiếp tục giữ nguyên màu sắc ngữ nghĩa Git (`text-git-added`, `text-git-modified`, `text-git-deleted`), và dòng tệp trong `StagingFileItem.tsx` tiếp tục giữ nguyên huy hiệu vuông Neon $18\text{px} \times 18\text{px}$ ở đầu dòng.
3. **Bảo toàn tuyệt đối cơ chế Hover-to-Reveal**:
   - Cụm nút thao tác nhanh trên từng dòng `StagingFileItem.tsx` (Open File, Stage/Unstage, Discard) tiếp tục ẩn hoàn toàn ở trạng thái nghỉ (`opacity: 0`) và chỉ hiện mượt trong `150ms cubic-bezier(0.4, 0, 0.2, 1)` khi con trỏ chuột rê qua dòng đó. Biểu tượng tệp mới đóng vai trò định danh tĩnh gọn gàng bên cạnh tên tệp, tuyệt đối không làm phát sinh thêm nút bấm gây rối mắt.

### 5.3. Bảng Token Màu Sắc & Hiển Thị Đa Chế Độ (Dark Mode & Light Mode)

| Thành Phần Thị Giác | Chế Độ Tối (Dark Mode) | Chế Độ Sáng (Light Mode) | Quy Tắc Thích Ứng Tự Động |
| :--- | :--- | :--- | :--- |
| **Biểu tượng màu từ IDE (Tệp A / M / R / U & Thư mục)** | Biến thể gốc (`dark`) của Icon Theme ở `opacity: 1.0` | Biến thể `light` của Icon Theme (nếu theme có định nghĩa ghi đè) ở `opacity: 1.0` | Tự động chuyển đổi tức thì qua sự kiện `onDidChangeActiveColorTheme` và thông báo `icons.themeChanged`. |
| **Biểu tượng màu từ IDE (Tệp đã xóa `D`)** | Biến thể `dark` ở `opacity: 0.65` | Biến thể `light` ở `opacity: 0.65` | Giảm nhẹ độ sáng để đồng điệu với trạng thái tệp bị xóa nhưng giữ nguyên sắc thái nhận diện loại tệp. |
| **Biểu tượng SVG đơn sắc dự phòng (Fallback)** | Màu chữ chính `#f8fafc` (`fill-fg`) ở `opacity: 0.65` | Màu chữ chính `#0f172a` (`fill-fg`) ở `opacity: 0.65` | Dùng cho chế độ `workbench.iconTheme = None` hoặc khi mục tra cứu trả về `null`. |
| **Huy hiệu trạng thái Staging ($18\text{px} \times 18\text{px}$)** | `A`: `#10b981`, `M`: `#f59e0b`, `D`: `#ef4444`, `R`: `#a855f7`, `U`: `#64748b` | `A`: `#059669`, `M`: `#d97706`, `D`: `#dc2626`, `R`: `#9333ea`, `U`: `#475569` | Giữ nguyên 100% hệ token Cyber-Lab hiện hành trong `src/webview/styles.css`. |
| **Nền dòng khi rê chuột (`row-hover`)** | Token `--vscode-list-hoverBackground` trên nền `#0f172a` | Token `--vscode-list-hoverBackground` trên nền `#f8fafc` | Tương phản rõ nét với cả biểu tượng màu rực lẫn chữ tên tệp trên cả hai nền Sáng và Tối. |

---

## 6. Phân Rã Công Việc Theo Hợp Đồng Hộp Đen I/O & Trạm Thẩm Định Thiết Kế

### 6.1. Danh Mục Task Hộp Đen (Contract-First Black-Box Tasks)

#### Task 12.1: Định Nghĩa Hợp Đồng Kiểu Dữ Liệu Biểu Tượng & Mở Rộng Giao Thức RPC (`src/types/`)
- **Mục tiêu:** Khai báo trọn bộ từ điển kiểu dữ liệu biểu tượng không phụ thuộc Node.js tại `src/types/icon-theme.ts`, tái xuất qua `src/types/index.ts`, đồng thời đăng ký phương thức truy vấn `icons.resolve` vào `RpcMethodMap` và thông báo đẩy `icons.themeChanged` vào `RpcNotificationMap` tại `src/types/rpc.types.ts`.
- **Input:** Không có tham số thực thi lúc chạy (khai báo hợp đồng kiểu tĩnh cấp biên dịch TypeScript).
- **Output:** Tập kiểu biên dịch nghiêm ngặt gồm `IconFontSource`, `IconThemeFontFace`, `ResolvedIcon`, `ResolvedFolderIcon`, `IconThemeMeta`, `IconResolveParams`, `IconResolveResult` tích hợp đầy đủ vào `RpcMethodMap` và `RpcNotificationMap`.
- **Thiết kế tham chiếu (Design Ref):** Mục 3.1 và Mục 3.2 trong tài liệu này.

#### Task 12.2: Xây Dựng Dịch Vụ Đọc JSONC, Chỉ Mục Ngôn Ngữ & Phân Giải Biểu Tượng IDE (`src/extension/icons/icon-theme-service.ts`)
- **Mục tiêu:** Hiện thực hóa dịch vụ `IconThemeService` tại tầng Extension Host chịu trách nhiệm: bóc tách an toàn tệp đặc tả JSONC của Icon Theme đang kích hoạt, lập chỉ mục `LanguageIdIndex` từ `vscode.extensions.all`, hợp nhất nhánh màu `light` / `highContrast` theo `activeColorTheme`, phân giải ưu tiên 4 cấp cho tệp và phân giải kép đóng/mở cho thư mục, chống leo thang đường dẫn ngoài thư mục tiện ích và quản lý số phiên bản `version`.
- **Input:**
  - Phương thức phân giải lô `resolveBatch`: Nhận đối tượng tham số `IconResolveParams` và một hàm ánh xạ chuyển đổi đường dẫn tài nguyên `vscode.Uri` sang chuỗi địa chỉ Webview nội bộ.
  - Phương thức lấy thư mục gốc tài nguyên `getActiveThemeExtensionUri`: Không tham số.
  - Phương thức làm mới khi đổi cấu hình `invalidate`: Không tham số (tăng `version`, xóa bản lưu chỉ mục theme cũ, trả về `IconThemeMeta` mới).
- **Output:**
  - `resolveBatch`: `Promise<IconResolveResult>` (không bao giờ ném ngoại lệ ra ngoài; suy giảm an toàn về `themeId: null` nếu thiếu theme hoặc lỗi tệp).
  - `getActiveThemeExtensionUri`: `vscode.Uri | undefined`.
  - `invalidate`: `Promise<IconThemeMeta>`.
- **Thiết kế tham chiếu (Design Ref):** Mục 2.1, Mục 2.2, Mục 2.3 và Mục 3.3 trong tài liệu này.

#### Task 12.3: Ghép Nối RPC Handler, Cấp Quyền `localResourceRoots` Động, CSP `font-src` & Watcher Đổi Theme Thời Gian Thực (`src/extension/`)
- **Mục tiêu:** Mở rộng `tests/extension/__mocks__/vscode.ts` bổ sung giả lập cho `extensions` và `ColorThemeKind` / `activeColorTheme`; đăng ký handler `icons.resolve` tại `src/extension/handlers/icons.ts` và `src/extension/rpc/handlers.ts`; bổ sung `font-src` nội bộ vào `src/extension/html.ts`; cập nhật động `webview.options.localResourceRoots` trong `src/extension/view-command.ts`; mở rộng `src/extension/watchers/config.watcher.ts` lắng nghe thay đổi `workbench.iconTheme`, `onDidChangeActiveColorTheme` và `extensions.onDidChange` để cập nhật `localResourceRoots` và phát thông báo `icons.themeChanged`.
- **Input:**
  - Handler `iconsResolve`: `params: unknown` (kiểm định và làm sạch thành `IconResolveParams`, cắt trần 500 mục mỗi mảng), sử dụng hàm ánh xạ `asWebviewUri` của bảng Webview đang mở.
  - Watcher sự kiện IDE: Sự kiện đổi cấu hình `ConfigurationChangeEvent`, sự kiện đổi `ColorTheme`, và sự kiện đổi danh mục `extensions`.
- **Output:**
  - Handler `iconsResolve`: `Promise<IconResolveResult>`.
  - Watcher sự kiện IDE: `vscode.Disposable` (tự động đồng bộ `localResourceRoots` và gọi `rpcNotify.notify("icons.themeChanged", meta)`).
- **Thiết kế tham chiếu (Design Ref):** Mục 2.1, Mục 3.2 và Mục 3.3 trong tài liệu này.

#### Task 12.4: Xây Dựng Kho Trạng Thái Preact Signals Gom Lô Vi Nhiệm & Quản Lý Phông Chữ Động (`src/webview/lib/stores/icon-theme.store.ts`)
- **Mục tiêu:** Xây dựng kho trạng thái phản ứng `iconThemeStore` sử dụng Preact Signals với hàng đợi gom lô `queueMicrotask`, chống ghi đè lệch phiên bản `themeVersion`, quản lý phần tử định kiểu phông chữ động mang thuộc tính đánh dấu `data-icon-theme-fonts` trên đầu tài liệu cho các theme dạng phông chữ, và nối nhánh xử lý thông báo đẩy `icons.themeChanged` trong `src/webview/lib/rpc/rpc-handler.ts`.
- **Input:**
  - Hành động `getFileIcon`: Nhận tham số `fileName` kiểu `string` (tên tệp hoặc đường dẫn tệp cần lấy biểu tượng).
  - Hành động `getFolderIcon`: Nhận tham số `folderName` kiểu `string` và cờ `open` kiểu `boolean` (tên thư mục và trạng thái đóng/mở).
  - Hành động `applyThemeChanged`: Nhận tham số `meta` kiểu `IconThemeMeta` (siêu dữ liệu thông báo đổi theme từ Extension Host).
- **Output:**
  - `getFileIcon`: `ResolvedIcon | null | undefined` (`undefined` khi đang chờ lô nạp đầu tiên, `null` khi dùng SVG dự phòng, `ResolvedIcon` khi có biểu tượng từ IDE).
  - `getFolderIcon`: `ResolvedIcon | null | undefined`.
  - `applyThemeChanged`: `void` (cập nhật nguyên tử các tín hiệu và xóa bộ đệm cũ).
- **Thiết kế tham chiếu (Design Ref):** Mục 4.2 và Mục 3.3 trong tài liệu này.

#### Task 12.5: Xây Dựng Thành Phần `ThemeIcon.tsx` & Tích Hợp Đồng Bộ Vào `FileTree.tsx` Cùng `StagingFileItem.tsx`
- **Mục tiêu:** Hiện thực hóa `ThemeFileIcon` và `ThemeFolderIcon` trong `src/webview/components/ui/ThemeIcon.tsx` (hỗ trợ cả ảnh URI có bẫy lỗi `onError`, ký tự phông chữ glyph, và SVG đơn sắc dự phòng trong khung cố định $16\text{px} \times 16\text{px}$); thay thế biểu tượng tĩnh trong `src/webview/components/commit/FileTree.tsx` (cho cả chế độ `tree` và `list`, xử lý cả tệp xóa/đổi tên) và chèn `ThemeFileIcon` vào `src/webview/components/staging/StagingFileItem.tsx` ngay sau huy hiệu trạng thái Neon $18\text{px} \times 18\text{px}$.
- **Input:**
  - Thành phần `ThemeFileIcon`: Nhận thuộc tính `fileName` kiểu `string` (bắt buộc), `deleted` kiểu `boolean` (tùy chọn) và `class` kiểu `string` (tùy chọn).
  - Thành phần `ThemeFolderIcon`: Nhận thuộc tính `folderName` kiểu `string` (bắt buộc), `open` kiểu `boolean` (bắt buộc) và `class` kiểu `string` (tùy chọn).
- **Output:**
  - Phần tử giao diện Preact kích thước cố định $16\text{px} \times 16\text{px}$, hiển thị đúng biểu tượng màu của IDE (giảm độ mờ về `65%` khi `deleted === true`) hoặc biểu tượng vector đơn sắc dự phòng.
- **Thiết kế tham chiếu (Design Ref):** Mục 4.1, Mục 4.3 và Mục 5 trong tài liệu này.

### 6.2. Trạm Thẩm Định Thiết Kế (Design Verification Gate)

1. **Đã có đủ Type (Kiểu dữ liệu) để biểu diễn Input và Output chưa?**
   - **ĐẠT**: Toàn bộ kiểu dữ liệu đầu vào, đầu ra, hợp kiểu phân biệt hai họ biểu tượng (`"uri"` và `"glyph"`), siêu dữ liệu phông chữ và hợp đồng thông điệp RPC (`icons.resolve`, `icons.themeChanged`) đều đã được đặc tả tường minh từng trường và kiểu dữ liệu trong Mục 3.1 và Mục 3.2, không dùng kiểu mơ hồ.
2. **Thiết kế đã xử lý hết các trường hợp biên (Edge Cases) chưa?**
   - **ĐẠT**: Đã bao quát toàn bộ kịch bản biên: người dùng tắt biểu tượng (`None`), tệp cấu hình theme định dạng JSONC có chú thích và dấu phẩy thừa, đường dẫn tương đối tính từ thư mục con chứa tệp JSON, đường dẫn độc hại vượt ngoài thư mục tiện ích, theme chỉ khai báo `languageIds` thay vì `fileExtensions` (như Seti), đuôi tệp kép nhiều dấu chấm (`.test.tsx`, `.d.ts`), tệp ẩn bắt đầu bằng dấu chấm (`.gitignore`, `.eslintrc.json`), tệp không đuôi (`Dockerfile`, `Makefile`), tệp đã xóa (`D`) hoặc đổi tên (`R`), tệp ảnh `.svg` bị thiếu trên ổ đĩa gây lỗi nạp thẻ ảnh, xung đột định danh nội bộ giữa các SVG, phản hồi RPC cũ đến trễ sau khi đổi theme, và lô lớn vượt 500 phần tử.
3. **Thiết kế có yêu cầu gọi dữ liệu/hàm nào mà hệ thống hiện tại chưa có không?**
   - **ĐẠT**: Các API nền tảng của VS Code (`workspace.getConfiguration`, `extensions.all`, `extensions.onDidChange`, `window.activeColorTheme`, `window.onDidChangeActiveColorTheme`, `webview.asWebviewUri`, `webview.options`) và hạ tầng RPC định kiểu (`rpcClient`, `rpcServer`, `rpcNotify`) cùng Preact Signals đều đã sẵn có 100% trong dự án, không cần cài thêm bất kỳ gói phụ thuộc bên ngoài nào. Điểm thiếu duy nhất trong bộ giả lập kiểm thử `tests/extension/__mocks__/vscode.ts` (chưa có đối tượng `extensions` và `ColorThemeKind`) đã được nhận diện trước và đưa thẳng vào đầu **Task 12.3**.

---

## 7. Ma Trận Kiểm Thử Đơn Vị Song Hành (Parallel Unit Testing Matrix)

> Lưu ý: Toàn bộ tệp kiểm thử tuân thủ đuôi mở rộng `.test.ts` khớp chính xác với cấu hình quét tệp của `vitest.config.ts` và `tests/webview/tsconfig.json`.

| Tệp Kiểm Thử Độc Lập | Module / Component Mục Tiêu | Kịch Bản Kiểm Thử Chi Tiết Bắt Buộc |
| :--- | :--- | :--- |
| `tests/extension/icons/icon-theme-service.test.ts` | `src/extension/icons/icon-theme-service.ts` | 1. **Giải mã JSONC**: Đọc thành công tệp đặc tả chứa chú thích dòng đơn, chú thích khối nhiều dòng, dấu phẩy thừa cuối mảng/đối tượng và chuỗi chứa ký tự `//` bên trong nháy kép.<br>2. **Thứ tự ưu tiên tệp 4 cấp**: Kiểm chứng thứ tự `fileNames` (`package.json`) > `fileExtensions` đuôi ghép (`app.test.tsx` khớp `test.tsx` trước `tsx`) > `fileExtensions` đuôi đơn > `languageIds` (tra qua `contributes.languages` cho `.fs` $\rightarrow$ `fsharp`) > `file` mặc định.<br>3. **Phân giải thư mục Đóng & Mở**: Khớp đúng `folderNames` và `folderNamesExpanded` (kể cả fallback từ mở về đóng khi thiếu nhánh expanded).<br>4. **Họ biểu tượng Font Glyph (Seti)**: Giải mã đúng chuỗi `fontCharacter` lục phân sang ký tự Unicode, màu `fontColor` và danh sách `IconThemeFontFace`.<br>5. **Hợp nhất Dark / Light / HighContrast**: Tự động áp nhánh ghi đè `light` khi `activeColorTheme` ở chế độ Sáng.<br>6. **Chế độ None & Chống leo thang đường dẫn**: Trả về `themeId: null` khi tắt theme; loại bỏ an toàn `iconPath` trỏ vượt ra ngoài thư mục gốc của tiện ích theme. |
| `tests/extension/handlers/icons.test.ts` | `src/extension/handlers/icons.ts` & `config.watcher.ts` | 1. **Làm sạch & cắt trần đầu vào RPC**: Truyền tham số sai kiểu, chuỗi rỗng, chuỗi chứa NUL byte hoặc mảng vượt 500 phần tử $\rightarrow$ Xử lý an toàn, cắt đúng hạn ngạch và chuẩn hóa khóa chữ thường.<br>2. **Phát sự kiện đổi theme thời gian thực**: Giả lập đổi `workbench.iconTheme` và đổi `activeColorTheme` $\rightarrow$ Xác nhận `localResourceRoots` được cập nhật đúng thư mục theme mới và `rpcNotify` phát thông báo `icons.themeChanged` với `version` tăng dần. |
| `tests/webview/stores/icon-theme.store.test.ts` | `src/webview/lib/stores/icon-theme.store.ts` | 1. **Gom lô vi nhiệm & khử trùng lặp**: Gọi liên tiếp 20 yêu cầu tra cứu tệp/thư mục trùng lặp trong cùng một lượt đồng bộ $\rightarrow$ Chỉ phát sinh **đúng 1 lời gọi** truy vấn RPC `icons.resolve` với danh sách khóa đã khử trùng.<br>2. **Trúng bộ nhớ đệm (Cache Hit)**: Các lần tra cứu sau cho cùng tên tệp/thư mục trả về ngay lập tức, không phát sinh thêm lời gọi RPC.<br>3. **Làm mới nóng khi nhận `icons.themeChanged` & Chống phản hồi trễ**: Khi nhận thông báo phiên bản mới, bộ đệm cũ bị xóa sạch, phần tử định kiểu `data-icon-theme-fonts` được cập nhật, và phản hồi RPC mang `version` cũ đến muộn bị loại bỏ an toàn.<br>4. **Tắt RPC khi `themeId` rỗng**: Không gửi thêm bất kỳ truy vấn nào khi IDE không dùng Icon Theme. |
| `tests/webview/components/ui/ThemeIcon.test.ts` | `src/webview/components/ui/ThemeIcon.tsx` | 1. **Kết xuất biến thể URI**: Render phần tử hình ảnh $16\text{px} \times 16\text{px}$ ẩn với trình đọc màn hình, tắt kéo thả, độ rực 100% cho tệp thường và độ mờ `65%` cho tệp đã xóa.<br>2. **Tự phục hồi khi ảnh lỗi**: Giả lập sự kiện lỗi nạp ảnh trên phần tử hình ảnh $\rightarrow$ Tự động chuyển ngay sang kết xuất biểu tượng vector đơn sắc dự phòng mà không để lại ảnh vỡ.<br>3. **Kết xuất biến thể Glyph**: Render đúng ký tự Unicode, họ phông chữ và mã màu trực tiếp từ theme.<br>4. **Kết xuất dự phòng (Fallback)**: Render đúng biểu tượng vector thư mục đóng, thư mục mở và tệp đơn sắc khi store trả về giá trị rỗng. |
| `tests/webview/components/commit/FileTree.test.ts` | `src/webview/components/commit/FileTree.tsx` | 1. **Chế độ cây thư mục (`tree`)**: Render đúng `ThemeFolderIcon` ở trạng thái mở mặc định, bấm đóng thư mục chuyển ngay sang biểu tượng đóng mà không gọi thêm RPC, bấm lại mở ra bình thường.<br>2. **Chế độ danh sách phẳng (`list`)**: Render đầy đủ `ThemeFileIcon` cho mọi tệp kèm màu chữ trạng thái Git (`A`/`M`/`D`/`R`) và thống kê dòng cộng/trừ.<br>3. **Tương tác xem Diff & Tệp nhị phân**: Nhấp vào dòng tệp văn bản gọi đúng hành động `viewDiff`; tệp nhị phân vẫn bị vô hiệu hóa nhấp chuột đúng quy chuẩn. |
| `tests/webview/components/staging/StagingFileItem.test.ts` | `src/webview/components/staging/StagingFileItem.tsx` | 1. **Bảo toàn 100% kịch bản hiện hữu**: Huy hiệu vuông Neon $18\text{px} \times 18\text{px}$ (`A`/`M`/`D`/`R`/`U`), tách tên tệp + đường dẫn thư mục mờ, Hover-to-Reveal (`opacity-0 group-hover:opacity-100`) và các nút Stage / Unstage / Discard / Open File / Diff đều hoạt động không đổi.<br>2. **Hiển thị đồng bộ `ThemeFileIcon`**: Xác nhận biểu tượng loại tệp từ IDE xuất hiện đúng vị trí giữa huy hiệu trạng thái Neon và tên tệp, tự động áp độ mờ `65%` cho tệp có trạng thái `D`. |

---

## 8. Tiêu Chí Nghiệm Thu Kỹ Thuật & Bảng Kiểm Định Chất Lượng 12 Điểm

### 8.1. Tiêu Chí Nghiệm Thu Định Lượng (Acceptance Criteria)

- **Độ chính xác đồng bộ thị giác**: Biểu tượng tệp và thư mục (cả đóng lẫn mở) trong `CommitDetails` (chế độ `tree` & `list`) và `StagingArea` khớp 100% với cây Explorer của Antigravity / VS Code trên cả hai họ theme SVG (ví dụ Material Icon Theme) và Font Glyph (ví dụ Seti), trên cả giao diện Dark Mode và Light Mode.
- **Ngân sách hiệu năng & dung lượng**:
  - Tăng trưởng kích thước tài nguyên ảnh đóng gói trong `.vsix`: **0 KB**.
  - Tác động lên tốc độ cuộn bảng đồ thị DAG `CommitTable`: **0%** (không chạy bất kỳ logic biểu tượng tệp nào khi đang cuộn đồ thị).
  - Số lượng yêu cầu RPC `icons.resolve` khi mở một commit mới: **Tối đa 1 yêu cầu gom lô** cho các loại tên/đuôi chưa từng gặp trong phiên, và **0 yêu cầu RPC** khi đóng/mở thư mục hoặc khi mở các commit tiếp theo có cùng tập loại tệp đã lưu đệm.
  - Thời gian phân giải một lô trên RAM tại Extension Host (sau lần đọc JSON đầu tiên): **$< 5\text{ms}$**; tổng độ trễ hiển thị giao diện **$< 50\text{ms}$**, không giật khung hình (`0px` layout shift).
- **Chất lượng biên dịch & kiểm thử**: 100% bài kiểm thử trong `pnpm run test` (`backend`, `extension`, `webview`), `pnpm run typecheck` và `pnpm run lint` đạt trạng thái PASS tuyệt đối, không phát sinh lỗi `[DESIGN_DEFECT]` tồn đọng.

### 8.2. Bảng Kiểm Định Chất Lượng Thiết Kế 12 Tiêu Chí (12-Point Quality Gate)

| STT | Tiêu Chí Kiểm Tra (Checklist) | Yêu Cầu Đạt Chuẩn | Trạng Thái |
| :-: | :--- | :--- | :---: |
| 1 | **Không có code mẫu** | Toàn bộ tài liệu viết hoàn toàn bằng ngôn ngữ tự nhiên, sơ đồ Mermaid và bảng từ điển dữ liệu; không chứa bất kỳ khối code mẫu hay mã giả nào. | **Đạt** |
| 2 | **Ranh giới Webview sạch** | Tầng Webview hoàn toàn không truy cập hệ thống tệp `fs`, tiến trình `child_process` hay API Node.js; chỉ giao tiếp qua RPC định kiểu và URI nội bộ. | **Đạt** |
| 3 | **Ủy thác Git CLI an toàn** | Không phát sinh thao tác ghi kho hay truy cập trực tiếp `.git/`; bảo toàn nguyên vẹn tầng `GitCliMutator`. | **Đạt** |
| 4 | **Tương thích đa phiên bản** | Hoạt động độc lập hoàn toàn với phiên bản Git CLI và tương thích chuẩn đặc tả Icon Theme xuyên suốt các phiên bản VS Code / Antigravity. | **Đạt** |
| 5 | **Đầy đủ hợp đồng RPC** | Đặc tả đầy đủ kiểu dữ liệu, giới hạn kiểm định đầu vào và cơ chế chịu lỗi cho truy vấn `icons.resolve` và thông báo `icons.themeChanged`. | **Đạt** |
| 6 | **Tương thích Preact Signals** | Phân định rõ tín hiệu gốc (`activeThemeId`, `themeVersion`, `themeFonts`, `fileIconCache`, `folderIconCache`), tín hiệu dẫn xuất (`isIconThemeDisabled`, `hasCustomIconFonts`) và gom lô `batch`. | **Đạt** |
| 7 | **Đồng bộ Token Cyber-Lab** | Bảo toàn `CornerCrossFrame` 4 đinh tán `+`, huy hiệu vuông Neon $18\text{px} \times 18\text{px}$, và tự động thích ứng biến thể biểu tượng theo Dark Mode / Light Mode. | **Đạt** |
| 8 | **Hover-to-Reveal rõ ràng** | Giữ nguyên 100% cơ chế ẩn nút tác vụ khi nghỉ và hiện mượt 150ms khi rê chuột trên từng dòng `StagingFileItem`. | **Đạt** |
| 9 | **Bảo toàn hình học SVG** | Giữ nguyên 100% `HexagonNode.tsx`, `clipPath` ảnh đại diện, phóng đại 5x, tọa độ DAG F# và cô lập không gian tên SVG biểu tượng qua thẻ ảnh độc lập. | **Đạt** |
| 10 | **Có ma trận Unit Test** | Ma trận kiểm thử phủ kín 6 tệp test độc lập trải dài từ dịch vụ Backend, RPC Handler, Signals Store tới các Component UI. | **Đạt** |
| 11 | **Contract-First I/O** | 100% các Task con (12.1 đến 12.5) được định nghĩa theo chuẩn Hộp Đen với Input, Output và Design Ref tường minh. | **Đạt** |
| 12 | **Đạt trạm thẩm định (Gate)** | Đã vượt qua trọn vẹn 3 câu hỏi kiểm định về tính sẵn sàng của Types, độ phủ Edge Cases và sự hiện diện của Dependencies (kể cả mock kiểm thử). | **Đạt** |

---

## 9. Lịch Sử Sửa Đổi Thiết Kế (Revision History)

| Phiên Bản | Ngày | Phân Loại | Người Sửa | Nội Dung Thay Đổi & Căn Nguyên Kỹ Thuật |
| :---: | :---: | :---: | :---: | :--- |
| **v1.0.0** | 2026-12-18 | Tạo mới | AI Architect | Khởi tạo bản đặc tả kỹ thuật đồng bộ hệ thống File Icon Theme từ IDE (Antigravity / VS Code) vào cả Khung Lịch Sử Commit (`FileTree`) lẫn Khu Vực Chuẩn Bị Commit (`StagingFileItem`) theo kiến trúc gom lô vi nhiệm và cấp quyền tài nguyên động. |
