import { afterEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";

import {
  iconsResolve,
  sanitizeIconResolveParams,
  setIconThemeContext
} from "@/extension/handlers/icons";
import { IconThemeService, type ExtensionLike } from "@/extension/icons/icon-theme-service";
import { initRpcNotify } from "@/extension/rpc/rpc-notify";
import { initIconThemeWatcher } from "@/extension/watchers/config.watcher";

import * as vscodeMock from "@tests/extension/__mocks__/vscode";

const toUri = (fsPath: string) => ({ fsPath }) as unknown as vscode.Uri;

describe("sanitizeIconResolveParams", () => {
  it("normalizes wrong types to empty arrays", () => {
    expect(sanitizeIconResolveParams(null)).toEqual({ files: [], folders: [] });
    expect(sanitizeIconResolveParams({ files: "x", folders: 3 })).toEqual({
      files: [],
      folders: []
    });
  });

  it("drops empty, NUL and over-long names, lowercases and extracts base names", () => {
    const result = sanitizeIconResolveParams({
      files: ["", "a\0b", "x".repeat(300), "Src/App.TSX", "C:\\repo\\README.md", 5, "app.tsx"],
      folders: ["Docs/", "  .github  "]
    });
    expect(result.files).toEqual(["app.tsx", "readme.md"]);
    expect(result.folders).toEqual(["docs", ".github"]);
  });

  it("caps each list at 500 entries", () => {
    const files = Array.from({ length: 800 }, (_, i) => `f${i}.ts`);
    expect(sanitizeIconResolveParams({ files, folders: files }).files).toHaveLength(500);
  });
});

describe("iconsResolve", () => {
  it("returns a disabled result when no webview is attached", async () => {
    const result = await iconsResolve({ files: ["a.ts"], folders: [] });
    expect(result.theme.themeId).toBeNull();
  });

  it("delegates to the attached service", async () => {
    const service = { resolveBatch: vi.fn().mockResolvedValue({ ok: true }) };
    const ctx = setIconThemeContext({
      service: service as unknown as IconThemeService,
      toWebviewUri: () => "u"
    });
    await iconsResolve({ files: ["A.ts"], folders: [] });
    expect(service.resolveBatch).toHaveBeenCalledWith(
      { files: ["a.ts"], folders: [] },
      expect.any(Function)
    );
    ctx.dispose();
  });
});

describe("initIconThemeWatcher", () => {
  afterEach(() => {
    vscodeMock.configurationChange.listeners.clear();
    vscodeMock.colorThemeChange.listeners.clear();
    vscodeMock.extensionsChange.listeners.clear();
  });

  it("updates localResourceRoots and notifies the webview on theme changes", async () => {
    const themeA: ExtensionLike = {
      id: "a",
      extensionUri: toUri("/ext/a"),
      packageJSON: { contributes: { iconThemes: [{ id: "theme-a", path: "./a.json" }] } }
    };
    const themeB: ExtensionLike = {
      id: "b",
      extensionUri: toUri("/ext/b"),
      packageJSON: { contributes: { iconThemes: [{ id: "theme-b", path: "./b.json" }] } }
    };
    let themeId = "theme-a";
    const service = new IconThemeService({
      getIconThemeId: () => themeId,
      getColorThemeKind: () => 2,
      getExtensions: () => [themeA, themeB],
      readFile: async () => "{}",
      toFileUri: toUri
    });

    const postMessage = vi.fn().mockResolvedValue(true);
    const webview = { options: { enableScripts: true }, postMessage } as unknown as vscode.Webview;
    const notifier = initRpcNotify(webview);
    const base = [toUri("/f-gitgraph/media"), toUri("/f-gitgraph/out")];
    const watcher = initIconThemeWatcher({
      service,
      webview,
      baseRoots: base,
      toWebviewUri: (uri) => `webview://${uri.fsPath}`
    });

    themeId = "theme-b";
    vscodeMock._fireConfigurationChange(["workbench.iconTheme"]);
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));

    const roots = (webview.options.localResourceRoots ?? []).map((u) => u.fsPath);
    expect(roots).toEqual(["/f-gitgraph/media", "/f-gitgraph/out", "/ext/b"]);
    expect(webview.options.enableScripts).toBe(true);
    const first = postMessage.mock.calls[0]![0] as { name: string; message: { version: number } };
    expect(first.name).toBe("icons.themeChanged");

    vscodeMock.colorThemeChange.fire({});
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
    const second = postMessage.mock.calls[1]![0] as { message: { version: number } };
    expect(second.message.version).toBeGreaterThan(first.message.version);

    // Thay đổi cấu hình không liên quan không phát thông báo.
    vscodeMock._fireConfigurationChange(["editor.fontSize"]);
    await new Promise((r) => setTimeout(r, 10));
    expect(postMessage).toHaveBeenCalledTimes(2);

    watcher.dispose();
    notifier.dispose();
  });
});
