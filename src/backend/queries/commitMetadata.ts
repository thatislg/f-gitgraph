import type { SimpleGit } from "simple-git";

import type { DateType, GitCommitNode, GitRef, GitRefData } from "@/types";

const eolRegex = /\r\n|\r|\n/g;
const gitLogSeparator = "XX7Nal-YARtTpjCikii9nJxER19D6diSyk-AWkPb";
const gitCommitSeparator = "YY9Commit-ZBpUq8vT7wL2kM4nE3xR1d-S5hJa";

/** Đọc refs (head/tag/remote) của kho, phục vụ gộp nhãn nhánh/tag vào từng commit. */
async function getRefs(git: SimpleGit, showRemoteBranches: boolean): Promise<GitRefData> {
  try {
    const args = ["show-ref"];
    if (!showRemoteBranches) {
      args.push("--heads", "--tags");
    }
    args.push("-d", "--head");
    const stdout = await git.raw(args);
    const refData: GitRefData = { head: null, refs: [] };
    const lines = stdout.split(eolRegex);
    for (const line of lines.slice(0, -1)) {
      const parts = line.split(" ");
      if (parts.length < 2) {
        continue;
      }
      const hash = parts.shift()!;
      const ref = parts.join(" ");
      if (ref.startsWith("refs/heads/")) {
        refData.refs.push({ hash, name: ref.substring(11), type: "head" });
      } else if (ref.startsWith("refs/tags/")) {
        refData.refs.push({
          hash,
          name: ref.endsWith("^{}") ? ref.substring(10, ref.length - 3) : ref.substring(10),
          type: "tag"
        });
      } else if (ref.startsWith("refs/remotes/")) {
        refData.refs.push({ hash, name: ref.substring(13), type: "remote" });
      } else if (ref === "HEAD") {
        refData.head = hash;
      }
    }
    return refData;
  } catch {
    return { head: null, refs: [] };
  }
}

/**
 * Số mã băm tối đa mỗi lô `git log --no-walk`. Với mã băm SHA-256 (64 ký tự + 1 khoảng
 * trắng), một lô chiếm ~9.750 ký tự — thấp xa giới hạn 32.767 ký tự của `CreateProcess`
 * trên Windows, trong khi cửa sổ cuộn tiêu chuẩn (~100 dòng) vẫn chỉ cần một tiến trình.
 */
export const METADATA_BATCH_SIZE = 150;

/** Mã định danh dòng tổng hợp "Uncommitted Changes" — không bao giờ truyền xuống Git. */
const UNCOMMITTED_HASH = "*";

/** Chia mảng thành các lô có kích thước tối đa `size`. */
export function chunkHashes(hashes: readonly string[], size: number): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < hashes.length; i += size) {
    batches.push(hashes.slice(i, i + size));
  }
  return batches;
}

/**
 * Trích xuất metadata (tác giả, email, ngày tháng, thông điệp, refs) cho một tập
 * hợp mã băm commit cụ thể (SHA-1 40 ký tự hoặc SHA-256 64 ký tự), dùng để gộp với
 * hình học từ nhân F#. Không đi theo lịch sử (--no-walk) nên chỉ đọc đúng các commit
 * được yêu cầu; danh sách được chia lô {@link METADATA_BATCH_SIZE} để phòng vệ giới hạn
 * độ dài dòng lệnh Windows.
 */
export async function getCommitMetadata(
  git: SimpleGit,
  hashes: string[],
  dateType: DateType,
  showRemoteBranches: boolean
): Promise<ReadonlyMap<string, GitCommitNode>> {
  const validHashes = hashes.filter((hash) => hash !== "" && hash !== UNCOMMITTED_HASH);
  if (validHashes.length === 0) {
    return new Map();
  }

  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  const format =
    ["%H", "%P", "%an", "%ae", dateField, "%s", "%b"].join(gitLogSeparator) + gitCommitSeparator;

  const batches = chunkHashes(validHashes, METADATA_BATCH_SIZE);
  const [outputs, refData] = await Promise.all([
    Promise.all(
      batches.map((batch) =>
        git.raw(["log", "--no-walk", `--format=${format}`, ...batch, "--"]).catch(() => "")
      )
    ),
    getRefs(git, showRemoteBranches)
  ]);
  const stdout = outputs.join("");

  const nodes = new Map<string, GitCommitNode>();
  for (const chunk of stdout.split(gitCommitSeparator)) {
    const trimmed = chunk.trim();
    if (!trimmed) {
      continue;
    }
    const parts = trimmed.split(gitLogSeparator);
    if (parts.length < 6) {
      continue;
    }
    const [hash, parents, author, email, date, message, ...bodyParts] = parts;
    if (
      hash === undefined ||
      parents === undefined ||
      author === undefined ||
      email === undefined ||
      date === undefined ||
      message === undefined
    ) {
      continue;
    }
    const body = bodyParts.join(gitLogSeparator).trim();
    nodes.set(hash, {
      hash,
      parentHashes: parents ? parents.split(" ") : [],
      author,
      email,
      date: parseInt(date),
      message,
      body: body || undefined,
      refs: []
    });
  }

  for (const ref of refData.refs) {
    const node = nodes.get(ref.hash);
    if (node !== undefined) {
      node.refs.push(ref as GitRef);
    }
  }

  return nodes;
}
