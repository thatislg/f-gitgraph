import { batch, computed, signal } from "@preact/signals";

import {
  ICON_BATCH_LIMIT,
  toIconKey,
  type IconThemeFontFace,
  type IconThemeMeta,
  type ResolvedFolderIcon,
  type ResolvedIcon
} from "@/types";
import { rpcClient } from "@/webview/lib/rpc/rpc-client";

// Kho trạng thái biểu tượng tệp/thư mục từ File Icon Theme của IDE: gom mọi yêu cầu trong
// cùng một lượt kết xuất thành đúng 1 gói RPC `icons.resolve` (queueMicrotask), lưu đệm
// theo phiên, chống phản hồi trễ lệch phiên bản và đăng ký phông chữ biểu tượng động.
// Tham khảo thiết kế:
// docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 4.2).

/** `undefined`: chưa truy vấn; `null`: IDE tắt Icon Theme; chuỗi: theme đang kích hoạt. */
export const activeThemeId = signal<string | null | undefined>(undefined);
export const themeVersion = signal<number>(0);
export const themeFonts = signal<IconThemeFontFace[]>([]);
export const fileIconCache = signal<ReadonlyMap<string, ResolvedIcon | null>>(new Map());
export const folderIconCache = signal<ReadonlyMap<string, ResolvedFolderIcon>>(new Map());

export const isIconThemeDisabled = computed<boolean>(() => activeThemeId.value === null);
export const hasCustomIconFonts = computed<boolean>(() => themeFonts.value.length > 0);

const FONT_STYLE_ATTR = "data-icon-theme-fonts";

const pendingFiles = new Set<string>();
const pendingFolders = new Set<string>();
const inflightFiles = new Set<string>();
const inflightFolders = new Set<string>();
let flushScheduled = false;

function cssString(value: string): string {
  return `"${value.replace(/["\\\n\r]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
}

/** Đồng bộ thẻ `<style data-icon-theme-fonts>` duy nhất trên `<head>` với danh sách phông. */
function syncFontStyle(fonts: IconThemeFontFace[]): void {
  if (typeof document === "undefined") {
    return;
  }
  let style = document.head.querySelector<HTMLStyleElement>(`style[${FONT_STYLE_ATTR}]`);
  if (fonts.length === 0) {
    style?.remove();
    return;
  }
  const css = fonts
    .map((font) => {
      const src = font.src
        .map((s) => `url(${cssString(s.uri)}) format(${cssString(s.format)})`)
        .join(", ");
      const weight = font.weight !== undefined ? ` font-weight: ${font.weight};` : "";
      const fontStyle = font.style !== undefined ? ` font-style: ${font.style};` : "";
      return `@font-face { font-family: ${cssString(font.fontFamily)}; src: ${src};${weight}${fontStyle} font-display: block; }`;
    })
    .join("\n");
  if (style === null) {
    style = document.createElement("style");
    style.setAttribute(FONT_STYLE_ATTR, "");
    document.head.appendChild(style);
  }
  style.textContent = css;
}

function scheduleFlush(): void {
  if (flushScheduled) {
    return;
  }
  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    void flush();
  });
}

function takeSlice(source: Set<string>, target: Set<string>): string[] {
  const slice: string[] = [];
  for (const key of source) {
    if (slice.length >= ICON_BATCH_LIMIT) {
      break;
    }
    slice.push(key);
  }
  for (const key of slice) {
    source.delete(key);
    target.add(key);
  }
  return slice;
}

async function flush(): Promise<void> {
  if (isIconThemeDisabled.value) {
    pendingFiles.clear();
    pendingFolders.clear();
    return;
  }
  const files = takeSlice(pendingFiles, inflightFiles);
  const folders = takeSlice(pendingFolders, inflightFolders);
  if (pendingFiles.size > 0 || pendingFolders.size > 0) {
    scheduleFlush();
  }
  if (files.length === 0 && folders.length === 0) {
    return;
  }
  const requestVersion = themeVersion.value;
  try {
    const result = await rpcClient.request("icons.resolve", { files, folders });
    for (const key of files) {
      inflightFiles.delete(key);
    }
    for (const key of folders) {
      inflightFolders.delete(key);
    }
    if (result.theme.version < themeVersion.value) {
      // Phản hồi cũ đến trễ sau khi đổi theme: bỏ qua an toàn.
      return;
    }
    batch(() => {
      const fontsChanged =
        result.theme.version !== themeVersion.value ||
        JSON.stringify(result.theme.fonts) !== JSON.stringify(themeFonts.value);
      activeThemeId.value = result.theme.themeId;
      themeVersion.value = result.theme.version;
      if (fontsChanged) {
        themeFonts.value = result.theme.fonts;
        syncFontStyle(result.theme.fonts);
      }
      const nextFiles = new Map(fileIconCache.value);
      for (const key of files) {
        nextFiles.set(key, result.files[key] ?? null);
      }
      const nextFolders = new Map(folderIconCache.value);
      for (const key of folders) {
        nextFolders.set(key, result.folders[key] ?? { closed: null, open: null });
      }
      fileIconCache.value = nextFiles;
      folderIconCache.value = nextFolders;
    });
  } catch {
    for (const key of files) {
      inflightFiles.delete(key);
    }
    for (const key of folders) {
      inflightFolders.delete(key);
    }
    if (requestVersion !== themeVersion.value) {
      return;
    }
    // Ghi nhận dự phòng `null` cho lô lỗi để chống vòng lặp gọi lại liên tục.
    batch(() => {
      const nextFiles = new Map(fileIconCache.value);
      for (const key of files) {
        nextFiles.set(key, null);
      }
      const nextFolders = new Map(folderIconCache.value);
      for (const key of folders) {
        nextFolders.set(key, { closed: null, open: null });
      }
      fileIconCache.value = nextFiles;
      folderIconCache.value = nextFolders;
    });
  }
}

/** Đăng ký các tên chưa có trong bộ đệm vào hàng đợi; gộp thành 1 RPC mỗi vi nhiệm. */
export function ensureIconsQueued(files: readonly string[], folders: readonly string[]): void {
  if (isIconThemeDisabled.value) {
    return;
  }
  let added = false;
  for (const name of files) {
    const key = toIconKey(name);
    if (
      key !== null &&
      !fileIconCache.value.has(key) &&
      !inflightFiles.has(key) &&
      !pendingFiles.has(key)
    ) {
      pendingFiles.add(key);
      added = true;
    }
  }
  for (const name of folders) {
    const key = toIconKey(name);
    if (
      key !== null &&
      !folderIconCache.value.has(key) &&
      !inflightFolders.has(key) &&
      !pendingFolders.has(key)
    ) {
      pendingFolders.add(key);
      added = true;
    }
  }
  if (added) {
    scheduleFlush();
  }
}

/**
 * Biểu tượng của một tệp: `ResolvedIcon` khi có từ IDE, `null` khi dùng SVG dự phòng,
 * `undefined` khi đang chờ lô nạp (đồng thời tự đăng ký yêu cầu nạp).
 */
export function getFileIcon(fileName: string): ResolvedIcon | null | undefined {
  if (isIconThemeDisabled.value) {
    return null;
  }
  const key = toIconKey(fileName);
  if (key === null) {
    return null;
  }
  const cache = fileIconCache.value;
  if (cache.has(key)) {
    return cache.get(key) ?? null;
  }
  ensureIconsQueued([key], []);
  return undefined;
}

/** Biểu tượng thư mục theo trạng thái đóng/mở (cùng quy ước trả về với `getFileIcon`). */
export function getFolderIcon(folderName: string, open: boolean): ResolvedIcon | null | undefined {
  if (isIconThemeDisabled.value) {
    return null;
  }
  const key = toIconKey(folderName);
  if (key === null) {
    return null;
  }
  const entry = folderIconCache.value.get(key);
  if (entry !== undefined) {
    return open ? entry.open : entry.closed;
  }
  ensureIconsQueued([], [key]);
  return undefined;
}

/** Áp thông báo `icons.themeChanged`: xóa bộ đệm cũ để các biểu tượng đang hiển thị nạp lại. */
export function applyThemeChanged(meta: IconThemeMeta): void {
  batch(() => {
    activeThemeId.value = meta.themeId;
    themeVersion.value = meta.version;
    themeFonts.value = meta.fonts;
    fileIconCache.value = new Map();
    folderIconCache.value = new Map();
  });
  syncFontStyle(meta.fonts);
  pendingFiles.clear();
  pendingFolders.clear();
  inflightFiles.clear();
  inflightFolders.clear();
}

/** Đặt lại toàn bộ trạng thái (phục vụ kiểm thử đơn vị cô lập). */
export function resetIconThemeStore(): void {
  batch(() => {
    activeThemeId.value = undefined;
    themeVersion.value = 0;
    themeFonts.value = [];
    fileIconCache.value = new Map();
    folderIconCache.value = new Map();
  });
  syncFontStyle([]);
  pendingFiles.clear();
  pendingFolders.clear();
  inflightFiles.clear();
  inflightFolders.clear();
  flushScheduled = false;
}

export const iconThemeStore = {
  getFileIcon,
  getFolderIcon,
  ensureIconsQueued,
  applyThemeChanged,
  reset: resetIconThemeStore
};
