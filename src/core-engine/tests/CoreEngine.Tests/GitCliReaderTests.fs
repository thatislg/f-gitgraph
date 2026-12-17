module CoreEngine.Tests.GitCliReaderTests

open System
open System.Diagnostics
open System.IO
open Xunit
open NeoGitCore.Domain
open NeoGitCore.Storage

// Kiểm thử bộ đọc dự phòng GitCliReader và chuỗi đọc 3 cấp trên kho SHA-256 thật.
// Các bài test phụ thuộc Git CLI tự bỏ qua an toàn (pass sớm) nếu máy chạy test dùng
// bản Git quá cũ không hỗ trợ `git init --object-format=sha256`.

/// Chạy git đồng bộ, trả về (exitCode, stdout).
let private runGit (cwd: string) (args: string list) : int * string =
    let psi = ProcessStartInfo("git")
    for a in [ "-c"; "user.name=T"; "-c"; "user.email=t@t.com"; "-c"; "commit.gpgsign=false" ] @ args do
        psi.ArgumentList.Add a
    psi.WorkingDirectory <- cwd
    psi.UseShellExecute <- false
    psi.RedirectStandardOutput <- true
    psi.RedirectStandardError <- true
    psi.CreateNoWindow <- true
    use p = Process.Start psi
    let errTask = p.StandardError.ReadToEndAsync()
    let out = p.StandardOutput.ReadToEnd()
    p.WaitForExit()
    errTask.Result |> ignore
    p.ExitCode, out.Trim()

let private gitOk (cwd: string) (args: string list) : string =
    let code, out = runGit cwd args
    if code <> 0 then failwithf "git %A thất bại (%d)" args code
    out

let private tempDir () =
    let dir = Path.Combine(Path.GetTempPath(), "ngg-cli-" + Guid.NewGuid().ToString("N"))
    Directory.CreateDirectory dir |> ignore
    dir

let private cleanup (dir: string) =
    try
        for f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories) do
            File.SetAttributes(f, FileAttributes.Normal)
        Directory.Delete(dir, true)
    with _ -> ()

/// Khởi tạo kho SHA-256 rỗng; `None` nếu bản Git không hỗ trợ.
let private initSha256 () : string option =
    let dir = tempDir ()
    let code, _ = runGit dir [ "init"; "-q"; "--object-format=sha256" ]
    if code <> 0 then
        cleanup dir
        None
    else
        gitOk dir [ "symbolic-ref"; "HEAD"; "refs/heads/main" ] |> ignore
        Some dir

/// Kho SHA-256: root <- a (main) ; root <- f (feature) ; merge(a, f) trên main.
let private withSha256History (test: string -> unit) =
    match initSha256 () with
    | None -> () // Git quá cũ: bỏ qua an toàn.
    | Some dir ->
        try
            gitOk dir [ "commit"; "-q"; "--allow-empty"; "-m"; "root" ] |> ignore
            gitOk dir [ "branch"; "feature" ] |> ignore
            gitOk dir [ "commit"; "-q"; "--allow-empty"; "-m"; "a" ] |> ignore
            gitOk dir [ "checkout"; "-q"; "feature" ] |> ignore
            gitOk dir [ "commit"; "-q"; "--allow-empty"; "-m"; "f" ] |> ignore
            gitOk dir [ "checkout"; "-q"; "main" ] |> ignore
            gitOk dir [ "merge"; "-q"; "--no-ff"; "--no-edit"; "feature" ] |> ignore
            test dir
        finally
            cleanup dir

let private assertTopoValid (snap: GraphSnapshot) =
    for i in 0 .. snap.Commits.Length - 1 do
        for p in snap.Parents[i] do
            Assert.True(snap.Generation[i] > snap.Generation[p])

// --- Bóc tách thuần (không cần Git CLI) ---

let private h64 (c: char) = String(c, 64)

[<Fact>]
let ``parseRevList maps parents and drops shallow boundary`` () =
    let lines =
        [ "300 " + h64 'c' + " " + h64 'a' + " " + h64 'b'
          ""
          "200 " + h64 'b' + " " + h64 'a'
          "100 " + h64 'a' + " " + h64 'f' // cha 'f' nằm ngoài biên giới shallow
          "garbage line" ]
    let snap = GitCliReader.parseRevList lines
    Assert.Equal(3, snap.Commits.Length)
    Assert.Equal(h64 'c', GitHash.toString snap.Commits[0])
    Assert.Equal<int>([| 2; 1 |], snap.Parents[0])
    Assert.Equal<int>([| 2 |], snap.Parents[1])
    Assert.Empty(snap.Parents[2])
    Assert.Equal<int64>([| 300L; 200L; 100L |], snap.CommitTime)
    Assert.Equal<uint32>([| 3u; 2u; 1u |], snap.Generation)

[<Fact>]
let ``computeGeneration gives roots level 1`` () =
    let gen = Topology.computeGeneration [| [||]; [| 0 |]; [| 0 |]; [| 1; 2 |] |]
    Assert.Equal<uint32>([| 1u; 2u; 2u; 3u |], gen)

[<Fact>]
let ``rejects flag-like and empty branch names`` () =
    Assert.True(Result.isError (GitCliReader.validateBranchName "--all"))
    Assert.True(Result.isError (GitCliReader.validateBranchName "  "))
    Assert.True(Result.isError (GitCliReader.validateBranchName "a\000b"))
    Assert.True((GitCliReader.validateBranchName " main ") = Ok "main")

[<Fact>]
let ``builds safe argument lists`` () =
    Assert.Equal<string list>(
        [ "-c"; "core.quotepath=false"; "rev-list"; "--topo-order"; "--timestamp"; "--parents"; "--exclude=refs/stash"; "--all" ],
        GitCliReader.buildArguments None)
    Assert.Equal<string list>(
        [ "-c"; "core.quotepath=false"; "rev-list"; "--topo-order"; "--timestamp"; "--parents"; "main"; "--" ],
        GitCliReader.buildArguments (Some "main"))

[<Fact>]
let ``classifies git stderr into normalized English errors`` () =
    let msgOf e =
        match e with
        | GitError.NativeLibraryError(_, d) -> d
        | GitError.RepositoryNotFound _ -> "not-found"
        | _ -> "other"
    Assert.Equal(
        GitCliReader.Sha256RequiresNewerGitMessage,
        msgOf (GitCliReader.classifyFailure "r" 128 "fatal: unknown repository extensions found:\n\tobjectformat"))
    Assert.Equal("not-found", msgOf (GitCliReader.classifyFailure "r" 128 "fatal: not a git repository"))
    Assert.Equal(
        GitCliReader.ReferenceMissingMessage,
        msgOf (GitCliReader.classifyFailure "r" 128 "fatal: bad revision 'gone'"))

// --- Kho SHA-256 thật ---

[<Fact>]
let ``reads full SHA-256 history via cascade`` () =
    withSha256History (fun dir ->
        match GitReader.readGraphWith "git" dir None with
        | Error e -> failwith (GitError.describe e)
        | Ok snap ->
            Assert.Equal(4, snap.Commits.Length)
            for h in snap.Commits do
                match h with
                | GitHash.Sha256 s -> Assert.Equal(64, s.Length)
                | GitHash.Sha1 _ -> failwith "phải là SHA-256"
            Assert.Equal(1, snap.Parents |> Array.filter (fun ps -> ps.Length = 2) |> Array.length)
            Assert.Equal(1, snap.Parents |> Array.filter (fun ps -> ps.Length = 0) |> Array.length)
            Assert.True(snap.CommitTime |> Array.forall (fun t -> t > 0L))
            assertTopoValid snap)

[<Fact>]
let ``filters SHA-256 history by branch`` () =
    withSha256History (fun dir ->
        let read branch =
            match GitReader.readGraphWith "git" dir (Some branch) with
            | Error e -> failwith (GitError.describe e)
            | Ok snap -> snap
        let feature = read "feature"
        Assert.Equal(2, feature.Commits.Length)
        assertTopoValid feature
        Assert.Equal(4, (read "main").Commits.Length))

[<Fact>]
let ``commit-graph and GitCliReader agree on SHA-256`` () =
    withSha256History (fun dir ->
        gitOk dir [ "commit-graph"; "write"; "--reachable" ] |> ignore
        let cgPath = Path.Combine(dir, ".git", "objects", "info", "commit-graph")
        match CommitGraph.tryRead cgPath, GitCliReader.readGraph "git" dir None with
        | Some cg, Ok cli ->
            let edges (commits: GitHash[]) (parents: int[][]) =
                set
                    [ for i in 0 .. commits.Length - 1 do
                          for p in parents[i] -> (GitHash.toString commits[i], GitHash.toString commits[p]) ]
            Assert.Equal<Set<string>>(
                set (cg.Commits |> Array.map GitHash.toString),
                set (cli.Commits |> Array.map GitHash.toString))
            Assert.Equal<Set<string * string>>(edges cg.Commits cg.Parents, edges cli.Commits cli.Parents)
        | None, _ -> () // Git không ghi commit-graph đơn (ví dụ chế độ split): bỏ qua.
        | _, Error e -> failwith (GitError.describe e))

[<Fact>]
let ``empty SHA-256 repository yields empty snapshot`` () =
    match initSha256 () with
    | None -> ()
    | Some dir ->
        try
            match GitReader.readGraphWith "git" dir None with
            | Ok snap -> Assert.Empty(snap.Commits)
            | Error e -> failwith (GitError.describe e)
        finally
            cleanup dir

[<Fact>]
let ``rejects injected branch and non-repository directory`` () =
    withSha256History (fun dir ->
        Assert.True(Result.isError (GitCliReader.readGraph "git" dir (Some "--all")))
        Assert.True(Result.isError (GitCliReader.readGraph "git" dir (Some "no-such-branch"))))
    let notRepo = tempDir ()
    try
        Assert.True(Result.isError (GitCliReader.readGraph "git" notRepo None))
        Assert.True(Result.isError (GitCliReader.readGraph "git" (Path.Combine(notRepo, "missing")) None))
    finally
        cleanup notRepo

[<Fact>]
let ``reports normalized error when git executable is missing`` () =
    let dir = tempDir ()
    try
        match GitCliReader.readGraph (Path.Combine(dir, "no-git-here")) dir None with
        | Error(GitError.NativeLibraryError(_, msg)) -> Assert.Equal(GitCliReader.GitNotExecutableMessage, msg)
        | other -> failwithf "kết quả không mong đợi: %A" other
    finally
        cleanup dir
