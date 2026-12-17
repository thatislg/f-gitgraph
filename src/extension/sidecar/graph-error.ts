// Chuẩn hóa thông báo lỗi nạp đồ thị (từ sidecar F# / Git CLI) sang tiếng Anh nhất quán
// trước khi trả về Webview. Tham khảo thiết kế:
// docs/02_design/phase3/11_SHA256_Repository_And_Resilient_Storage_Design.md (Mục 3.3).

export const GRAPH_LOAD_ERRORS = {
  notRepository: "The selected directory is not a valid Git repository.",
  sha256RequiresNewerGit:
    "This repository uses the SHA-256 object format, which requires Git 2.42 or newer. Please upgrade your Git installation.",
  gitNotExecutable: "Unable to execute Git CLI. Please verify your 'git.path' setting in VS Code.",
  referenceMissing: "The selected branch or reference no longer exists in this repository.",
  invalidBranchName: "The selected branch name is invalid.",
  coreEngineUnavailable: "Unable to load commit graph from the core engine. Please try again."
} as const;

/** Ánh xạ lỗi thô (bất kỳ kiểu nào) sang một thông điệp tiếng Anh chuẩn hóa. */
export function normalizeGraphLoadError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);

  // Nhân F# đã nhúng sẵn câu chuẩn hóa (GitCliReader): trả nguyên câu đó.
  for (const message of Object.values(GRAPH_LOAD_ERRORS)) {
    if (raw.includes(message)) {
      return message;
    }
  }

  const lower = raw.toLowerCase();
  if (
    lower.includes("unknown repository extension") ||
    lower.includes("objectformat") ||
    lower.includes("unknown hash algorithm")
  ) {
    return GRAPH_LOAD_ERRORS.sha256RequiresNewerGit;
  }
  if (lower.includes("not a git repository") || raw.includes("Không tìm thấy kho Git")) {
    return GRAPH_LOAD_ERRORS.notRepository;
  }
  if (
    lower.includes("ambiguous argument") ||
    lower.includes("unknown revision") ||
    lower.includes("bad revision")
  ) {
    return GRAPH_LOAD_ERRORS.referenceMissing;
  }
  if (lower.includes("enoent") || lower.includes("spawn")) {
    return GRAPH_LOAD_ERRORS.gitNotExecutable;
  }
  return GRAPH_LOAD_ERRORS.coreEngineUnavailable;
}
