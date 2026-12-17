import { CommitTable } from "@/webview/components/commit/CommitTable";
import { Button } from "@/webview/components/ui/Button";
import { CornerCrossFrame } from "@/webview/components/ui/CornerCrossFrame";
import { Loading } from "@/webview/components/ui/Loading";
import { commitHead, headBranch } from "@/webview/lib/stores";
import {
  graphLoadError,
  graphWindowStore,
  hasGraphError,
  isGraphInitialized,
  isGraphLoading,
  totalCommits
} from "@/webview/lib/stores/graph-window.store";
import { NoCommitsPage } from "@/webview/pages/NoCommitsPage";

/**
 * Khung báo lỗi nạp đồ thị (Cyber-Lab): bọc trong CornerCrossFrame, kèm nút Retry.
 * Tham khảo thiết kế:
 * docs/02_design/phase3/11_SHA256_Repository_And_Resilient_Storage_Design.md (Mục 4, 5).
 */
function GraphLoadErrorCard() {
  const loading = isGraphLoading.value;
  return (
    <main class="grid flex-1 place-items-center p-6">
      <CornerCrossFrame class="w-full max-w-md bg-editor">
        <div role="alert" class="flex flex-col items-center gap-3 px-6 py-5 text-center">
          <svg
            aria-hidden="true"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#ef4444"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3 2 21h20L12 3Z" />
            <path d="M12 10v5" />
            <path d="M12 18h.01" />
          </svg>
          <p class="font-semibold text-fg">Unable to load commit graph</p>
          <p class="text-muted break-words" data-testid="graph-load-error-message">
            {graphLoadError.value}
          </p>
          <Button
            variant="primary"
            disabled={loading}
            onClick={() => void graphWindowStore.retryLoadGraph()}
          >
            Retry
          </Button>
        </div>
      </CornerCrossFrame>
    </main>
  );
}

export function GraphView() {
  if (!isGraphInitialized.value && isGraphLoading.value && !hasGraphError.value) {
    return (
      <main class="grid flex-1 place-items-center">
        <Loading />
      </main>
    );
  }

  if (hasGraphError.value) {
    return <GraphLoadErrorCard />;
  }

  if (isGraphInitialized.value && totalCommits.value === 0 && commitHead.value === null) {
    return <NoCommitsPage />;
  }

  return (
    <main class="relative">
      <CommitTable head={commitHead.value} headBranch={headBranch.value} />
    </main>
  );
}
