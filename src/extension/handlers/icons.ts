import type * as vscode from "vscode";

import type { IconThemeService, ToWebviewUri } from "@/extension/icons/icon-theme-service";
import {
  ICON_BATCH_LIMIT,
  toIconKey,
  type IconResolveParams,
  type IconResolveResult
} from "@/types";

// RPC handler `icons.resolve`: làm sạch tham số đầu vào rồi ủy thác IconThemeService.
// Tham khảo thiết kế:
// docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 3.2).

type IconThemeContext = {
  service: IconThemeService;
  toWebviewUri: ToWebviewUri;
};

let context: IconThemeContext | undefined;

/** Gắn dịch vụ biểu tượng với Webview đang mở; trả Disposable để gỡ khi đóng panel. */
export function setIconThemeContext(next: IconThemeContext): vscode.Disposable {
  context = next;
  return {
    dispose: () => {
      if (context === next) {
        context = undefined;
      }
    }
  };
}

function sanitizeList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const keys = new Set<string>();
  for (const item of value) {
    if (keys.size >= ICON_BATCH_LIMIT) {
      break;
    }
    if (typeof item !== "string") {
      continue;
    }
    const key = toIconKey(item);
    if (key !== null) {
      keys.add(key);
    }
  }
  return [...keys];
}

/** Kiểm định & chuẩn hóa tham số: mảng chuỗi, khóa chữ thường, tối đa 500 mỗi mảng. */
export function sanitizeIconResolveParams(params: unknown): IconResolveParams {
  const record = typeof params === "object" && params !== null ? params : {};
  return {
    files: sanitizeList((record as { files?: unknown }).files),
    folders: sanitizeList((record as { folders?: unknown }).folders)
  };
}

export async function iconsResolve(params: unknown): Promise<IconResolveResult> {
  const clean = sanitizeIconResolveParams(params);
  if (context === undefined) {
    return { theme: { themeId: null, version: 0, fonts: [] }, files: {}, folders: {} };
  }
  return context.service.resolveBatch(clean, context.toWebviewUri);
}
