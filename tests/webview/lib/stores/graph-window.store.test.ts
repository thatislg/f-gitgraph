// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.fn();

vi.mock("@/webview/lib/rpc/rpc-client", () => ({
  rpcClient: { request: (...args: unknown[]) => requestMock(...args) }
}));

vi.mock("@/webview/utils/avatar", () => ({
  getGitAccountAvatarUrl: () => undefined
}));

import {
  graphLoadError,
  graphWindowStore,
  hasGraphError,
  isGraphInitialized,
  isGraphLoading,
  lastLoadParams,
  totalCommits,
  windowRows
} from "@/webview/lib/stores/graph-window.store";

const SHA256_A = "a".repeat(64);
const SHA256_B = "b".repeat(64);

describe("graphWindowStore — load errors (SHA-256 Task 11.5)", () => {
  beforeEach(() => {
    requestMock.mockReset();
    graphWindowStore.clear();
  });

  it("captures a rejected graph.load without throwing", async () => {
    requestMock.mockRejectedValueOnce(
      new Error("The selected directory is not a valid Git repository.")
    );

    await expect(graphWindowStore.loadGraph("/repo", "main", "date")).resolves.toBeUndefined();

    expect(graphLoadError.value).toBe("The selected directory is not a valid Git repository.");
    expect(hasGraphError.value).toBe(true);
    expect(isGraphLoading.value).toBe(false);
    expect(isGraphInitialized.value).toBe(false);
    expect(windowRows.value).toEqual([]);
    expect(lastLoadParams.value).toEqual({
      repoPath: "/repo",
      branch: "main",
      commitOrdering: "date"
    });
  });

  it("falls back to a default message for empty errors", async () => {
    requestMock.mockRejectedValueOnce(new Error(""));
    await graphWindowStore.loadGraph("/repo");
    expect(graphLoadError.value).toBe(
      "Unable to load commit graph from the core engine. Please try again."
    );
  });

  it("recovers through retryLoadGraph with the last parameters", async () => {
    requestMock.mockRejectedValueOnce(new Error("boom"));
    await graphWindowStore.loadGraph("/repo", undefined, "topological");
    expect(hasGraphError.value).toBe(true);

    requestMock.mockImplementation(async (method: string) => {
      if (method === "graph.load") {
        return { commitCount: 2, maxLane: 0, commits: [SHA256_A, SHA256_B] };
      }
      return {
        from: 0,
        rows: [{ hash: SHA256_A }, { hash: SHA256_B }],
        paths: []
      };
    });

    await graphWindowStore.retryLoadGraph();

    expect(requestMock).toHaveBeenCalledWith("graph.load", {
      repoPath: "/repo",
      commitOrdering: "topological"
    });
    expect(graphLoadError.value).toBeNull();
    expect(hasGraphError.value).toBe(false);
    expect(isGraphInitialized.value).toBe(true);
    expect(totalCommits.value).toBe(2);
    expect(windowRows.value.map((r) => r.hash)).toEqual([SHA256_A, SHA256_B]);
  });

  it("retry is a no-op without previous parameters", async () => {
    await graphWindowStore.retryLoadGraph();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("clear resets error state", async () => {
    requestMock.mockRejectedValueOnce(new Error("boom"));
    await graphWindowStore.loadGraph("/repo");
    graphWindowStore.clear();
    expect(graphLoadError.value).toBeNull();
    expect(lastLoadParams.value).toBeNull();
  });
});
