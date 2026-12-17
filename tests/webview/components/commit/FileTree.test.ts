// @vitest-environment jsdom

import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const viewDiffMock = vi.fn();
const requestMock = vi.fn();

vi.mock("@/webview/lib/actions", () => ({
  viewDiff: (...args: unknown[]) => viewDiffMock(...args)
}));
vi.mock("@/webview/lib/rpc/rpc-client", () => ({
  rpcClient: { request: (...args: unknown[]) => requestMock(...args) }
}));

import type { GitFileChange } from "@/types";
import { FileTree } from "@/webview/components/commit/FileTree";
import { folderIconCache, resetIconThemeStore } from "@/webview/lib/stores/icon-theme.store";
import { buildFileTree } from "@/webview/utils/fileTree";

import { setupWebviewTest } from "@tests/webview/test-utils";

const FILES: GitFileChange[] = [
  { oldFilePath: "src/app.ts", newFilePath: "src/app.ts", type: "M", additions: 3, deletions: 1 },
  { oldFilePath: "src/new.tsx", newFilePath: "src/new.tsx", type: "A", additions: 5, deletions: 0 },
  { oldFilePath: "old.json", newFilePath: "old.json", type: "D", additions: 0, deletions: 4 },
  { oldFilePath: "logo.png", newFilePath: "logo.png", type: "M", additions: null, deletions: null }
];

let container: HTMLDivElement;
const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(() => {
  setupWebviewTest();
});

describe("FileTree with IDE icons", () => {
  beforeEach(() => {
    resetIconThemeStore();
    viewDiffMock.mockReset();
    requestMock.mockReset();
    requestMock.mockResolvedValue({
      theme: { themeId: "material", version: 1, fonts: [] },
      files: {},
      folders: {
        src: {
          closed: { kind: "uri", uri: "closed://src" },
          open: { kind: "uri", uri: "open://src" }
        }
      }
    });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("toggles the folder icon between open and closed without another RPC", async () => {
    act(() => {
      render(h(FileTree, { nodes: buildFileTree(FILES), commitHash: "abc" }), container);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(folderIconCache.value.has("src")).toBe(true);

    const folderButton = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(folderButton.querySelector("img")!.getAttribute("src")).toBe("open://src");

    act(() => folderButton.click());
    expect(folderButton.getAttribute("aria-expanded")).toBe("false");
    expect(folderButton.querySelector("img")!.getAttribute("src")).toBe("closed://src");

    act(() => folderButton.click());
    expect(folderButton.querySelector("img")!.getAttribute("src")).toBe("open://src");
    await act(async () => {
      await flushMicrotasks();
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("renders a ThemeFileIcon for every file in list mode, keeping git colours", async () => {
    act(() => {
      render(
        h(FileTree, { nodes: buildFileTree(FILES), commitHash: "abc", mode: "list" }),
        container
      );
    });
    await act(async () => {
      await flushMicrotasks();
    });
    const entries = container.querySelectorAll("li > button");
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(entry.querySelector("[data-theme-icon]")).not.toBeNull();
    }
    const byName = (name: string) => [...entries].find((e) => e.textContent?.includes(name))!;
    expect(byName("app.ts").classList.contains("text-git-modified")).toBe(true);
    expect(byName("new.tsx").classList.contains("text-git-added")).toBe(true);
    expect(byName("old.json").classList.contains("text-git-deleted")).toBe(true);
  });

  it("opens the diff for text files and disables binary files", () => {
    act(() => {
      render(
        h(FileTree, { nodes: buildFileTree(FILES), commitHash: "abc", mode: "list" }),
        container
      );
    });
    const entries = [...container.querySelectorAll<HTMLButtonElement>("li > button")];
    const text = entries.find((e) => e.textContent?.includes("app.ts"))!;
    const binary = entries.find((e) => e.textContent?.includes("logo.png"))!;
    act(() => text.click());
    expect(viewDiffMock).toHaveBeenCalledWith("abc", FILES[0]);
    expect(binary.disabled).toBe(true);
  });
});
