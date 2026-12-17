import * as vscode from "vscode";

import type { IconThemeService, ToWebviewUri } from "@/extension/icons/icon-theme-service";
import { rpcNotify } from "@/extension/rpc/rpc-notify";
import { logger } from "@/extension/util/logger";

export function initConfigWatcher(): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((e) => {
    if (
      e.affectsConfiguration("git.path") ||
      e.affectsConfiguration("f-gitgraph.maxDepthOfRepoSearch")
    ) {
      logger.info("Configuration changed");
      void rpcNotify.notify("repo.rescan", null);
    }
  });
}

/** Danh sách `localResourceRoots`: tài nguyên của F-GitGraph + đúng 1 tiện ích Icon Theme. */
export function computeLocalResourceRoots(
  baseRoots: readonly vscode.Uri[],
  service: IconThemeService
): vscode.Uri[] {
  const themeRoot = service.getActiveThemeExtensionUri();
  return themeRoot === undefined ? [...baseRoots] : [...baseRoots, themeRoot];
}

export type IconThemeWatcherOptions = {
  service: IconThemeService;
  webview: vscode.Webview;
  baseRoots: readonly vscode.Uri[];
  toWebviewUri: ToWebviewUri;
};

/**
 * Theo dõi đổi `workbench.iconTheme`, đổi chế độ màu và biến động danh mục tiện ích:
 * làm mới chỉ mục theme, cập nhật `localResourceRoots` (thu hồi quyền theme cũ) và phát
 * thông báo `icons.themeChanged` xuống Webview.
 * Tham khảo thiết kế:
 * docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 2.1, 3.2).
 */
export function initIconThemeWatcher(options: IconThemeWatcherOptions): vscode.Disposable {
  const { service, webview, baseRoots, toWebviewUri } = options;

  const refresh = async (reason: string): Promise<void> => {
    try {
      logger.debug(`Icon theme refresh: ${reason}`);
      const meta = await service.invalidate(toWebviewUri);
      webview.options = {
        ...webview.options,
        localResourceRoots: computeLocalResourceRoots(baseRoots, service)
      };
      await rpcNotify.notify("icons.themeChanged", meta);
    } catch (error) {
      logger.warn(`Failed to refresh icon theme: ${String(error)}`);
    }
  };

  const disposables: vscode.Disposable[] = [
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("workbench.iconTheme")) {
        void refresh("workbench.iconTheme changed");
      }
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
      void refresh("color theme changed");
    }),
    vscode.extensions.onDidChange(() => {
      void refresh("extensions changed");
    })
  ];

  return new vscode.Disposable(() => {
    for (const d of disposables) {
      d.dispose();
    }
  });
}
