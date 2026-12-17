// @vitest-environment jsdom

import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const retryMock = vi.fn();

vi.mock("@/webview/components/commit/CommitTable", () => ({
  CommitTable: () => h("div", { "data-testid": "commit-table" })
}));
vi.mock("@/webview/pages/NoCommitsPage", () => ({
  NoCommitsPage: () => h("div", { "data-testid": "no-commits" })
}));
vi.mock("@/webview/components/ui/Loading", () => ({
  Loading: () => h("div", { "data-testid": "loading" })
}));
vi.mock("@/webview/lib/stores", () => ({
  commitHead: signal<string | null>(null),
  headBranch: signal<string | null>(null)
}));
vi.mock("@/webview/lib/rpc/rpc-client", () => ({ rpcClient: { request: vi.fn() } }));
vi.mock("@/webview/utils/avatar", () => ({ getGitAccountAvatarUrl: () => undefined }));

import { GraphView } from "@/webview/layout/GraphView";
import {
  graphLoadError,
  graphWindowStore,
  isGraphInitialized,
  isGraphLoading,
  totalCommits
} from "@/webview/lib/stores/graph-window.store";

let container: HTMLDivElement;

describe("GraphView error state", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    graphWindowStore.clear();
    retryMock.mockReset();
    vi.spyOn(graphWindowStore, "retryLoadGraph").mockImplementation(retryMock);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders the error card inside CornerCrossFrame instead of an empty table", () => {
    graphLoadError.value = "The selected directory is not a valid Git repository.";
    act(() => {
      render(h(GraphView, null), container);
    });

    expect(container.querySelector("[data-testid='commit-table']")).toBeNull();
    expect(container.querySelector("[role='alert']")).not.toBeNull();
    expect(container.querySelectorAll("[data-cross]")).toHaveLength(4);
    expect(container.textContent).toContain("Unable to load commit graph");
    expect(container.querySelector("[data-testid='graph-load-error-message']")?.textContent).toBe(
      "The selected directory is not a valid Git repository."
    );
  });

  it("retries when the Retry button is clicked", () => {
    graphLoadError.value = "boom";
    act(() => {
      render(h(GraphView, null), container);
    });
    const button = container.querySelector("button")!;
    expect(button.textContent).toBe("Retry");
    act(() => {
      button.click();
    });
    expect(retryMock).toHaveBeenCalledTimes(1);
  });

  it("disables Retry while loading", () => {
    graphLoadError.value = "boom";
    isGraphLoading.value = true;
    act(() => {
      render(h(GraphView, null), container);
    });
    expect(container.querySelector("button")!.disabled).toBe(true);
  });

  it("renders the commit table when loaded without error", () => {
    isGraphInitialized.value = true;
    totalCommits.value = 3;
    act(() => {
      render(h(GraphView, null), container);
    });
    expect(container.querySelector("[data-testid='commit-table']")).not.toBeNull();
    expect(container.querySelector("[role='alert']")).toBeNull();
  });
});
