namespace NeoGitCore.Storage

open System
open System.IO
open System.Collections.Generic
open NeoGitCore.Domain

// Điều phối tầng đọc dữ liệu Git theo chuỗi 3 cấp tự phục hồi:
//   Cấp 1 — CommitGraph (Memory-Mapped, SHA-1 & SHA-256) khi xem toàn bộ nhánh;
//   Cấp 2 — LibGit2 (in-process C) khi lọc nhánh hoặc thiếu commit-graph;
//   Cấp 3 — GitCliReader (git rev-list chỉ đọc) khi LibGit2 thất bại (SHA-256, reftable...).
// Tham khảo thiết kế:
// docs/02_design/phase3/11_SHA256_Repository_And_Resilient_Storage_Design.md (Mục 2.1).

[<RequireQualifiedAccess>]
module GitReader =

    let private commitGraphRelativePath =
        Path.Combine(".git", "objects", "info", "commit-graph")

    /// Dựng ảnh chụp đồ thị từ danh sách mã băm đã duyệt (revwalk LibGit2).
    let private buildFromHashes (repo: GitRepository) (hashes: GitHash list) : GraphSnapshot =
        let indexMap = Dictionary<GitHash, int>()
        hashes |> List.iteri (fun i h -> indexMap[h] <- i)

        let commits = List.toArray hashes
        let parents = Array.zeroCreate<int[]> commits.Length
        let commitTime = Array.zeroCreate<int64> commits.Length
        for i in 0 .. commits.Length - 1 do
            match repo.ReadCommit commits[i] with
            | Ok node ->
                // Dùng committer time (commit date) — khớp thứ tự mặc định của
                // `git log`/Git History. Author time chỉ dùng cho `--author-date-order`.
                commitTime[i] <- node.Committer.Timestamp
                // Bỏ qua commit cha không nằm trong phạm vi duyệt (biên giới bản sao nông).
                parents[i] <-
                    node.Parents
                    |> List.choose (fun p ->
                        match indexMap.TryGetValue p with
                        | true, j -> Some j
                        | false, _ -> None)
                    |> List.toArray
            | Error _ ->
                parents[i] <- [||]

        // Đường dẫn LibGit2 phải tự tính thế hệ topo để phân biệt sắp xếp Topological
        // và Date (nếu để toàn 0, cả hai đều suy biến về thứ tự theo thời gian).
        { Commits = commits
          Parents = parents
          Generation = Topology.computeGeneration parents
          CommitTime = commitTime }

    /// Cấp 2: đọc qua LibGit2. Mọi thất bại (kể cả ngoại lệ nạp thư viện C) trả `Error`
    /// để chuỗi đọc chuyển xuống cấp 3.
    let private readWithLibGit2 (repoPath: string) (branch: string option) : Result<GraphSnapshot, GitError> =
        try
            match LibGit2.openRepository repoPath with
            | Error e -> Error e
            | Ok repo ->
                use _repo = repo
                match repo.Walk branch with
                | Error e -> Error e
                | Ok hashes -> Ok(buildFromHashes repo hashes)
        with ex ->
            Error(GitError.NativeLibraryError(-1, "libgit2: " + ex.Message))

    /// Cấp 2 rồi cấp 3: LibGit2, tự động chuyển sang GitCliReader khi thất bại.
    let private readWithFallback (gitPath: string) (repoPath: string) (branch: string option) =
        match readWithLibGit2 repoPath branch with
        | Ok snap -> Ok snap
        | Error _ -> GitCliReader.readGraph gitPath repoPath branch

    /// Đọc đồ thị commit của kho mã nguồn với đường dẫn Git CLI tùy chỉnh (cho cấp 3).
    /// `branch = None` (hoặc `Some "*"`) hiển thị toàn bộ nhánh;
    /// `branch = Some tênNhánh` chỉ hiển thị lịch sử nhánh đó.
    let readGraphWith (gitPath: string) (repoPath: string) (branch: string option) : Result<GraphSnapshot, GitError> =
        if GitCliReader.isAllBranches branch then
            // Toàn bộ nhánh: ưu tiên commit-graph (Memory-Mapped, ~1-2ms).
            let commitGraphPath = Path.Combine(repoPath, commitGraphRelativePath)
            match CommitGraph.tryRead commitGraphPath with
            | Some data ->
                Ok
                    { Commits = data.Commits
                      Parents = data.Parents
                      Generation = data.Generation
                      CommitTime = data.CommitTime }
            | None -> readWithFallback gitPath repoPath branch
        else
            // Nhánh cụ thể: commit-graph là toàn cục (mọi commit), không lọc theo nhánh
            // được, nên bỏ qua cấp 1.
            readWithFallback gitPath repoPath branch

    /// Đọc đồ thị commit với Git CLI mặc định (`"git"` trong PATH).
    let readGraph (repoPath: string) (branch: string option) : Result<GraphSnapshot, GitError> =
        readGraphWith "git" repoPath branch
