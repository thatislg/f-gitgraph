// @vitest-environment jsdom

import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/webview/lib/rpc/rpc-client", () => ({ rpcClient: { request: vi.fn() } }));

import { ThemeFileIcon, ThemeFolderIcon } from "@/webview/components/ui/ThemeIcon";
import {
  fileIconCache,
  folderIconCache,
  resetIconThemeStore
} from "@/webview/lib/stores/icon-theme.store";

let container: HTMLDivElement;

function mount(vnode: ComponentChild) {
  act(() => {
    render(vnode, container);
  });
}

describe("ThemeIcon", () => {
  beforeEach(() => {
    resetIconThemeStore();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
  });

  it("renders a 16px decorative image for uri icons, dimmed only when deleted", () => {
    fileIconCache.value = new Map([["app.tsx", { kind: "uri", uri: "icon://app.tsx" }]]);
    mount(
      h(
        "div",
        null,
        h(ThemeFileIcon, { fileName: "src/App.tsx" }),
        h(ThemeFileIcon, { fileName: "app.tsx", deleted: true })
      )
    );

    const imgs = container.querySelectorAll("img");
    expect(imgs).toHaveLength(2);
    expect(imgs[0]!.getAttribute("src")).toBe("icon://app.tsx");
    expect(imgs[0]!.getAttribute("aria-hidden")).toBe("true");
    expect(imgs[0]!.getAttribute("draggable")).toBe("false");
    expect(imgs[0]!.width).toBe(16);
    expect(imgs[0]!.classList.contains("opacity-100")).toBe(true);
    expect(imgs[1]!.classList.contains("opacity-65")).toBe(true);
  });

  it("falls back to the monochrome svg when the image fails to load", () => {
    fileIconCache.value = new Map([["a.ts", { kind: "uri", uri: "icon://missing.svg" }]]);
    mount(h(ThemeFileIcon, { fileName: "a.ts" }));
    act(() => {
      container.querySelector("img")!.dispatchEvent(new Event("error"));
    });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-icon-fallback='file']")).not.toBeNull();
  });

  it("renders glyph icons with the theme font and colour", () => {
    fileIconCache.value = new Map([
      ["a.ts", { kind: "glyph", text: "\uE0D6", fontFamily: "ngg-icon-seti-v2", color: "#519aba" }]
    ]);
    mount(h(ThemeFileIcon, { fileName: "a.ts" }));
    const glyph = container.querySelector<HTMLElement>("[data-theme-icon='glyph']")!;
    expect(glyph.textContent).toBe("\uE0D6");
    expect(glyph.style.fontFamily).toContain("ngg-icon-seti-v2");
    expect(glyph.style.color).toBe("rgb(81, 154, 186)");
    expect(glyph.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders monochrome fallbacks for files, closed and open folders", () => {
    fileIconCache.value = new Map([["a.ts", null]]);
    folderIconCache.value = new Map([["src", { closed: null, open: null }]]);
    mount(
      h(
        "div",
        null,
        h(ThemeFileIcon, { fileName: "a.ts" }),
        h(ThemeFolderIcon, { folderName: "src", open: false }),
        h(ThemeFolderIcon, { folderName: "src", open: true })
      )
    );
    expect(container.querySelector("[data-icon-fallback='file']")).not.toBeNull();
    expect(container.querySelector("[data-icon-fallback='folder']")).not.toBeNull();
    expect(container.querySelector("[data-icon-fallback='folder-open']")).not.toBeNull();
  });

  it("picks the open or closed folder icon from the cache", () => {
    folderIconCache.value = new Map([
      [
        "src",
        { closed: { kind: "uri", uri: "closed://src" }, open: { kind: "uri", uri: "open://src" } }
      ]
    ]);
    mount(h(ThemeFolderIcon, { folderName: "src", open: true }));
    expect(container.querySelector("img")!.getAttribute("src")).toBe("open://src");
  });
});
