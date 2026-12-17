namespace NeoGitCore.Storage

open System.Collections.Generic
open NeoGitCore.Domain

// Kiểu dữ liệu ảnh chụp đồ thị dùng chung cho mọi bộ đọc (CommitGraph, LibGit2,
// GitCliReader) và thuật toán tính thế hệ topo Kahn dùng chung.
// Tham khảo thiết kế:
// docs/02_design/phase3/11_SHA256_Repository_And_Resilient_Storage_Design.md (Mục 2.3 A).

/// Ảnh chụp đồ thị commit (topo): danh sách commit + quan hệ cha theo vị trí.
type GraphSnapshot = {
    /// Mã băm các commit (SHA-1 40 ký tự hoặc SHA-256 64 ký tự).
    Commits: GitHash[]
    /// Với mỗi commit, vị trí (index trong Commits) của các commit cha.
    Parents: int[][]
    /// Thế hệ topo của từng commit (gốc = 1, con = 1 + max(thế hệ cha)).
    Generation: uint32[]
    /// Thời gian tạo commit (giây kể từ epoch), dùng làm khóa sắp xếp phụ.
    CommitTime: int64[]
}

[<RequireQualifiedAccess>]
module Topology =

    /// Tính thế hệ topo (topological level) bằng hàng đợi Kahn: commit gốc mang bậc `1u`,
    /// commit con mang bậc `1 + max(bậc các cha)`. Dùng chung cho nhánh LibGit2 và
    /// GitCliReader để kết quả sắp xếp Topological/Date đồng nhất tuyệt đối.
    let computeGeneration (parents: int[][]) : uint32[] =
        let n = parents.Length
        let generation = Array.create n 1u
        let remainingParents = parents |> Array.map (fun ps -> ps.Length)
        let children = Array.init n (fun _ -> ResizeArray<int>())
        for i in 0 .. n - 1 do
            for p in parents[i] do
                children[p].Add(i)
        let queue = Queue<int>()
        for i in 0 .. n - 1 do
            if remainingParents[i] = 0 then
                queue.Enqueue(i)
        while queue.Count > 0 do
            let i = queue.Dequeue()
            let childGen = generation[i] + 1u
            for c in children[i] do
                if childGen > generation[c] then
                    generation[c] <- childGen
                remainingParents[c] <- remainingParents[c] - 1
                if remainingParents[c] = 0 then
                    queue.Enqueue(c)
        generation
