namespace NeoGitCore.Storage

open System
open System.Collections.Generic
open System.ComponentModel
open System.Diagnostics
open System.IO
open System.Text
open NeoGitCore.Domain

// Bộ đọc đồ thị dự phòng qua Git CLI (Cấp 3 trong chuỗi đọc 3 cấp của Storage.fs):
// gọi một tiến trình `git rev-list --topo-order --timestamp --parents` chỉ đọc và bóc tách
// luồng stdout theo từng dòng. Hoạt động với mọi định dạng kho mà LibGit2 từ chối mở
// (SHA-256 `extensions.objectformat = sha256`, `reftable`, ...).
// Tham khảo thiết kế:
// docs/02_design/phase3/11_SHA256_Repository_And_Resilient_Storage_Design.md (Mục 2.2, 2.3 A, 3.3).

[<RequireQualifiedAccess>]
module GitCliReader =

    // --- Thông báo lỗi tiếng Anh chuẩn hóa (Error Normalization Matrix, Mục 3.3) ---

    /// Kho dùng định dạng SHA-256 nhưng bản Git CLI quá cũ không nhận diện được.
    [<Literal>]
    let Sha256RequiresNewerGitMessage =
        "This repository uses the SHA-256 object format, which requires Git 2.42 or newer. Please upgrade your Git installation."

    /// Không khởi chạy được tiến trình Git tại `gitPath`.
    [<Literal>]
    let GitNotExecutableMessage =
        "Unable to execute Git CLI. Please verify your 'git.path' setting in VS Code."

    /// Nhánh/tham chiếu đang lọc không còn tồn tại.
    [<Literal>]
    let ReferenceMissingMessage =
        "The selected branch or reference no longer exists in this repository."

    /// Tên nhánh yêu cầu không hợp lệ (rỗng, chứa NUL hoặc bắt đầu bằng '-').
    [<Literal>]
    let InvalidBranchNameMessage =
        "The selected branch name is invalid."

    /// Mã lỗi gắn cho `GitError.NativeLibraryError` phát sinh từ tầng Git CLI.
    [<Literal>]
    let CliErrorCode = -1

    /// Đường dẫn thực thi Git: dùng `"git"` khi cấu hình rỗng hoặc chỉ chứa khoảng trắng.
    let resolveGitPath (gitPath: string) : string =
        if String.IsNullOrWhiteSpace gitPath then "git" else gitPath.Trim()

    /// Chế độ xem toàn bộ nhánh (`None` hoặc `Some "*"`).
    let isAllBranches (branch: string option) : bool =
        match branch with
        | None -> true
        | Some name -> name = "*"

    /// Kiểm định tên nhánh trước khi gọi tiến trình: chống tiêm cờ lệnh (tiền tố `-`),
    /// ký tự NUL và chuỗi rỗng.
    let validateBranchName (name: string) : Result<string, GitError> =
        let trimmed = name.Trim()
        if trimmed.Length = 0 || trimmed.Contains('\000') || trimmed.StartsWith("-", StringComparison.Ordinal) then
            Error(GitError.NativeLibraryError(CliErrorCode, InvalidBranchNameMessage))
        else
            Ok trimmed

    /// Dựng mảng tham số tiến trình (không ghép chuỗi qua shell).
    let buildArguments (branchName: string option) : string list =
        let common = [ "-c"; "core.quotepath=false"; "rev-list"; "--topo-order"; "--timestamp"; "--parents" ]
        match branchName with
        | None -> common @ [ "--exclude=refs/stash"; "--all" ]
        | Some name -> common @ [ name; "--" ]

    /// Chuẩn hóa lỗi từ stderr của Git sang `GitError` mang thông điệp tiếng Anh.
    let classifyFailure (repoPath: string) (exitCode: int) (stderr: string) : GitError =
        let lower = stderr.ToLowerInvariant()
        if lower.Contains("unknown repository extension")
           || lower.Contains("objectformat")
           || lower.Contains("unknown hash algorithm") then
            GitError.NativeLibraryError(CliErrorCode, Sha256RequiresNewerGitMessage)
        elif lower.Contains("not a git repository") then
            GitError.RepositoryNotFound repoPath
        elif lower.Contains("ambiguous argument")
             || lower.Contains("unknown revision")
             || lower.Contains("bad revision") then
            GitError.NativeLibraryError(CliErrorCode, ReferenceMissingMessage)
        else
            let firstLine =
                lower.Split([| '\n'; '\r' |], StringSplitOptions.RemoveEmptyEntries)
                |> Array.tryHead
                |> Option.defaultValue ""
            let detail = if firstLine.Length = 0 then "" else ": " + firstLine.Trim()
            GitError.NativeLibraryError(exitCode, "git rev-list failed" + detail)

    /// Một bản ghi phả hệ đã bóc tách từ một dòng `rev-list`.
    type private RawCommit = {
        Time: int64
        Hash: GitHash
        ParentHashes: GitHash[]
    }

    /// Bóc tách một dòng `<timestamp> <hash> [<parent>...]`. Trả về `None` khi dòng rỗng
    /// hoặc hỏng (bỏ qua an toàn).
    let private parseLine (line: string) : RawCommit option =
        if String.IsNullOrWhiteSpace line then
            None
        else
            let fields = line.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries)
            if fields.Length < 2 then
                None
            else
                match GitHash.tryParse fields[1] with
                | None -> None
                | Some hash ->
                    let time =
                        match Int64.TryParse fields[0] with
                        | true, t -> t
                        | false, _ -> 0L
                    let parents = fields |> Array.skip 2 |> Array.choose GitHash.tryParse
                    Some { Time = time; Hash = hash; ParentHashes = parents }

    /// Dựng ảnh chụp đồ thị từ các dòng `rev-list` (đã theo thứ tự topo, con trước cha).
    /// Cha nằm ngoài tập commit (biên giới shallow clone) bị lược bỏ giống nhánh LibGit2.
    let parseRevList (lines: seq<string>) : GraphSnapshot =
        let raws = ResizeArray<RawCommit>()
        let indexMap = Dictionary<GitHash, int>()
        for line in lines do
            match parseLine line with
            | Some raw when not (indexMap.ContainsKey raw.Hash) ->
                indexMap[raw.Hash] <- raws.Count
                raws.Add raw
            | _ -> ()

        let n = raws.Count
        let commits = Array.zeroCreate<GitHash> n
        let parents = Array.zeroCreate<int[]> n
        let commitTime = Array.zeroCreate<int64> n
        for i in 0 .. n - 1 do
            let raw = raws[i]
            commits[i] <- raw.Hash
            commitTime[i] <- raw.Time
            parents[i] <-
                raw.ParentHashes
                |> Array.choose (fun p ->
                    match indexMap.TryGetValue p with
                    | true, j -> Some j
                    | false, _ -> None)

        { Commits = commits
          Parents = parents
          Generation = Topology.computeGeneration parents
          CommitTime = commitTime }

    /// Chạy `git rev-list` chỉ đọc và trả về các dòng stdout, hoặc lỗi đã chuẩn hóa.
    let private runRevList (gitPath: string) (repoPath: string) (args: string list) : Result<ResizeArray<string>, GitError> =
        let utf8 = UTF8Encoding(false)
        let psi = ProcessStartInfo(resolveGitPath gitPath)
        for a in args do
            psi.ArgumentList.Add a
        psi.WorkingDirectory <- repoPath
        psi.UseShellExecute <- false
        psi.CreateNoWindow <- true
        psi.RedirectStandardInput <- false
        psi.RedirectStandardOutput <- true
        psi.RedirectStandardError <- true
        psi.StandardOutputEncoding <- utf8
        psi.StandardErrorEncoding <- utf8
        // Cố định ngôn ngữ thông điệp lỗi của Git để phân loại stderr ổn định trên mọi locale,
        // và chặn mọi lời nhắc tương tác.
        psi.Environment["LC_ALL"] <- "C"
        psi.Environment["LANGUAGE"] <- "C"
        psi.Environment["GIT_TERMINAL_PROMPT"] <- "0"

        let started =
            try
                match Process.Start psi with
                | null -> Error(GitError.NativeLibraryError(CliErrorCode, GitNotExecutableMessage))
                | p -> Ok p
            with
            | :? Win32Exception
            | :? FileNotFoundException
            | :? InvalidOperationException ->
                Error(GitError.NativeLibraryError(CliErrorCode, GitNotExecutableMessage))

        match started with
        | Error e -> Error e
        | Ok proc ->
            use proc = proc
            // Thu stderr bất đồng bộ song song với stdout để tránh khóa chết bộ đệm ống dẫn.
            let stderrTask = proc.StandardError.ReadToEndAsync()
            let lines = ResizeArray<string>()
            let mutable reading = true
            while reading do
                match proc.StandardOutput.ReadLine() with
                | null -> reading <- false
                | line -> lines.Add line
            proc.WaitForExit()
            let stderr = stderrTask.Result
            if proc.ExitCode = 0 then
                Ok lines
            else
                Error(classifyFailure repoPath proc.ExitCode stderr)

    /// Đọc đồ thị commit qua Git CLI.
    /// `branch = None` hoặc `Some "*"`: toàn bộ nhánh (loại trừ refs/stash);
    /// `branch = Some tênNhánh`: chỉ phả hệ của nhánh đó.
    let readGraph (gitPath: string) (repoPath: string) (branch: string option) : Result<GraphSnapshot, GitError> =
        if String.IsNullOrWhiteSpace repoPath || not (Directory.Exists repoPath) then
            Error(GitError.RepositoryNotFound repoPath)
        else
            let argsResult =
                if isAllBranches branch then
                    Ok(buildArguments None)
                else
                    match validateBranchName branch.Value with
                    | Error e -> Error e
                    | Ok name -> Ok(buildArguments (Some name))

            match argsResult with
            | Error e -> Error e
            | Ok args ->
                match runRevList gitPath repoPath args with
                | Error e -> Error e
                | Ok lines -> Ok(parseRevList lines)
