import { batch, computed, signal } from "@preact/signals";

import type { CommitOrdering, GraphPath, GraphRow } from "@/types";
import { rpcClient } from "@/webview/lib/rpc/rpc-client";
import { getGitAccountAvatarUrl } from "@/webview/utils/avatar";

// Quản lý cửa sổ ảo (Virtual Scrolling Window) cho đồ thị Git:
// Lưu trữ tập hợp các dòng và đường nối SVG trong tầm nhìn hiển thị (+ buffer),
// nạp vi sai qua RPC graph.load và graph.window tốc độ cao dưới 5ms.
// Tham khảo thiết kế:
// docs/02_design/001_windows/11_Webview_FSharp_Core_Migration.md (Nhiệm vụ 11.2).

export const BUFFER_SIZE = 50;

export const totalCommits = signal<number>(0);
export const maxLane = signal<number>(0);
export const commitHashes = signal<string[]>([]);

export const windowFrom = signal<number>(0);
export const windowRows = signal<GraphRow[]>([]);
export const windowPaths = signal<GraphPath[]>([]);

export const isGraphLoading = signal<boolean>(false);
export const isGraphInitialized = signal<boolean>(false);

export type GraphLoadParams = {
  repoPath: string;
  branch?: string;
  commitOrdering?: CommitOrdering;
};

/** Thông điệp lỗi tiếng Anh khi `graph.load` (hoặc cửa sổ đầu tiên) thất bại; `null` khi ổn. */
export const graphLoadError = signal<string | null>(null);
/** Bộ tham số nạp gần nhất, phục vụ thao tác Retry một chạm. */
export const lastLoadParams = signal<GraphLoadParams | null>(null);
/** Có lỗi nạp đồ thị đang hiển thị hay không. */
export const hasGraphError = computed<boolean>(() => graphLoadError.value !== null);

/** Thông điệp dự phòng khi lỗi không mang nội dung. */
export const DEFAULT_GRAPH_LOAD_ERROR =
  "Unable to load commit graph from the core engine. Please try again.";

function toErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.trim() === "" ? DEFAULT_GRAPH_LOAD_ERROR : message;
}

// Nạp trước avatar của toàn bộ dải commit trong tầm nhìn (+ buffer) để loại bỏ
// hiện tượng nhấp nháy hoặc không nạp avatar khi cuộn nhanh (BUG-06).
// `getGitAccountAvatarUrl` duy trì bộ nhớ đệm URL nội bộ; việc tạo thêm <img>
// chỉ nhằm làm ấm bộ nhớ đệm trình duyệt cho lần hiển thị tiếp theo.
function preloadAvatars(rows: GraphRow[]): void {
  for (const row of rows) {
    const email = row.metadata?.email;
    if (!email || email === "*") {
      continue;
    }
    const url = getGitAccountAvatarUrl(email);
    if (url === undefined) {
      continue;
    }
    const image = new Image();
    image.src = url;
  }
}

let pendingWindowRequest: { from: number; to: number } | null = null;
let isFetchingWindow = false;

export const graphWindowStore = {
  async loadGraph(
    repoPath: string,
    branch?: string,
    commitOrdering?: CommitOrdering
  ): Promise<void> {
    const params: GraphLoadParams = { repoPath };
    if (branch !== undefined) {
      params.branch = branch;
    }
    if (commitOrdering !== undefined) {
      params.commitOrdering = commitOrdering;
    }
    batch(() => {
      lastLoadParams.value = params;
      isGraphLoading.value = true;
      graphLoadError.value = null;
    });
    try {
      const result = await rpcClient.request("graph.load", { ...params });
      batch(() => {
        totalCommits.value = result.commitCount;
        maxLane.value = result.maxLane;
        commitHashes.value = result.commits;
        isGraphInitialized.value = true;
      });

      if (result.commitCount > 0) {
        const initialTo = Math.min(BUFFER_SIZE * 2, result.commitCount - 1);
        await this.requestWindow(0, initialTo);
      } else {
        batch(() => {
          windowFrom.value = 0;
          windowRows.value = [];
          windowPaths.value = [];
        });
      }
    } catch (error) {
      // Không ném tiếp: các điểm gọi `void graphWindowStore.loadGraph(...)` luôn an toàn,
      // và giao diện hiển thị khung lỗi thay vì bảng trống câm lặng.
      batch(() => {
        graphLoadError.value = toErrorMessage(error);
        totalCommits.value = 0;
        maxLane.value = 0;
        commitHashes.value = [];
        windowFrom.value = 0;
        windowRows.value = [];
        windowPaths.value = [];
        isGraphInitialized.value = false;
      });
    } finally {
      isGraphLoading.value = false;
    }
  },

  /** Nạp lại đồ thị với bộ tham số gần nhất (nút Retry). */
  async retryLoadGraph(): Promise<void> {
    const params = lastLoadParams.value;
    if (params === null || isGraphLoading.value) {
      return;
    }
    await this.loadGraph(params.repoPath, params.branch, params.commitOrdering);
  },

  async requestWindow(from: number, to: number): Promise<void> {
    const clampedFrom = Math.max(0, from);
    const count = totalCommits.value;
    const clampedTo = count > 0 ? Math.min(count - 1, Math.max(clampedFrom, to)) : 0;

    if (count === 0) {
      return;
    }

    if (isFetchingWindow) {
      pendingWindowRequest = { from: clampedFrom, to: clampedTo };
      return;
    }

    isFetchingWindow = true;
    try {
      const result = await rpcClient.request("graph.window", {
        from: clampedFrom,
        to: clampedTo
      });

      batch(() => {
        windowFrom.value = result.from;
        windowRows.value = result.rows;
        windowPaths.value = result.paths;
      });

      preloadAvatars(result.rows);
    } finally {
      isFetchingWindow = false;
      if (pendingWindowRequest !== null) {
        const next = pendingWindowRequest;
        pendingWindowRequest = null;
        void this.requestWindow(next.from, next.to);
      }
    }
  },

  clear(): void {
    batch(() => {
      totalCommits.value = 0;
      maxLane.value = 0;
      commitHashes.value = [];
      windowFrom.value = 0;
      windowRows.value = [];
      windowPaths.value = [];
      isGraphLoading.value = false;
      isGraphInitialized.value = false;
      graphLoadError.value = null;
      lastLoadParams.value = null;
    });
  }
};
