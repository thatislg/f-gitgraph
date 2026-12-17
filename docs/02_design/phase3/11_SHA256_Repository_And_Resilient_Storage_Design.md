# 11. Thiết Kế Hỗ Trợ Kho Git SHA-256 & Kiến Trúc Tầng Đọc Đồ Thị Tự Phục Hồi (SHA-256 Repository Support & Resilient Graph Storage Design)

Tài liệu này đặc tả chi tiết kiến trúc tầng đọc dữ liệu Git đa cấp tự phục hồi trong nhân F# Native AOT (`f-gitgraph-core`), hợp đồng mở rộng giao thức nhị phân MessagePack qua đường ống Stdio IPC, cơ chế chia lô truy vấn siêu dữ liệu commit phòng vệ giới hạn dòng lệnh Windows, cùng quy chuẩn giao diện hiển thị trạng thái lỗi Cyber-Lab trên Webview nhằm giải quyết triệt để bài toán hỗ trợ kho mã nguồn **Git SHA-256 (`extensions.objectformat = sha256`)** và các định dạng kho Git thế hệ mới.

> [!NOTE]
> Mọi nội dung trong tài liệu này tuân thủ nghiêm ngặt quy chuẩn [RULE-TECHNICAL-DESIGN-BY-WORD](../RULES_DESIGN_SPECIFICATION.md): thiết kế và đặc tả hoàn toàn bằng ngôn ngữ tự nhiên (**Design by Word**), tập trung vào kiến trúc phân tầng, ranh giới an toàn 4 tầng, bảng từ điển dữ liệu I/O, sơ đồ luồng xử lý và ma trận kiểm thử; **tuyệt đối không sử dụng mã nguồn mẫu, mã giả (pseudo-code) hoặc khối code dưới bất kỳ hình thức nào**.
>
> Toàn bộ thông báo lỗi và nhãn giao diện người dùng (UI) **sử dụng tiếng Anh chuẩn mực làm ngôn ngữ chính thức**. Phần diễn giải tiếng Việt trong tài liệu đóng vai trò đặc tả kỹ thuật.
>
> 📌 **Truy vết hồ sơ sự cố (Issue Traceability)**: [002_SHA_256.md — Hỗ trợ Git SHA-256 trong F-GitGraph](../../05_issues/002_SHA_256.md).

---

## 1. Tầm Nhìn, Mục Tiêu & Ranh Giới An Toàn Dữ Liệu 4 Tầng

### 1.1. Mục Tiêu Cốt Lõi

1. **Hỗ trợ trọn vẹn kho mã nguồn Git SHA-256 (64-char OID)**: Đảm bảo F-GitGraph nạp, giải bố cục đồ thị DAG, lọc nhánh, sắp xếp thứ tự (Topological / Date), tra cứu siêu dữ liệu, xem vi sai tệp (`vscode.diff`) và sao chép mã băm chính xác 100% trên các kho cấu hình `core.repositoryformatversion = 1` và `extensions.objectformat = sha256`.
2. **Kiến trúc tầng đọc 3 cấp tự phục hồi (3-Level Resilient Storage Cascade)**:
   - Bảo toàn nguyên vẹn tốc độ 1–2ms của cơ chế ánh xạ bộ nhớ `CommitGraph` và tốc độ đọc in-process của thư viện C `LibGit2` (`git2-5853918`) trên 100% kho SHA-1 hiện hữu.
   - Tự động chuyển mạch trong suốt sang bộ đọc dòng chảy `GitCliReader` ngay trong nhân F# khi `LibGit2` từ chối mở kho do gặp định dạng mở rộng mới (`sha256`, `reftable`, cấu hình worktree/submodule phức tạp), hoạt động đồng nhất cho cả chế độ xem toàn bộ nhánh lẫn lọc từng nhánh cụ thể.
3. **Kế thừa nhất quán đường dẫn thực thi Git (`gitPath`) xuyên tiến trình**: Đồng bộ cấu hình đường dẫn nhị phân Git từ VS Code Extension Host xuống tiến trình F# Sidecar qua giao thức nhị phân MessagePack mà vẫn giữ tương thích ngược 100% với các khung gói tin hiện hành.
4. **Phòng vệ tràn độ dài dòng lệnh hệ điều hành Windows**: Ngăn chặn nguy cơ vượt ngưỡng 32.767 ký tự của hàm hệ thống `CreateProcess` trên Windows khi truy vấn siêu dữ liệu cho hàng trăm mã băm dài 64 ký tự cùng lúc.
5. **Chấm dứt hoàn toàn hiện tượng "màn hình trống câm lặng" (Zero Silent Blank Table)**: Mọi sự cố phát sinh trong quá trình khởi tạo hoặc nạp đồ thị từ Sidecar đều phải được bắt giữ tại tầng kho trạng thái Webview và phản ánh thành bảng thông báo lỗi chuẩn thẩm mỹ Cyber-Lab kèm thao tác thử lại tức thời.

### 1.2. Phân Tách Ranh Giới An Toàn 4 Tầng (4-Tier Safety Boundary)

```mermaid
flowchart TD
    subgraph Tier1["Tầng 1: Giao Diện Webview UI (Preact & Signals — Zero Node.js Runtime)"]
        GraphView["src/webview/layout/GraphView.tsx"]
        ErrorCard["Khung Báo Lỗi Đồ Thị (CornerCrossFrame + Retry)"]
        WindowStore["src/webview/lib/stores/graph-window.store.ts"]
        RpcClient["src/webview/lib/rpc/rpc-client.ts"]
        GraphView --> ErrorCard
        GraphView <--> WindowStore
        WindowStore -->|Gửi yêu cầu 'graph.load' & 'graph.window'| RpcClient
    end

    subgraph Tier2["Tầng 2: Điều Phối Backend & Cầu Nối Sidecar (VS Code Extension Host)"]
        RpcServer["src/extension/rpc/rpc-server.ts"]
        GraphHandler["src/extension/handlers/graph.ts"]
        BridgeService["src/extension/sidecar/graph-bridge-service.ts"]
        DataBridge["src/extension/sidecar/graph-data-bridge.ts"]
        SidecarMgr["src/extension/sidecar/sidecar-manager.ts"]
        RpcClient --> RpcServer
        RpcServer --> GraphHandler
        GraphHandler --> BridgeService
        BridgeService -->|Truyền repoPath, branch, ordering, config.gitPath| DataBridge
        DataBridge -->|Khung nhị phân MessagePack Stdio| SidecarMgr
    end

    subgraph Tier3["Tầng 3: Biến Đổi Dữ Liệu An Toàn (GitCliMutator)"]
        Mutator["src/extension/mutator/gitCliMutator.ts"]
        Mutator -->|100% thao tác ghi qua mảng tham số & cờ '--'| NativeGitWrite["Tiến trình Git gốc (git.exe)"]
    end

    subgraph Tier4["Tầng 4: Tầng Đọc Tốc Độ Cao & Bố Cục Đồ Thị (F# Core Engine & Backend Queries)"]
        StorageCascade["F# Storage.fs: Bộ Điều Phối Đọc 3 Cấp"]
        L1_MMF["Cấp 1: CommitGraph.fs (Memory-Mapped SHA-1 & SHA-256)"]
        L2_LibGit2["Cấp 2: LibGit2.fs (In-Process C git2-5853918 cho SHA-1)"]
        L3_CliReader["Cấp 3: GitCliReader.fs (Streaming git rev-list chỉ đọc)"]
        DagSolver["F# Graph.fs: TopoSort + Lanes + Parallel Geometry"]
        MetaQuery["src/backend/queries/commitMetadata.ts (Chia lô 150 hashes)"]

        SidecarMgr --> StorageCascade
        StorageCascade -->|Xem toàn bộ nhánh & có tệp đơn hợp lệ| L1_MMF
        StorageCascade -->|Lọc nhánh hoặc thiếu commit-graph| L2_LibGit2
        L2_LibGit2 -->|Thất bại do SHA-256 / extension mới| L3_CliReader
        L1_MMF --> DagSolver
        L2_LibGit2 --> DagSolver
        L3_CliReader -->|Đọc luồng stdout chỉ đọc| NativeGitRead["Tiến trình Git gốc (git.exe)"]
        L3_CliReader --> DagSolver
        DataBridge -->|Truy vấn siêu dữ liệu theo lô an toàn| MetaQuery
        MetaQuery -->|Thực thi SimpleGit.raw theo lô| NativeGitRead
    end
```

### 1.3. Cam Kết Bảo Toàn Bất Biến Hình Học & Định Hướng Tiến Hóa Dài Hạn

- **Bảo toàn tuyệt đối hình học Phase 1 (100% Geometric Invariance)**:
  - Toàn bộ cấu trúc nút lục giác `HexagonNode.tsx`, mặt nạ cắt ảnh đại diện (`clipPath`), phóng đại ảnh đại diện 5x (`AvatarZoomPreview.tsx`), hiệu ứng vầng sáng Neon chuyển sắc trên dòng commit (`CommitRow.tsx`), và giải thuật phân làn / định tuyến đường nối bo góc vuông trong `src/core-engine/Graph/Graph.fs` **được giữ nguyên 100%, không chỉnh sửa dù chỉ 1 dòng hay 1 pixel**.
  - Mọi thay đổi ở nhân F# chỉ diễn ra phía trước ranh giới dữ liệu `GraphSnapshot` (tầng `Storage` và `Transport`); đầu vào của tầng giải thuật `Graph.fs` không thay đổi.
  - Khung thông báo lỗi trên Webview chỉ thay thế vùng bảng rỗng khi `graphLoadError` khác `null`, tuyệt đối không chèn phần tử làm xô lệch bố cục 3 phân vùng (`WorkspaceLayout.tsx`) hay thanh công cụ bánh xe lục giác (`GlobalToolbar.tsx`).
- **Định vị trong lộ trình kiến trúc 2 giai đoạn**:
  - **Giai đoạn hiện tại (Bản thiết kế này — Phương án A)**: Xây dựng nhánh dự phòng `GitCliReader` để vận hành chính xác 100% với mọi kho SHA-256 ngay lập tức, không làm biến động chuỗi cung ứng nhị phân C đa nền tảng.
  - **Giai đoạn tương lai (Phương án C — Pure F# Storage Engine)**: Khi phát triển bộ giải mã Packfile, Loose Objects và `commit-graph-chain` thuần F# để tiến tới loại bỏ hoàn toàn thư viện C `LibGit2`, chính module `GitCliReader` của bản thiết kế này sẽ đóng vai trò vừa là **chuẩn đối chiếu kiểm thử vi sai (Differential Oracle)** trong bộ test tự động, vừa là **lưới an toàn cuối cùng** cho các định dạng kho hiếm gặp.

---

## 2. Đặc Tả Nghiệp Vụ Tầng F# Storage, Giao Thức Sidecar & Truy Vấn Backend

### 2.1. Luồng Điều Phối Đọc Đồ Thị 3 Cấp Tự Phục Hồi (`Storage.fs`)

```mermaid
sequenceDiagram
    participant Host as Extension Host (GraphDataBridge)
    participant Daemon as F# Daemon (Transport.fs)
    participant Reader as F# GitReader (Storage.fs)
    participant MMF as CommitGraph.fs (MMF)
    participant LG2 as LibGit2.fs (P/Invoke)
    participant CLI as GitCliReader.fs (Streaming)

    Host->>Daemon: Khung InitializeRepo (repoPath, branch?, ordering?, gitPath?)
    Daemon->>Reader: readGraphWith(gitPath, repoPath, branch)
    alt Chế độ toàn bộ nhánh (None hoặc "*")
        Reader->>MMF: tryRead(.git/objects/info/commit-graph)
        alt Đọc thành công tệp đơn không phân mảnh (numBaseGraphs = 0)
            MMF-->>Reader: Some(CommitGraphData — SHA-1 hoặc SHA-256)
            Reader-->>Daemon: Ok(GraphSnapshot)
        else Không có tệp, tệp phân mảnh hoặc lỗi định dạng
            MMF-->>Reader: None
            Reader->>LG2: openRepository(repoPath) & Walk(None)
            alt Kho SHA-1 hợp lệ trên LibGit2
                LG2-->>Reader: Ok(hashes) -> buildFromHashes
                Reader-->>Daemon: Ok(GraphSnapshot)
            else Thất bại (Kho SHA-256, reftable, worktree...)
                LG2-->>Reader: Error(_)
                Reader->>CLI: readGraph(gitPath, repoPath, None)
                CLI-->>Reader: Result<GraphSnapshot, GitError>
                Reader-->>Daemon: Result<GraphSnapshot, GitError>
            end
        end
    else Chế độ lọc theo một nhánh cụ thể (Some branchName)
        Reader->>LG2: openRepository(repoPath) & Walk(Some branchName)
        alt Kho SHA-1 hợp lệ trên LibGit2
            LG2-->>Reader: Ok(hashes) -> buildFromHashes
            Reader-->>Daemon: Ok(GraphSnapshot)
        else Thất bại (Kho SHA-256 hoặc lỗi mở kho LibGit2)
            LG2-->>Reader: Error(_)
            Reader->>CLI: readGraph(gitPath, repoPath, Some branchName)
            CLI-->>Reader: Result<GraphSnapshot, GitError>
            Reader-->>Daemon: Result<GraphSnapshot, GitError>
        end
    end
    Daemon-->>Host: Khung InitSuccess (commitCount, maxLane, commits) hoặc Opcode.Error
```

### 2.2. Danh Mục Các Lệnh Git CLI, Cờ An Toàn & Tương Thích Đa Phiên Bản

1. **Lệnh đọc phả hệ đồ thị toàn bộ nhánh trong `GitCliReader.fs`**:
   - **Tập tham số mảng tiến trình (Argument List)**: Truyền tuần tự từng phần tử qua `ProcessStartInfo.ArgumentList` (tuyệt đối không ghép chuỗi qua shell): `-c`, `core.quotepath=false`, `rev-list`, `--topo-order`, `--timestamp`, `--parents`, `--exclude=refs/stash`, `--all`.
   - **Ý nghĩa kỹ thuật các cờ**:
     - `--topo-order` và `--timestamp`: Xuất mỗi commit trên một dòng bắt đầu bằng thời gian committer Unix (giây kể từ epoch), khớp 100% với trường `Committer.Timestamp` mà nhánh `LibGit2` đang sử dụng.
     - `--parents`: Liệt kê đầy đủ mã băm của commit hiện tại cùng toàn bộ các commit cha trực tiếp trên cùng một dòng (hỗ trợ từ commit gốc 0 cha, commit thường 1 cha, merge 2 cha tới octopus merge $\ge 3$ cha).
     - `--exclude=refs/stash` đặt ngay trước `--all`: Quét toàn bộ nhánh cục bộ, nhánh từ xa, thẻ tag và cả `HEAD` (kể cả khi đang ở trạng thái Detached HEAD), nhưng loại trừ các commit chỉ mục nội bộ của ngăn xếp Stash để không làm ô nhiễm cây lịch sử (đồng nhất hành vi với nhánh `LibGit2` và `CommitGraph`). Khi kho hoàn toàn rỗng (chưa có commit đầu tiên, `HEAD` chưa sinh), tổ hợp `--exclude=refs/stash --all` thoát an toàn với mã `0` và luồng xuất rỗng.

2. **Lệnh đọc phả hệ đồ thị lọc theo một nhánh cụ thể trong `GitCliReader.fs`**:
   - **Kiểm định an toàn đầu vào trước khi gọi tiến trình**: Tên nhánh yêu cầu không được rỗng sau khi cắt khoảng trắng, không chứa ký tự NUL, và **tuyệt đối không được bắt đầu bằng dấu gạch ngang `-`** nhằm triệt tiêu 100% nguy cơ tiêm cờ lệnh (Argument/Flag Injection) trên mọi phiên bản Git. Nếu vi phạm, từ chối ngay tại tầng F# mà không khởi chạy tiến trình.
   - **Tập tham số mảng tiến trình**: `-c`, `core.quotepath=false`, `rev-list`, `--topo-order`, `--timestamp`, `--parents`, `<branchName>`, `--`.
   - **Cờ phân tách an toàn `--`**: Bắt buộc đứng ngay sau `<branchName>` để khẳng định với Git rằng tham số đứng trước là tên tham chiếu (revision), tuyệt đối không diễn giải nhầm thành đường dẫn tệp trên đĩa khi trong kho có tệp trùng tên nhánh.

3. **Lệnh đọc siêu dữ liệu commit theo lô trong `commitMetadata.ts`**:
   - **Tập tham số mảng tiến trình cho mỗi lô**: `log`, `--no-walk`, `--format=<chuỗi định dạng phân tách>`, theo sau là tối đa **150 mã băm commit đã kiểm định** của lô hiện tại, kết thúc bằng cờ `--` để ngăn diễn giải mã băm thành đường dẫn tệp.
   - **Bộ lọc tiền xử lý**: Loại bỏ mọi phần tử rỗng hoặc mã định danh giả lập dòng chưa commit (`"*"`) trước khi chia lô, đảm bảo không bao giờ truyền ký tự đại diện `*` xuống `git log`.

4. **Chiến lược tương thích đa phiên bản Git (Version Compatibility Strategy)**:
   - Các cờ `rev-list --topo-order --timestamp --parents` và `--` có mặt từ Git 1.5+, cờ `--exclude` có từ Git 2.7+, nên tương thích hoàn toàn với cả các bản Git cũ (`< 2.23`) lẫn hiện đại mà không cần chạy bước thăm dò phiên bản riêng.
   - Kho định dạng SHA-256 (`extensions.objectformat = sha256`) đòi hỏi bản cài đặt Git của máy người dùng từ phiên bản **2.29 trở lên** (khuyến nghị **2.42+** khi Git gỡ nhãn thực nghiệm cho SHA-256). Nếu người dùng mở một kho SHA-256 trên máy chỉ cài bản Git quá cũ khiến `git rev-list` báo lỗi không nhận diện được `objectformat`, tầng `GitCliReader` bắt thông điệp từ `stderr` và chuẩn hóa thành hướng dẫn tiếng Anh rõ ràng yêu cầu nâng cấp Git CLI thay vì báo nhầm là không tìm thấy kho.

### 2.3. Thuật Toán Bóc Tách Luồng Dữ Liệu & Gia Cố Tệp Nhị Phân `CommitGraph`

#### A. Thuật toán bóc tách luồng `git rev-list` và tính bậc Topo dùng chung

1. **Thiết lập tiến trình phi khóa, tương thích Native AOT**:
   - Khởi tạo tiến trình với `FileName = gitPath` (hoặc `"git"` khi chuỗi cấu hình rỗng), `WorkingDirectory = repoPath`, `UseShellExecute = false`, `CreateNoWindow = true`, mã hóa `StandardOutputEncoding` và `StandardErrorEncoding` cố định là UTF-8 không BOM.
   - Đọc đồng thời luồng `StandardOutput` theo từng dòng (streaming line-by-line) và thu thập `StandardError` bất đồng bộ để tránh hiện tượng khóa chết đường ống bộ đệm hệ điều hành (pipe buffer deadlock) trên các kho có hàng trăm nghìn commit.
2. **Phân tích từng dòng bản ghi phả hệ**:
   - Bỏ qua các dòng rỗng hoặc chỉ chứa khoảng trắng.
   - Tách dòng theo ký tự khoảng trắng ASCII (`' '`):
     - Trường thứ nhất: Phân tích sang số nguyên 64-bit (`int64`) làm `CommitTime` (nếu lỗi cú pháp số, gán mặc định `0L`).
     - Trường thứ hai: Phân tích qua `GitHash.tryParse` làm mã băm định danh commit hiện tại (chấp nhận đúng 40 ký tự hex cho `GitHash.Sha1` hoặc 64 ký tự hex cho `GitHash.Sha256`; nếu dòng bị hỏng không khớp độ dài/ký tự hex thì trả về lỗi `CorruptGitObject` hoặc bỏ qua an toàn).
     - Các trường từ vị trí thứ ba trở đi (nếu có): Phân tích từng trường qua `GitHash.tryParse` thành danh sách mã băm commit cha theo đúng thứ tự gốc (cha thứ nhất là nhánh chính, các cha tiếp theo là nhánh được gộp).
3. **Ánh xạ chỉ số đồ thị & tính thế hệ Topo (Shared Kahn Generation Computation)**:
   - Tách hàm tính thế hệ topo bằng thuật toán hàng đợi Kahn đang nằm nội bộ trong `Storage.fs` thành một hàm dùng chung cấp module `Storage` (nhận vào mảng `Parents: int[][]`, trả về mảng `Generation: uint32[]` với commit gốc mang bậc `1u`, commit con mang bậc `1 + max(bậc các cha)`).
   - Cả nhánh `LibGit2` lẫn nhánh `GitCliReader` đều gọi chung hàm này để bảo đảm kết quả sắp xếp Topological và Date đồng nhất tuyệt đối 100%.
   - Với các bản sao nông (shallow clone) mà mã băm cha không nằm trong tập commit thu thập được, bảng tra cứu chỉ số `Dictionary<GitHash, int>` tự động lược bỏ cạnh cha ngoài biên giới giống hệt nhánh `LibGit2`.

#### B. Gia cố ranh giới an toàn cho bộ đọc nhị phân `CommitGraph.fs`

Để đảm bảo `CommitGraph.tryRead` vận hành chuẩn xác trên mọi kho SHA-256 có tệp `.git/objects/info/commit-graph` thực tế:

1. **Kiểm định nghiêm ngặt phần đầu tệp (8-byte Header Validation)**:
   - Byte 4 (phiên bản định dạng) bắt buộc bằng `1`.
   - Byte 5 (phiên bản thuật toán băm `hashVersion`) chỉ chấp nhận giá trị `1` (SHA-1, `hashLen = 20` byte) hoặc `2` (SHA-256, `hashLen = 32` byte); mọi giá trị khác phải trả về `None` để chuyển xuống tầng dưới.
   - Byte 7 (`numBaseGraphs` — số lượng tệp đồ thị cơ sở trong chuỗi `commit-graph-chain`): Nếu lớn hơn `0`, tệp hiện tại chỉ là một lát cắt tăng trưởng tham chiếu chỉ số cha sang tệp khác; bộ đọc tệp đơn bắt buộc trả về `None` để tránh truy cập lệch chỉ số cha, nhường quyền đọc đầy đủ cho `LibGit2` hoặc `GitCliReader`.
2. **Giải mã đúng chuẩn 30-bit Generation & 34-bit Commit Timestamp trong khối `CDAT`**:
   - Theo đặc tả định dạng `commit-graph` của Git, tại mỗi bản ghi `(hashLen + 16)` byte, 4 byte tại vị trí `hashLen + 8` lưu số thế hệ topo ở **30 bit cao** và 2 bit cao nhất của thời gian commit ở **2 bit thấp**.
   - Bộ đọc cần dịch phải logic 2 bit trên giá trị 32-bit tại `hashLen + 8` để thu được giá trị `Generation` chuẩn xác, đồng thời ghép 2 bit thấp đó với 32 bit tại `hashLen + 12` để bảo toàn mốc thời gian `CommitTime` 64-bit không bị sai lệch thứ tự topo giữa các nhánh.

#### C. Chuẩn hóa phân loại lỗi trong `LibGit2.fs`

- Trong `LibGit2.openRepository`, chỉ khi mã trả về của `git_repository_open` bằng `-3` (`GIT_ENOTFOUND`) mới phân loại là `GitError.RepositoryNotFound`; với mọi mã lỗi âm khác (chẳng hạn `-1` khi gặp `extensions.objectformat = sha256` hoặc `extensions.refstorage = reftable`), trả về `GitError.NativeLibraryError(r, "git_repository_open")` để phản ánh trung thực bản chất sự cố từ thư viện C trước khi tầng `Storage.fs` kích hoạt `GitCliReader`.

### 2.4. Thuật Toán Chia Lô Truy Vấn Siêu Dữ Liệu (`commitMetadata.ts`)

1. **Hằng số kích thước lô an toàn (`METADATA_BATCH_SIZE`)**: Ấn định bằng **150 mã băm mỗi lô**. Với mã băm SHA-256 dài 64 ký tự cộng 1 khoảng trắng phân tách, mỗi lô chỉ chiếm xấp xỉ $150 \times 65 = 9.750$ ký tự — thấp hơn rất xa giới hạn $32.767$ ký tự của Windows `CreateProcess`, đồng thời đủ lớn để một cửa sổ cuộn tiêu chuẩn (100 dòng) vẫn chỉ cần **đúng 1 lần gọi `git log` duy nhất** không phát sinh thêm tiến trình.
2. **Quy trình thực thi**:
   - Lọc sạch danh sách `hashes` đầu vào: chỉ giữ các chuỗi khác rỗng và khác `"*"`. Nếu sau khi lọc danh sách rỗng, trả về ngay `Map` rỗng mà không gọi Git.
   - Khởi chạy song song: một lời gọi `getRefs` duy nhất để lấy toàn bộ nhãn nhánh/tag của kho, cùng chuỗi các lô `git log --no-walk` (mỗi lô tối đa 150 mã băm).
   - Hợp nhất toàn bộ bản ghi `GitCommitNode` từ các lô vào một bảng `Map<string, GitCommitNode>` duy nhất rồi gắn danh sách `refs` theo khóa mã băm đầy đủ (40 hoặc 64 ký tự).

---

## 3. Hợp Đồng Từ Điển Dữ Liệu & Giao Thức RPC

### 3.1. Hợp Đồng Giao Thức Nhị Phân Sidecar (`Transport.fs` & `protocol.ts`)

Mở rộng lược đồ bản đồ MessagePack của gói tin **`InitializeRepo` (Opcode `0x01`, chiều TS $\rightarrow$ F#)** theo cơ chế tương thích ngược tuyệt đối:

| Tên Khóa MessagePack | Kiểu Dữ Liệu MessagePack | Bắt Buộc? | Giá Trị Mặc Định Khi Vắng Mặt | Quy Tắc Kiểm Định & Ý Nghĩa Nghiệp Vụ |
| :--- | :--- | :---: | :---: | :--- |
| **`repoPath`** | `string` (UTF-8) | Có | Chuỗi rỗng `""` | Đường dẫn tuyệt đối trên hệ thống tệp tới thư mục gốc của kho Git cần nạp. |
| **`branch`** | `string` (UTF-8) | Không | `None` (Toàn bộ nhánh) | Tên nhánh cần lọc (ví dụ `"main"`, `"remotes/origin/dev"`), hoặc `"*"` để xem toàn bộ nhánh. |
| **`commitOrdering`** | `string` (UTF-8) | Không | `"topological"` | Chiến lược sắp xếp dòng hiển thị: `"topological"` hoặc `"date"`. |
| **`gitPath`** | `string` (UTF-8) | Không | `"git"` | Đường dẫn tới tệp thực thi Git CLI từ cấu hình VS Code (`config.gitPath()`). Nếu khóa không xuất hiện trong payload hoặc có giá trị rỗng/chỉ chứa khoảng trắng, nhân F# tự động dùng `"git"`. |

**Quy tắc bảo toàn tương thích ngược trong nhân F# (`Transport.fs`)**:
- Bổ sung kiểu bản ghi `InitRequest` chứa đầy đủ 4 trường (`RepoPath`, `Branch`, `Ordering`, `GitPath`) cùng hàm giải mã `Protocol.decodeInitRequestFull`.
- Giữ nguyên hàm `Protocol.decodeInitRequest` trả về bộ 3 giá trị `(repoPath, branch, ordering)` và hàm `Daemon.runWith` theo chữ ký cũ làm lớp vỏ tương thích để không phá vỡ bất kỳ bài kiểm thử hiện hữu nào trong `TransportTests.fs` và `Benchmark.fs`.
- Lưu `GitPath` vào trạng thái phiên của `Daemon.State` để khi nhận lệnh `InvalidateCache` (Opcode `0x05`, payload rỗng), nhân F# tiếp tục dùng lại đúng `GitPath` đã khởi tạo.

### 3.2. Hợp Đồng RPC Giữa Webview Và Extension Host (`src/types/rpc.types.ts`)

Các phương thức RPC JSON qua `postMessage` giữa Webview và Extension Host giữ nguyên chữ ký công khai để không gây xáo trộn tầng giao diện, nhưng được siết chặt ngữ nghĩa đối với mã băm đa độ dài và phản hồi lỗi:

| Định Danh RPC Method | Cấu Trúc Tham Số (`params`) | Cấu Trúc Kết Quả (`result`) | Ràng Buộc Hỗ Trợ SHA-1 & SHA-256 |
| :--- | :--- | :--- | :--- |
| **`graph.load`** | - `repoPath`: `string` (bắt buộc)<br>- `branch`?: `string \| null`<br>- `commitOrdering`?: `"topological" \| "date" \| null` | `GraphLoadResult`:<br>- `commitCount`: `number` ($\ge 0$)<br>- `maxLane`: `number` ($\ge 0$)<br>- `commits`: `string[]` | Mảng `commits` chứa mã định danh `"*"` ở phần tử 0 (nếu working tree bẩn và bật `showUncommittedChanges`), theo sau là danh sách mã băm đầy đủ dài **40 ký tự** (kho SHA-1) hoặc **64 ký tự** (kho SHA-256). Khi thất bại, trả về `RpcResponse` với `success: false` và chuỗi `error` tiếng Anh chuẩn hóa. |
| **`graph.window`** | - `from`: `number` ($\ge 0$)<br>- `to`: `number` ($\ge from$) | `GraphWindowResult`:<br>- `from`: `number`<br>- `rows`: `GraphRow[]`<br>- `paths`: `GraphPath[]` | Mỗi phần tử `GraphRow` mang trường `hash` nguyên bản (40 hoặc 64 ký tự, hoặc `"*"`) khớp chính xác khóa tra cứu `metadata`. |

### 3.3. Bảng Chuẩn Hóa Mã Lỗi & Thông Báo Ngoại Lệ Tiếng Anh (Error Normalization Matrix)

Toàn bộ thông báo lỗi hiển thị lên tầng giao diện Webview bắt buộc được chuẩn hóa sang tiếng Anh rõ ràng, nhất quán:

| STT | Tình Huống Sự Cố / Mẫu Nhận Diện Từ Sidecar & Git CLI | Thông Báo Tiếng Anh Chuẩn Hóa Trả Về Webview UI | Hướng Xử Lý Khuyến Nghị Cho Người Dùng |
| :-: | :--- | :--- | :--- |
| 1 | `not a git repository` hoặc thư mục không tồn tại trên đĩa | _"The selected directory is not a valid Git repository."_ | Kiểm tra lại thư mục workspace hoặc khởi tạo kho mới. |
| 2 | `unknown repository extension: objectformat` (do bản `git.exe` trên máy quá cũ `< 2.29` khi mở kho SHA-256) | _"This repository uses the SHA-256 object format, which requires Git 2.42 or newer. Please upgrade your Git installation."_ | Nâng cấp bản cài đặt Git CLI trên hệ điều hành hoặc trỏ `git.path` tới bản Git mới. |
| 3 | Không thể khởi chạy tiến trình tại `gitPath` (`ENOENT` / `Win32Exception`) | _"Unable to execute Git CLI. Please verify your 'git.path' setting in VS Code."_ | Kiểm tra cài đặt đường dẫn `git.path` trong VS Code Settings. |
| 4 | `ambiguous argument` / `unknown revision` khi lọc một nhánh vừa bị xóa ngoài luồng | _"The selected branch or reference no longer exists in this repository."_ | Nhấn nút **Retry** hoặc chuyển bộ lọc nhánh về **Show All Branches**. |
| 5 | Tiến trình Sidecar `f-gitgraph-core` chưa sẵn sàng hoặc đứt kết nối đường ống | _"Unable to load commit graph from the core engine. Please try again."_ | Nhấn nút **Retry** để kích hoạt nạp lại sau khi `SidecarManager` tự khởi động lại tiến trình. |

---

## 4. Đặc Tả Kiến Trúc Tầng Giao Diện & Quản Lý Trạng Thái

### 4.1. Cây Phân Rã Component (Component Hierarchy)

- `App.tsx`
  - `WorkspaceLayout.tsx` (Bố cục 3 phân vùng cố định)
    - `GraphView.tsx` (Bộ điều phối trạng thái hiển thị vùng đồ thị trung tâm)
      - **Trạng thái 1 — Đang nạp lần đầu**: `Loading.tsx` (khi `!isGraphInitialized.value && isGraphLoading.value && !hasGraphError.value`).
      - **Trạng thái 2 — Phát sinh lỗi nạp đồ thị**: Khung cảnh báo lỗi đồ thị bọc trong `CornerCrossFrame.tsx` (khi `hasGraphError.value === true`), hiển thị biểu tượng cảnh báo, tiêu đề `"Unable to load commit graph"`, nội dung chi tiết `graphLoadError.value` và nút hành động **Retry** (`Button.tsx`).
      - **Trạng thái 3 — Kho rỗng chưa có commit**: `NoCommitsPage.tsx` (khi `isGraphInitialized.value && totalCommits.value === 0 && commitHead.value === null`).
      - **Trạng thái 4 — Đồ thị hoạt động bình thường**: `CommitTable.tsx` (giữ nguyên 100% cấu trúc bảng ảo hóa và đồ thị SVG hiện hữu).

### 4.2. Quản Lý Trạng Thái Phản Ứng Bằng Preact Signals (`graph-window.store.ts`)

Phân định rạch ròi giữa tín hiệu gốc (`signal`), tín hiệu dẫn xuất (`computed`) và hành động điều phối (`store actions`):

1. **Tín hiệu gốc (`signal`)**:
   - Các tín hiệu hiện hữu giữ nguyên: `totalCommits`, `maxLane`, `commitHashes`, `windowFrom`, `windowRows`, `windowPaths`, `isGraphLoading`, `isGraphInitialized`.
   - `graphLoadError`: Kiểu `Signal<string | null>`, khởi tạo `null`. Lưu trữ thông điệp lỗi tiếng Anh khi `graph.load` hoặc `graph.window` lần đầu thất bại.
   - `lastLoadParams`: Kiểu `Signal<{ repoPath: string; branch?: string; commitOrdering?: CommitOrdering } | null>`, khởi tạo `null`. Ghi nhớ bộ tham số nạp gần nhất để phục vụ thao tác **Retry** một chạm mà không phụ thuộc trạng thái bên ngoài.
2. **Tín hiệu dẫn xuất (`computed`)**:
   - `hasGraphError`: Kiểu `ReadonlySignal<boolean>`, tính toán trực tiếp từ biểu thức `graphLoadError.value !== null`.
3. **Hành động của Store (`store actions`)**:
   - `loadGraph(repoPath, branch?, commitOrdering?)`:
     - Ghi nhận bộ tham số vào `lastLoadParams`, đặt `isGraphLoading.value = true` và xóa `graphLoadError.value = null`.
     - Trong khối `try`: Gọi `rpcClient.request("graph.load", params)`, cập nhật nguyên tử (`batch`) các tín hiệu dữ liệu đồ thị, đặt `isGraphInitialized.value = true` và nạp cửa sổ dòng đầu tiên.
     - Trong khối `catch`: Bắt mọi ngoại lệ bị reject, trích xuất chuỗi thông điệp lỗi chuẩn hóa, cập nhật nguyên tử (`batch`) `graphLoadError.value = message`, làm sạch `windowRows`/`windowPaths`/`totalCommits` để tránh hiển thị dữ liệu cũ lệch kho, và **không ném tiếp ngoại lệ ra ngoài** để các điểm gọi `void graphWindowStore.loadGraph(...)` trong `actions.ts` luôn an toàn tuyệt đối.
     - Trong khối `finally`: Hạ cờ `isGraphLoading.value = false`.
   - `retryLoadGraph()`: Đọc `lastLoadParams.value`; nếu khác `null` và không đang tải (`!isGraphLoading.value`), gọi lại `loadGraph` với đúng bộ tham số đó.
   - `clear()`: Đặt lại toàn bộ tín hiệu về trạng thái ban đầu trong một khối `batch`, bao gồm `graphLoadError.value = null` và `lastLoadParams.value = null`.

### 4.3. Bắt Sự Kiện & Phím Tắt Bàn Phím (Keyboard Shortcuts)

- Khi khung báo lỗi đồ thị đang hiển thị và nút **Retry** đang nhận tiêu điểm (focus):
  - Phím **`Enter`** hoặc **`Space`**: Kích hoạt ngay hành động `retryLoadGraph()` (chuẩn hỗ trợ tiếp cận bàn phím trên cả Windows, Linux và macOS).
- Toàn bộ phím tắt toàn cục hiện có như **`Ctrl + F`** (Windows/Linux) / **`Cmd + F`** (macOS) của `SearchFilterBar.tsx` giữ nguyên hoạt động, không xung đột.

---

## 5. Quy Chuẩn Thẩm Mỹ Cyber-Lab & Tương Tác Vi Mô

### 5.1. Khung Đinh Tán Chữ Thập Góc (`+`) Cho Bảng Báo Lỗi Đồ Thị

Khung báo lỗi trong `GraphView.tsx` bắt buộc đặt căn giữa vùng hiển thị đồ thị (`max-w-md`), bọc bên trong thành phần chuẩn `CornerCrossFrame.tsx`:

- **4 đinh tán góc chữ thập (`+`)**: Định vị tuyệt đối tại 4 góc vuông với độ lệch âm `-6px`, sử dụng phông chữ đơn cách (`font-mono`), tuân thủ 3 trạng thái phát quang Cyber-Lab:
  - _Trạng thái nghỉ (Idle)_: Độ mờ `0.5`.
  - _Trạng thái di chuột (Hover)_: Độ mờ `0.8`.
  - _Trạng thái tiêu điểm (Active / Focus-within)_: Độ mờ `1.0`, bừng sáng tím Neon `#a855f7` kèm hiệu ứng đổ bóng `drop-shadow(0 0 6px rgba(168, 85, 247, 0.6))`.

### 5.2. Nguyên Tắc Chống Ô Nhiễm Thị Giác & Tương Tác Vi Mô

- Bản thiết kế này không bổ sung bất kỳ nút tác vụ phụ nào lên từng dòng commit hay dòng tệp tin, do đó giữ nguyên 100% quy tắc **Hover-to-Reveal** (`opacity: 0`, `pointer-events: none` khi tĩnh; chuyển mượt `150ms cubic-bezier(0.4, 0, 0.2, 1)` khi rê chuột) trên các thành phần hiện có.
- Khung báo lỗi chỉ xuất hiện duy nhất khi `hasGraphError.value === true`, trình bày tối giản gồm: biểu tượng cảnh báo nét mảnh $24\text{px} \times 24\text{px}$, một dòng tiêu đề đậm, một đoạn mô tả nguyên nhân dùng phông chữ dễ đọc và một nút **Retry** duy nhất (vô hiệu hóa tạm thời khi `isGraphLoading.value === true` để chống nhấp đúp liên hoàn).

### 5.3. Bảng Token Màu Sắc Cyber-Lab (Dark Mode & Light Mode)

| Thành Phần Giao Diện | Token Dark Mode | Token Light Mode | Mục Đích Sử Dụng |
| :--- | :--- | :--- | :--- |
| **Nền khung thông báo lỗi** | `#0f172a` (`bg-editor` / `bg-menu`) | `#f8fafc` | Nền chính của hộp thông báo lỗi bên trong `CornerCrossFrame`. |
| **Viền khung kỹ thuật** | `#334155` (`border-line`) | `#cbd5e1` | Đường viền mảnh $1\text{px}$ bao quanh khung cảnh báo. |
| **Chữ tiêu đề chính** | `#f8fafc` (`text-fg`) | `#0f172a` | Tiêu đề `"Unable to load commit graph"`. |
| **Chữ mô tả chi tiết lỗi** | `#94a3b8` (`text-muted`) | `#64748b` | Nội dung thông điệp lỗi chi tiết từ `graphLoadError`. |
| **Điểm nhấn cảnh báo lỗi** | `#ef4444` (Neon Red) | `#ef4444` (Neon Red) | Màu biểu tượng cảnh báo lỗi kỹ thuật. |
| **Đinh tán góc kích hoạt** | `#a855f7` (Neon Purple) | `#a855f7` (Neon Purple) | Hiệu ứng phát quang 4 góc `+` khi người dùng di chuột hoặc focus vào nút **Retry**. |

---

## 6. Phân Rã Công Việc Theo Hợp Đồng Hộp Đen I/O & Trạm Thẩm Định Thiết Kế

### 6.1. Danh Mục Task Hộp Đen (Contract-First Black-Box Tasks)

#### Task 11.1: Tách Hàm Tính Thế Hệ Topo Kahn & Gia Cố Bộ Đọc Nhị Phân `CommitGraph.fs`
- **Mục tiêu:** Tách thuật toán tính bậc thế hệ topo Kahn ra hàm thuần dùng chung trong tầng `NeoGitCore.Storage`; đồng thời bổ sung kiểm định `numBaseGraphs = 0`, kiểm định `hashVersion` (`1` hoặc `2`), và giải mã đúng 30-bit Generation + 34-bit CommitTime trong `CommitGraph.fs` cùng phân loại mã lỗi chuẩn trong `LibGit2.fs`.
- **Input:**
  - Hàm tính thế hệ topo: `parents: int[][]` (mảng danh sách chỉ số cha của $N$ commit trong kho).
  - Hàm đọc tệp nhị phân: `path: string` (đường dẫn tới `.git/objects/info/commit-graph`).
- **Output:**
  - Hàm tính thế hệ topo: `uint32[]` (mảng bậc topo dài $N$, gốc bằng `1u`, con lớn hơn mọi cha).
  - Hàm đọc tệp nhị phân: `CommitGraphData option` (`Some` cho cả SHA-1 20-byte và SHA-256 32-byte khi là tệp đơn hợp lệ; `None` khi thiếu tệp, tệp hỏng hoặc `numBaseGraphs > 0`).
- **Thiết kế tham chiếu (Design Ref):** Mục 2.3 (Phần A, B, C) trong tài liệu này.

#### Task 11.2: Xây Dựng Bộ Đọc Dự Phòng `GitCliReader.fs` & Tích Hợp Chuỗi Đọc 3 Cấp Trong `Storage.fs`
- **Mục tiêu:** Hiện thực hóa module `NeoGitCore.Storage.GitCliReader` đọc phả hệ commit qua luồng chuẩn `git rev-list --topo-order --timestamp --parents` (hỗ trợ cả SHA-1 40 ký tự và SHA-256 64 ký tự, cả chế độ toàn bộ nhánh lẫn lọc từng nhánh) và nối vào `GitReader.readGraphWith` làm cấp dự phòng tự động khi `LibGit2` thất bại.
- **Input:**
  - `gitPath`: `string` (đường dẫn thực thi Git CLI; tự động dùng `"git"` nếu chuỗi rỗng).
  - `repoPath`: `string` (đường dẫn thư mục kho Git).
  - `branch`: `string option` (`None` hoặc `Some "*"` cho toàn bộ nhánh; `Some branchName` cho một nhánh cụ thể).
- **Output:**
  - `Result<GraphSnapshot, GitError>` (`Ok` chứa mảng `Commits: GitHash[]`, `Parents: int[][]`, `Generation: uint32[]`, `CommitTime: int64[]`, kể cả mảng rỗng khi kho mới khởi tạo chưa có commit; `Error` mang `GitError.RepositoryNotFound` hoặc `GitError.NativeLibraryError` kèm mô tả tiếng Anh chuẩn hóa khi thất bại).
- **Thiết kế tham chiếu (Design Ref):** Mục 2.1, Mục 2.2 (Khoản 1, 2, 4), Mục 2.3 (Phần A) và Mục 3.3 trong tài liệu này.

#### Task 11.3: Mở Rộng Giao Thức Nhị Phân Sidecar Truyền `gitPath` Xuyên Tiến Trình (F# & TypeScript)
- **Mục tiêu:** Mở rộng gói tin MessagePack `InitializeRepo` (`0x01`) để truyền khóa tùy chọn `"gitPath"` từ `graph-bridge-service.ts` (`config.gitPath()`) qua `GraphDataBridge`, `SidecarManager`, `protocol.ts` xuống `Transport.fs` và lưu giữ trong `Daemon.State` phục vụ cả nạp mới lẫn `InvalidateCache`.
- **Input:**
  - Phía TypeScript `encodeInitRequest`: `repoPath: string`, `branch?: string`, `commitOrdering?: string`, `gitPath?: string`.
  - Phía F# `Protocol.decodeInitRequestFull`: `payload: byte[]` (mảng byte MessagePack của khung `InitializeRepo`).
- **Output:**
  - Phía TypeScript: `Uint8Array` (payload MessagePack chứa 1 đến 4 cặp khóa-giá trị).
  - Phía F#: Bản ghi `InitRequest` gồm `RepoPath: string`, `Branch: string option`, `Ordering: CommitOrdering`, `GitPath: string` (mặc định `"git"` khi khóa vắng mặt, giữ nguyên chữ ký `decodeInitRequest` cũ cho các bài test hiện hữu).
- **Thiết kế tham chiếu (Design Ref):** Mục 3.1 và Mục 3.2 trong tài liệu này.

#### Task 11.4: Chia Lô Truy Vấn `getCommitMetadata` Phòng Vệ Giới Hạn Dòng Lệnh Windows
- **Mục tiêu:** Nâng cấp `getCommitMetadata` trong `src/backend/queries/commitMetadata.ts` để lọc bỏ mã giả `"*"`, chia danh sách mã băm thành các lô tối đa 150 phần tử kèm cờ kết thúc tùy chọn `--`, và gộp kết quả với một lần đọc `getRefs` duy nhất.
- **Input:**
  - `git`: `SimpleGit` (thực thể Git đã gắn `baseDir` và `gitPath`).
  - `hashes`: `string[]` (danh sách mã băm 40 ký tự hoặc 64 ký tự trong cửa sổ hiển thị).
  - `dateType`: `DateType` (`"Author Date"` hoặc `"Commit Date"`).
  - `showRemoteBranches`: `boolean`.
- **Output:**
  - `Promise<ReadonlyMap<string, GitCommitNode>>` (bản đồ ánh xạ đầy đủ từ mã băm 40/64 ký tự sang nút siêu dữ liệu kèm danh sách `refs`).
- **Thiết kế tham chiếu (Design Ref):** Mục 2.2 (Khoản 3) và Mục 2.4 trong tài liệu này.

#### Task 11.5: Quản Lý Trạng Thái Lỗi Đồ Thị & Giao Diện Phục Hồi Cyber-Lab Trên Webview
- **Mục tiêu:** Bổ sung tín hiệu `graphLoadError`, `lastLoadParams`, `hasGraphError` và hành động `retryLoadGraph` vào `graph-window.store.ts`; cập nhật `GraphView.tsx` để kết xuất bảng báo lỗi bọc trong `CornerCrossFrame.tsx` kèm nút **Retry** khi `hasGraphError.value === true`.
- **Input:**
  - `loadGraph`: `repoPath: string`, `branch?: string`, `commitOrdering?: CommitOrdering`.
  - `retryLoadGraph`: Không nhận tham số (sử dụng `lastLoadParams.value`).
- **Output:**
  - `loadGraph` & `retryLoadGraph`: `Promise<void>` (không ném ngoại lệ ra ngoài; cập nhật nguyên tử các tín hiệu dữ liệu khi thành công hoặc gán thông điệp tiếng Anh vào `graphLoadError` khi thất bại).
  - `GraphView`: `JSX.Element` (hiển thị đúng 1 trong 4 trạng thái: Loading, Error trong `CornerCrossFrame`, `NoCommitsPage`, hoặc `CommitTable`).
- **Thiết kế tham chiếu (Design Ref):** Mục 3.3, Mục 4 và Mục 5 trong tài liệu này.

### 6.2. Trạm Thẩm Định Thiết Kế (Design Verification Gate)

1. **Đã có đủ Type (Kiểu dữ liệu) để biểu diễn Input và Output chưa?**
   - **ĐẠT**: Kiểu `GitHash` (`Sha1` / `Sha256`), `GraphSnapshot`, `GitError` trong F# và `GraphLoadResult`, `GraphWindowResult`, `GitCommitNode`, `RpcResponse` trong `src/types/` đều đã tồn tại đầy đủ và tương thích sẵn với chuỗi mã băm 64 ký tự. Bản ghi nội bộ `InitRequest` ở `Transport.fs` và tín hiệu `graphLoadError` ở `graph-window.store.ts` đã được đặc tả tường minh kiểu dữ liệu.
2. **Thiết kế đã xử lý hết các trường hợp biên (Edge Cases) chưa?**
   - **ĐẠT**: Đã bao quát toàn bộ các kịch bản biên: kho SHA-256 mới khởi tạo chưa có commit nào (0 commits / unborn `HEAD`), kho ở trạng thái Detached HEAD, kho chứa Stash (loại trừ bằng `--exclude=refs/stash`), bản sao nông (shallow clone thiếu commit cha), tệp `commit-graph` phân mảnh (`numBaseGraphs > 0`), mốc thời gian 34-bit và bậc thế hệ 30-bit trong `CDAT`, tên nhánh giả mạo bắt đầu bằng dấu `-` hoặc trùng tên tệp trên đĩa, đường dẫn `git.path` tùy chỉnh hoặc bản Git quá cũ (`< 2.29`), và cửa sổ lớn vượt hàng trăm mã băm 64 ký tự trên Windows.
3. **Thiết kế có yêu cầu gọi dữ liệu/hàm nào mà hệ thống hiện tại chưa có không?**
   - **ĐẠT**: Toàn bộ thành phần nền tảng gồm `System.Diagnostics.Process` (hỗ trợ Native AOT trong .NET 10), `GitHash.tryParse`, `MsgPack.Writer`/`Reader`, `SimpleGit.raw`, `CornerCrossFrame.tsx` và `Button.tsx` đều đã sẵn sàng trong dự án, không cần cài đặt thêm bất kỳ thư viện phụ thuộc bên ngoài nào.

---

## 7. Ma Trận Kiểm Thử Đơn Vị Song Hành (Parallel Unit Testing Matrix)

| Tệp Kiểm Thử Độc Lập | Module / Component Mục Tiêu | Kịch Bản Kiểm Thử Chi Tiết Bắt Buộc |
| :--- | :--- | :--- |
| `src/core-engine/tests/CoreEngine.Tests/CommitGraphTests.fs` | `Storage/CommitGraph.fs` | 1. **Định dạng SHA-1 (`hashVersion = 1`)**: Giữ nguyên toàn bộ bài test hiện có (root, child, merge, tệp hỏng).<br>2. **Định dạng SHA-256 (`hashVersion = 2`)**: Sinh tệp nhị phân tổng hợp với OID 32 byte (64 ký tự hex), xác nhận `CommitGraph.tryRead` giải mã chính xác mảng `GitHash.Sha256`, quan hệ cha-con, bậc `Generation` 30-bit và `CommitTime` 34-bit.<br>3. **Tệp phân mảnh (`numBaseGraphs > 0`) hoặc `hashVersion` lạ**: Xác nhận `tryRead` trả về `None` an toàn thay vì đọc sai chỉ số. |
| `src/core-engine/tests/CoreEngine.Tests/GitCliReaderTests.fs` | `Storage/GitCliReader.fs` & `Storage/Storage.fs` | 1. **Kho SHA-256 thật không có `commit-graph`**: Khởi tạo kho tạm bằng `git init --object-format=sha256` (tự động bỏ qua an toàn nếu máy chạy test dùng Git quá cũ không hỗ trợ cờ này), tạo commit gốc, nhánh phụ và merge commit $\rightarrow$ Xác nhận `GitReader.readGraphWith` tự động chuyển sang `GitCliReader`, trả về đầy đủ mã băm 64 ký tự, đúng mảng `Parents`, `CommitTime` và bậc `Generation`.<br>2. **Lọc nhánh cụ thể trên kho SHA-256**: Gọi với `Some "main"` và nhánh phụ $\rightarrow$ Chỉ trả về đúng tập commit thuộc phả hệ nhánh đó.<br>3. **Đối chiếu tương đương `CommitGraph` vs `GitCliReader` trên SHA-256**: Chạy `git commit-graph write --reachable` trên kho SHA-256 $\rightarrow$ Xác nhận kết quả đọc qua `CommitGraph` và qua `GitCliReader` trùng khớp tập mã băm và quan hệ cha-con.<br>4. **Kho SHA-256 rỗng (0 commit)**: Mới `git init --object-format=sha256` chưa tạo commit $\rightarrow$ Trả về `Ok` với mảng `Commits` rỗng.<br>5. **Chống tiêm cờ lệnh & thư mục không phải kho Git**: Truyền tên nhánh bắt đầu bằng `"-"` hoặc đường dẫn ngoài kho Git $\rightarrow$ Trả về `Error` an toàn, không crash. |
| `src/core-engine/tests/CoreEngine.Tests/TransportTests.fs` | `Transport/Transport.fs` | 1. **Tương thích ngược**: Khung `InitializeRepo` không có khóa `"gitPath"` vẫn giải mã thành công với `GitPath = "git"`, toàn bộ test cũ PASS 100%.<br>2. **Truyền `gitPath` tùy chỉnh**: Khung `InitializeRepo` có khóa `"gitPath"` giải mã đúng đường dẫn và duy trì qua lệnh `InvalidateCache`. |
| `tests/extension/sidecar/protocol.test.ts` | `src/extension/sidecar/protocol.ts` & `graph-data-bridge.ts` | 1. Mã hóa `encodeInitRequest` khi có và không có `gitPath` khớp định dạng MessagePack.<br>2. `GraphDataBridge` gộp chính xác hình học F# với danh sách mã băm SHA-256 dài 64 ký tự cùng dòng tổng hợp `"*"` ở đỉnh đồ thị. |
| `tests/backend/queries/commitMetadata.sha256.test.ts` | `src/backend/queries/commitMetadata.ts` & `commitDetails.ts` | 1. **Kho SHA-256 thực tế**: Đọc chính xác tác giả, email, thông điệp nhiều dòng, nhãn nhánh/tag (`show-ref`) và chi tiết thay đổi tệp (`diff-tree`) với mã băm 64 ký tự.<br>2. **Chia lô vượt ngưỡng 150 commit**: Truyền danh sách $> 160$ mã băm (kèm phần tử nhiễu `"*"`), xác nhận hàm chia thành nhiều lô `git log --no-walk`, lọc sạch `"*"` và gộp đủ 100% kết quả vào một `Map`. |
| `tests/webview/stores/graph-window.store.test.ts` | `src/webview/lib/stores/graph-window.store.ts` & `GraphView.tsx` | 1. **Bắt lỗi `graph.load`**: Giả lập RPC `graph.load` bị reject $\rightarrow$ `graphLoadError` lưu đúng thông điệp tiếng Anh, `hasGraphError` bằng `true`, `isGraphLoading` về `false`, không phát sinh Unhandled Promise Rejection.<br>2. **Phục hồi qua `retryLoadGraph`**: Gọi `retryLoadGraph()` khi lần gọi sau thành công $\rightarrow$ `graphLoadError` xóa về `null`, `totalCommits` và `windowRows` nạp đầy đủ.<br>3. **Hiển thị Dark/Light & Phím tắt**: `GraphView` render khung lỗi trong `CornerCrossFrame` với nút **Retry** kích hoạt được bằng chuột và bàn phím, tuân thủ token màu Cyber-Lab trên cả hai chế độ giao diện. |

---

## 8. Tiêu Chí Nghiệm Thu Kỹ Thuật & Bảng Kiểm Định Chất Lượng 12 Điểm

### 8.1. Tiêu Chí Nghiệm Thu Định Lượng (Acceptance Criteria)

- **Độ chính xác SHA-256**: Mở kho `D:\Kojin\DuongClass` (và mọi kho `extensions.objectformat = sha256`) hiển thị đầy đủ 100% lịch sử commit, lọc nhánh, tìm kiếm `hash:`, sao chép đủ 64 ký tự mã băm và mở `vscode.diff` thành công.
- **Hiệu năng không hồi quy**:
  - Trên kho SHA-1 tiêu chuẩn: Thời gian nạp đồ thị giữ nguyên 100% qua đường dẫn `CommitGraph` (~1–2ms) và `LibGit2`, không phát sinh bất kỳ tiến trình `git.exe` dư thừa nào.
  - Trên kho SHA-256 (chưa có `commit-graph`): Chỉ phát sinh **đúng 1 tiến trình `git rev-list`** khi nạp hoặc làm mới kho; độ trễ cuộn cửa sổ ảo hóa `QueryRange` tiếp tục duy trì dưới **5ms** trong RAM của nhân F#.
  - Độ trễ phản hồi giao diện Webview (bao gồm hiển thị trạng thái lỗi và nút Retry) dưới **200ms**.
- **Chất lượng kiểm thử & biên dịch**: 100% bài kiểm thử trong `dotnet test` (`CoreEngine.Tests`), `pnpm run test` (`vitest` cho `backend`, `extension`, `webview`), `pnpm run typecheck` và `pnpm run lint` đạt trạng thái PASS, không phát sinh lỗi `[DESIGN_DEFECT]` tồn đọng.

### 8.2. Bảng Kiểm Định Chất Lượng Thiết Kế 12 Tiêu Chí (12-Point Quality Gate)

| STT | Tiêu Chí Kiểm Tra (Checklist) | Yêu Cầu Đạt Chuẩn | Trạng Thái |
| :-: | :--- | :--- | :---: |
| 1 | **Không có code mẫu** | Toàn bộ tài liệu viết bằng ngôn ngữ tự nhiên, chỉ dùng biểu đồ Mermaid và bảng từ điển dữ liệu, không có bất kỳ khối code mẫu nào. | **Đạt** |
| 2 | **Ranh giới Webview sạch** | Tầng Webview hoàn toàn không chạm tới API hệ điều hành, `fs`, `child_process` hay `Buffer`. | **Đạt** |
| 3 | **Ủy thác Git CLI an toàn** | Thao tác ghi giữ nguyên trong `GitCliMutator`; mọi lệnh đọc CLI truyền qua mảng tham số tách rời, chặn tiền tố `"-"` và luôn có cờ phân tách `--`. | **Đạt** |
| 4 | **Tương thích đa phiên bản** | Sử dụng tập cờ `git rev-list` chuẩn xuyên suốt các thế hệ Git và chuẩn hóa thông báo nâng cấp rõ ràng nếu bản Git máy trạm quá cũ không hiểu SHA-256. | **Đạt** |
| 5 | **Đầy đủ hợp đồng RPC** | Đặc tả đầy đủ lược đồ MessagePack `InitializeRepo`, hợp đồng `graph.load` / `graph.window` và bảng chuẩn hóa lỗi tiếng Anh. | **Đạt** |
| 6 | **Tương thích Preact Signals** | Phân tách rõ ràng tín hiệu cơ sở (`graphLoadError`, `lastLoadParams`), tín hiệu dẫn xuất (`hasGraphError`) và các hành động cập nhật theo lô (`batch`). | **Đạt** |
| 7 | **Đồng bộ Token Cyber-Lab** | Khung thông báo lỗi sử dụng `CornerCrossFrame` với 4 đinh tán góc `+` và hệ token màu chuẩn cho cả Dark Mode lẫn Light Mode. | **Đạt** |
| 8 | **Hover-to-Reveal rõ ràng** | Không bày thêm nút thừa trên dòng dữ liệu, bảo toàn nguyên vẹn cơ chế Hover-to-Reveal 150ms trên toàn bộ danh sách hiện hữu. | **Đạt** |
| 9 | **Bảo toàn hình học SVG** | Giữ nguyên 100% `HexagonNode.tsx`, `clipPath` ảnh đại diện, phóng đại 5x, vầng sáng Neon và giải thuật tọa độ DAG trong `Graph.fs`. | **Đạt** |
| 10 | **Có ma trận Unit Test** | Ma trận kiểm thử phủ kín cả nhân F# (`xUnit`) lẫn 3 dự án TypeScript (`vitest`: `backend`, `extension`, `webview`). | **Đạt** |
| 11 | **Contract-First I/O** | 100% các Task con (11.1 đến 11.5) được định nghĩa theo chuẩn Hộp Đen với Input, Output, Error và Design Ref tường minh. | **Đạt** |
| 12 | **Đạt trạm thẩm định (Gate)** | Đã vượt qua toàn bộ 3 câu hỏi kiểm định về tính sẵn sàng của Types, độ phủ Edge Cases và sự hiện diện của Dependencies. | **Đạt** |

---

## 9. Lịch Sử Sửa Đổi Thiết Kế (Revision History)

| Phiên Bản | Ngày | Phân Loại | Người Sửa | Nội Dung Thay Đổi & Căn Nguyên Kỹ Thuật |
| :---: | :---: | :---: | :---: | :--- |
| **v1.0.0** | 2026-12-17 | Tạo mới | AI Architect | Khởi tạo bản đặc tả kỹ thuật hỗ trợ kho Git SHA-256 và kiến trúc tầng đọc đồ thị 3 cấp tự phục hồi dựa trên kết quả điều tra sự cố `002_SHA_256.md`. |
