// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.fn();

vi.mock("@/webview/lib/rpc/rpc-client", () => ({
  rpcClient: { request: (...args: unknown[]) => requestMock(...args) }
}));

import type { IconResolveParams, IconResolveResult } from "@/types";
import {
  activeThemeId,
  applyThemeChanged,
  ensureIconsQueued,
  fileIconCache,
  getFileIcon,
  getFolderIcon,
  isIconThemeDisabled,
  resetIconThemeStore,
  themeVersion
} from "@/webview/lib/stores/icon-theme.store";

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

function respond(version = 1, themeId: string | null = "material") {
  requestMock.mockImplementation(
    async (_method: string, params: IconResolveParams): Promise<IconResolveResult> => ({
      theme: { themeId, version, fonts: [] },
      files: Object.fromEntries(params.files.map((f) => [f, { kind: "uri", uri: `icon://${f}` }])),
      folders: Object.fromEntries(
        params.folders.map((f) => [
          f,
          {
            closed: { kind: "uri", uri: `closed://${f}` },
            open: { kind: "uri", uri: `open://${f}` }
          }
        ])
      )
    })
  );
}

describe("iconThemeStore", () => {
  beforeEach(() => {
    requestMock.mockReset();
    resetIconThemeStore();
  });

  it("coalesces duplicate lookups of one render into a single RPC", async () => {
    respond();
    for (let i = 0; i < 20; i++) {
      expect(getFileIcon(i % 2 === 0 ? "src/App.tsx" : "APP.TSX")).toBeUndefined();
      getFolderIcon("src", i % 2 === 0);
      getFileIcon("package.json");
    }
    await flushMicrotasks();

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith("icons.resolve", {
      files: ["app.tsx", "package.json"],
      folders: ["src"]
    });
    expect(getFileIcon("App.tsx")).toEqual({ kind: "uri", uri: "icon://app.tsx" });
    expect(getFolderIcon("SRC", true)).toEqual({ kind: "uri", uri: "open://src" });
    expect(getFolderIcon("src", false)).toEqual({ kind: "uri", uri: "closed://src" });
  });

  it("serves cache hits without further RPC calls", async () => {
    respond();
    getFileIcon("a.ts");
    await flushMicrotasks();
    requestMock.mockClear();

    getFileIcon("a.ts");
    getFileIcon("dir/A.TS");
    await flushMicrotasks();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("clears the cache on themeChanged and drops stale responses", async () => {
    respond(1);
    getFileIcon("a.ts");
    await flushMicrotasks();

    applyThemeChanged({
      themeId: "seti",
      version: 2,
      fonts: [
        { fontFamily: "ngg-icon-seti-v2", src: [{ uri: "font://seti.woff", format: "woff" }] }
      ]
    });
    expect(fileIconCache.value.size).toBe(0);
    expect(themeVersion.value).toBe(2);
    const style = document.head.querySelector("style[data-icon-theme-fonts]");
    expect(style?.textContent).toContain("ngg-icon-seti-v2");
    expect(style?.textContent).toContain("font://seti.woff");

    // Phản hồi mang phiên bản cũ (1) bị loại bỏ.
    respond(1);
    getFileIcon("b.ts");
    await flushMicrotasks();
    expect(fileIconCache.value.has("b.ts")).toBe(false);

    applyThemeChanged({ themeId: "material", version: 3, fonts: [] });
    expect(document.head.querySelector("style[data-icon-theme-fonts]")).toBeNull();
  });

  it("stops sending RPCs when the IDE has icons turned off", async () => {
    respond(1, null);
    getFileIcon("a.ts");
    await flushMicrotasks();
    expect(activeThemeId.value).toBeNull();
    expect(isIconThemeDisabled.value).toBe(true);

    requestMock.mockClear();
    expect(getFileIcon("b.ts")).toBeNull();
    ensureIconsQueued(["c.ts"], ["src"]);
    await flushMicrotasks();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("records null fallbacks when the RPC fails, without retry loops", async () => {
    requestMock.mockRejectedValue(new Error("timeout"));
    getFileIcon("a.ts");
    getFolderIcon("src", false);
    await flushMicrotasks();
    expect(getFileIcon("a.ts")).toBeNull();
    expect(getFolderIcon("src", false)).toBeNull();
    await flushMicrotasks();
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("splits more than 500 names into several batches", async () => {
    respond();
    ensureIconsQueued(
      Array.from({ length: 620 }, (_, i) => `f${i}.ts`),
      []
    );
    await flushMicrotasks();
    await flushMicrotasks();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect((requestMock.mock.calls[0]![1] as IconResolveParams).files).toHaveLength(500);
    expect((requestMock.mock.calls[1]![1] as IconResolveParams).files).toHaveLength(120);
  });
});
