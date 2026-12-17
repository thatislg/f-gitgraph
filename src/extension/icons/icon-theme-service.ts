import { promises as fs } from "node:fs";
import * as path from "node:path";

import * as vscode from "vscode";

import { logger } from "@/extension/util/logger";
import {
  toIconKey,
  type IconResolveParams,
  type IconResolveResult,
  type IconThemeFontFace,
  type IconThemeMeta,
  type ResolvedFolderIcon,
  type ResolvedIcon
} from "@/types";

import { parseJsonc } from "./jsonc";

// Dịch vụ khám phá & phân giải biểu tượng tệp/thư mục từ File Icon Theme đang kích hoạt
// của IDE (VS Code / Antigravity). Đọc tệp đặc tả JSONC đúng 1 lần mỗi theme, lập bảng
// tra cứu chữ thường O(1), và chuyển đường dẫn biểu tượng sang URI nội bộ Webview.
// Tham khảo thiết kế:
// docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 2, 3.3).

/** Mã `vscode.ColorThemeKind` (giữ số để không phụ thuộc enum khi kiểm thử). */
export const COLOR_THEME_KIND = {
  Light: 1,
  Dark: 2,
  HighContrast: 3,
  HighContrastLight: 4
} as const;

/** Tiện ích mở rộng tối thiểu mà dịch vụ cần đọc. */
export type ExtensionLike = {
  id: string;
  extensionUri: vscode.Uri;
  packageJSON: unknown;
};

/** Môi trường IDE được trừu tượng hóa để kiểm thử độc lập. */
export type IconThemeEnvironment = {
  getIconThemeId(): string | null;
  getColorThemeKind(): number;
  getExtensions(): readonly ExtensionLike[];
  readFile(fsPath: string): Promise<string>;
  toFileUri(fsPath: string): vscode.Uri;
};

/** Hàm chuyển URI tệp trên đĩa sang chuỗi URI nội bộ Webview (`asWebviewUri`). */
export type ToWebviewUri = (uri: vscode.Uri) => string;

export function defaultIconThemeEnvironment(): IconThemeEnvironment {
  return {
    getIconThemeId: () => {
      const value = vscode.workspace.getConfiguration("workbench").get<string | null>("iconTheme");
      return typeof value === "string" && value.trim() !== "" ? value : null;
    },
    getColorThemeKind: () => vscode.window.activeColorTheme.kind,
    getExtensions: () => vscode.extensions.all,
    readFile: (fsPath) => fs.readFile(fsPath, "utf8"),
    toFileUri: (fsPath) => vscode.Uri.file(fsPath)
  };
}

// --- Cấu trúc nội bộ đã chuẩn hóa ---

type IconDefinition =
  | { type: "path"; fsPath: string }
  | { type: "glyph"; text: string; color?: string; fontSize?: string; fontId?: string };

type FontDefinition = {
  id: string;
  src: Array<{ fsPath: string; format: string }>;
  weight?: string;
  style?: string;
  size?: string;
};

type IconMaps = {
  file?: string;
  folder?: string;
  folderExpanded?: string;
  fileNames: Map<string, string>;
  fileExtensions: Map<string, string>;
  folderNames: Map<string, string>;
  folderNamesExpanded: Map<string, string>;
  languageIds: Map<string, string>;
};

type LoadedTheme = {
  themeId: string;
  extensionRoot: string;
  definitions: Map<string, IconDefinition>;
  fonts: FontDefinition[];
  maps: IconMaps;
  languages: LanguageIdIndex;
};

/** Chỉ mục mã ngôn ngữ của IDE (từ `contributes.languages`). */
export type LanguageIdIndex = {
  byFileName: Map<string, string>;
  byExtension: Map<string, string>;
};

type ThemeContribution = {
  extension: ExtensionLike;
  jsonPath: string;
};

const MAP_KEYS = [
  "fileNames",
  "fileExtensions",
  "folderNames",
  "folderNamesExpanded",
  "languageIds"
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Đường dẫn đích có nằm trong thư mục gốc (không leo thang ra ngoài) hay không. */
function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Giải mã chuỗi `fontCharacter` (ví dụ `\E001`) sang ký tự Unicode thực tế. */
export function decodeFontCharacter(value: string): string {
  return value.replace(/\\([0-9a-fA-F]{1,6})/g, (_m, hex: string) => {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Lập chỉ mục mã ngôn ngữ từ `contributes.languages` của mọi tiện ích (không đọc đĩa). */
export function buildLanguageIdIndex(extensions: readonly ExtensionLike[]): LanguageIdIndex {
  const byFileName = new Map<string, string>();
  const byExtension = new Map<string, string>();
  for (const ext of extensions) {
    const contributes = isRecord(ext.packageJSON) ? ext.packageJSON["contributes"] : undefined;
    const languages = isRecord(contributes) ? contributes["languages"] : undefined;
    if (!Array.isArray(languages)) {
      continue;
    }
    for (const lang of languages) {
      if (!isRecord(lang)) {
        continue;
      }
      const id = asString(lang["id"]);
      if (id === undefined) {
        continue;
      }
      const filenames = lang["filenames"];
      if (Array.isArray(filenames)) {
        for (const name of filenames) {
          if (typeof name === "string" && name !== "" && !byFileName.has(name.toLowerCase())) {
            byFileName.set(name.toLowerCase(), id);
          }
        }
      }
      const exts = lang["extensions"];
      if (Array.isArray(exts)) {
        for (const e of exts) {
          if (typeof e !== "string") {
            continue;
          }
          const key = e.replace(/^\./, "").toLowerCase();
          if (key !== "" && !byExtension.has(key)) {
            byExtension.set(key, id);
          }
        }
      }
    }
  }
  return { byFileName, byExtension };
}

/** Các hậu tố đuôi tệp từ dài nhất tới ngắn nhất (`a.test.tsx` → `test.tsx`, `tsx`). */
export function extensionCandidates(fileName: string): string[] {
  const result: string[] = [];
  for (let i = fileName.indexOf("."); i >= 0; i = fileName.indexOf(".", i + 1)) {
    const suffix = fileName.slice(i + 1);
    if (suffix !== "") {
      result.push(suffix);
    }
  }
  return result;
}

function emptyMaps(): IconMaps {
  return {
    fileNames: new Map(),
    fileExtensions: new Map(),
    folderNames: new Map(),
    folderNamesExpanded: new Map(),
    languageIds: new Map()
  };
}

/** Xếp chồng một lớp ánh xạ (gốc, `light` hoặc `highContrast`) lên bảng tra cứu. */
function overlayMaps(maps: IconMaps, layer: unknown): void {
  if (!isRecord(layer)) {
    return;
  }
  const file = asString(layer["file"]);
  if (file !== undefined) {
    maps.file = file;
  }
  const folder = asString(layer["folder"]);
  if (folder !== undefined) {
    maps.folder = folder;
  }
  const folderExpanded = asString(layer["folderExpanded"]);
  if (folderExpanded !== undefined) {
    maps.folderExpanded = folderExpanded;
  }
  for (const key of MAP_KEYS) {
    const table = layer[key];
    if (!isRecord(table)) {
      continue;
    }
    for (const [name, defId] of Object.entries(table)) {
      if (typeof defId === "string" && name !== "") {
        maps[key].set(name.toLowerCase(), defId);
      }
    }
  }
}

/** Hợp nhất các nhánh màu theo `ColorThemeKind` hiện hành. */
export function mergeColorVariants(manifest: Record<string, unknown>, kind: number): IconMaps {
  const maps = emptyMaps();
  overlayMaps(maps, manifest);
  if (kind === COLOR_THEME_KIND.Light) {
    overlayMaps(maps, manifest["light"]);
  } else if (kind === COLOR_THEME_KIND.HighContrast) {
    overlayMaps(maps, manifest["highContrast"]);
  } else if (kind === COLOR_THEME_KIND.HighContrastLight) {
    overlayMaps(maps, manifest["light"]);
    overlayMaps(maps, manifest["highContrast"]);
  }
  return maps;
}

function inferFontFormat(fsPath: string): string {
  const ext = path.extname(fsPath).toLowerCase();
  switch (ext) {
    case ".woff2":
      return "woff2";
    case ".woff":
      return "woff";
    case ".otf":
      return "opentype";
    default:
      return "truetype";
  }
}

/** Giải đường dẫn tương đối (tính từ thư mục chứa tệp JSON) và chặn leo thang thư mục. */
function resolveThemePath(themeDir: string, extensionRoot: string, rel: string): string | null {
  if (rel.includes("://") || rel.includes("\0")) {
    return null;
  }
  const abs = path.resolve(themeDir, rel);
  return isInside(extensionRoot, abs) ? abs : null;
}

export function parseThemeManifest(
  manifest: Record<string, unknown>,
  themeDir: string,
  extensionRoot: string
): { definitions: Map<string, IconDefinition>; fonts: FontDefinition[] } {
  const fonts: FontDefinition[] = [];
  const rawFonts = manifest["fonts"];
  if (Array.isArray(rawFonts)) {
    for (const f of rawFonts) {
      if (!isRecord(f)) {
        continue;
      }
      const id = asString(f["id"]);
      if (id === undefined || !Array.isArray(f["src"])) {
        continue;
      }
      const src: FontDefinition["src"] = [];
      for (const s of f["src"]) {
        if (!isRecord(s)) {
          continue;
        }
        const rel = asString(s["path"]);
        const abs = rel === undefined ? null : resolveThemePath(themeDir, extensionRoot, rel);
        if (abs !== null) {
          src.push({ fsPath: abs, format: asString(s["format"]) ?? inferFontFormat(abs) });
        }
      }
      if (src.length > 0) {
        const font: FontDefinition = { id, src };
        const weight = asString(f["weight"]);
        const style = asString(f["style"]);
        const size = asString(f["size"]);
        if (weight !== undefined) {
          font.weight = weight;
        }
        if (style !== undefined) {
          font.style = style;
        }
        if (size !== undefined) {
          font.size = size;
        }
        fonts.push(font);
      }
    }
  }

  const definitions = new Map<string, IconDefinition>();
  const rawDefs = manifest["iconDefinitions"];
  if (isRecord(rawDefs)) {
    for (const [defId, def] of Object.entries(rawDefs)) {
      if (!isRecord(def)) {
        continue;
      }
      const iconPath = asString(def["iconPath"]);
      if (iconPath !== undefined) {
        const abs = resolveThemePath(themeDir, extensionRoot, iconPath);
        if (abs !== null) {
          definitions.set(defId, { type: "path", fsPath: abs });
        }
        continue;
      }
      const fontCharacter = asString(def["fontCharacter"]);
      if (fontCharacter !== undefined) {
        const glyph: IconDefinition = { type: "glyph", text: decodeFontCharacter(fontCharacter) };
        const color = asString(def["fontColor"]);
        const fontSize = asString(def["fontSize"]);
        const fontId = asString(def["fontId"]);
        if (color !== undefined) {
          glyph.color = color;
        }
        if (fontSize !== undefined) {
          glyph.fontSize = fontSize;
        }
        if (fontId !== undefined) {
          glyph.fontId = fontId;
        }
        definitions.set(defId, glyph);
      }
    }
  }
  return { definitions, fonts };
}

/** Tên họ phông chữ gắn hậu tố phiên bản để tránh xung đột bộ đệm khi đổi theme. */
function fontFamilyName(fontId: string, version: number): string {
  return `ngg-icon-${fontId.replace(/[^a-zA-Z0-9_-]/g, "_")}-v${version}`;
}

const DISABLED_META = (version: number): IconThemeMeta => ({ themeId: null, version, fonts: [] });

export class IconThemeService {
  private version = 1;
  private loading: Promise<LoadedTheme | null> | null = null;

  constructor(private readonly env: IconThemeEnvironment = defaultIconThemeEnvironment()) {}

  /** Số phiên bản hiện hành (tăng sau mỗi lần `invalidate`). */
  get currentVersion(): number {
    return this.version;
  }

  /** Tìm đóng góp `contributes.iconThemes` trùng mã theme đang kích hoạt. */
  private findContribution(): ThemeContribution | null {
    const themeId = this.env.getIconThemeId();
    if (themeId === null) {
      return null;
    }
    for (const ext of this.env.getExtensions()) {
      const contributes = isRecord(ext.packageJSON) ? ext.packageJSON["contributes"] : undefined;
      const iconThemes = isRecord(contributes) ? contributes["iconThemes"] : undefined;
      if (!Array.isArray(iconThemes)) {
        continue;
      }
      for (const theme of iconThemes) {
        if (isRecord(theme) && theme["id"] === themeId) {
          const rel = asString(theme["path"]);
          if (rel === undefined) {
            return null;
          }
          const root = ext.extensionUri.fsPath;
          const jsonPath = path.resolve(root, rel);
          return isInside(root, jsonPath) ? { extension: ext, jsonPath } : null;
        }
      }
    }
    return null;
  }

  /** Thư mục gốc của tiện ích chứa Icon Theme đang kích hoạt (cấp `localResourceRoots`). */
  getActiveThemeExtensionUri(): vscode.Uri | undefined {
    try {
      return this.findContribution()?.extension.extensionUri;
    } catch {
      return undefined;
    }
  }

  private async loadTheme(): Promise<LoadedTheme | null> {
    const themeId = this.env.getIconThemeId();
    if (themeId === null) {
      return null;
    }
    const contribution = this.findContribution();
    if (contribution === null) {
      logger.warn(`Icon theme "${themeId}" was not found among installed extensions`);
      return null;
    }
    try {
      const raw = await this.env.readFile(contribution.jsonPath);
      const manifest = parseJsonc(raw);
      if (!isRecord(manifest)) {
        logger.warn(`Icon theme manifest is not an object: ${contribution.jsonPath}`);
        return null;
      }
      const extensionRoot = contribution.extension.extensionUri.fsPath;
      const { definitions, fonts } = parseThemeManifest(
        manifest,
        path.dirname(contribution.jsonPath),
        extensionRoot
      );
      return {
        themeId,
        extensionRoot,
        definitions,
        fonts,
        maps: mergeColorVariants(manifest, this.env.getColorThemeKind()),
        languages: buildLanguageIdIndex(this.env.getExtensions())
      };
    } catch (error) {
      logger.warn(`Unable to load icon theme "${themeId}": ${String(error)}`);
      return null;
    }
  }

  private getTheme(): Promise<LoadedTheme | null> {
    this.loading ??= this.loadTheme();
    return this.loading;
  }

  /** Xóa chỉ mục theme cũ, tăng phiên bản và trả về siêu dữ liệu theme mới. */
  async invalidate(toWebviewUri: ToWebviewUri): Promise<IconThemeMeta> {
    this.version++;
    this.loading = null;
    return this.getMeta(toWebviewUri);
  }

  async getMeta(toWebviewUri: ToWebviewUri): Promise<IconThemeMeta> {
    const theme = await this.getTheme();
    return theme === null ? DISABLED_META(this.version) : this.buildMeta(theme, toWebviewUri);
  }

  private buildMeta(theme: LoadedTheme, toWebviewUri: ToWebviewUri): IconThemeMeta {
    const fonts: IconThemeFontFace[] = theme.fonts.map((font) => {
      const face: IconThemeFontFace = {
        fontFamily: fontFamilyName(font.id, this.version),
        src: font.src.map((s) => ({
          uri: toWebviewUri(this.env.toFileUri(s.fsPath)),
          format: s.format
        }))
      };
      if (font.weight !== undefined) {
        face.weight = font.weight;
      }
      if (font.style !== undefined) {
        face.style = font.style;
      }
      if (font.size !== undefined) {
        face.size = font.size;
      }
      return face;
    });
    return { themeId: theme.themeId, version: this.version, fonts };
  }

  /** Phân giải một lô tên tệp/thư mục. Không bao giờ ném ngoại lệ ra ngoài. */
  async resolveBatch(
    params: IconResolveParams,
    toWebviewUri: ToWebviewUri
  ): Promise<IconResolveResult> {
    try {
      const theme = await this.getTheme();
      if (theme === null) {
        return { theme: DISABLED_META(this.version), files: {}, folders: {} };
      }
      const compile = (defId: string | undefined): ResolvedIcon | null =>
        this.compileDefinition(theme, defId, toWebviewUri);

      const files: Record<string, ResolvedIcon | null> = {};
      for (const name of params.files) {
        const key = toIconKey(name);
        if (key !== null && !(key in files)) {
          files[key] = compile(resolveFileDefinition(theme, key));
        }
      }
      const folders: Record<string, ResolvedFolderIcon> = {};
      for (const name of params.folders) {
        const key = toIconKey(name);
        if (key !== null && !(key in folders)) {
          const { closed, open } = resolveFolderDefinitions(theme.maps, key);
          folders[key] = { closed: compile(closed), open: compile(open) };
        }
      }
      return { theme: this.buildMeta(theme, toWebviewUri), files, folders };
    } catch (error) {
      logger.warn(`Icon resolution failed: ${String(error)}`);
      return { theme: DISABLED_META(this.version), files: {}, folders: {} };
    }
  }

  private compileDefinition(
    theme: LoadedTheme,
    defId: string | undefined,
    toWebviewUri: ToWebviewUri
  ): ResolvedIcon | null {
    if (defId === undefined) {
      return null;
    }
    const def = theme.definitions.get(defId);
    if (def === undefined) {
      return null;
    }
    if (def.type === "path") {
      return { kind: "uri", uri: toWebviewUri(this.env.toFileUri(def.fsPath)) };
    }
    const font =
      def.fontId !== undefined ? theme.fonts.find((f) => f.id === def.fontId) : theme.fonts[0];
    if (font === undefined) {
      return null;
    }
    const glyph: ResolvedIcon = {
      kind: "glyph",
      text: def.text,
      fontFamily: fontFamilyName(font.id, this.version)
    };
    if (def.color !== undefined) {
      glyph.color = def.color;
    }
    const fontSize = def.fontSize ?? font.size;
    if (fontSize !== undefined) {
      glyph.fontSize = fontSize;
    }
    return glyph;
  }
}

/** Phân giải tệp theo 4 cấp: fileNames → fileExtensions → languageIds → file. */
export function resolveFileDefinition(
  theme: { maps: IconMaps; languages: LanguageIdIndex },
  key: string
): string | undefined {
  const { maps, languages } = theme;
  const byName = maps.fileNames.get(key);
  if (byName !== undefined) {
    return byName;
  }
  const candidates = extensionCandidates(key);
  for (const ext of candidates) {
    const byExt = maps.fileExtensions.get(ext);
    if (byExt !== undefined) {
      return byExt;
    }
  }
  const languageCandidates: string[] = [];
  const langByName = languages.byFileName.get(key);
  if (langByName !== undefined) {
    languageCandidates.push(langByName);
  }
  for (const ext of candidates) {
    const lang = languages.byExtension.get(ext);
    if (lang !== undefined) {
      languageCandidates.push(lang);
    }
  }
  for (const lang of languageCandidates) {
    const byLang = maps.languageIds.get(lang.toLowerCase());
    if (byLang !== undefined) {
      return byLang;
    }
  }
  return maps.file;
}

/** Phân giải kép thư mục: đóng (folderNames → folder) và mở (folderNamesExpanded → ...). */
export function resolveFolderDefinitions(
  maps: IconMaps,
  key: string
): { closed: string | undefined; open: string | undefined } {
  const closedByName = maps.folderNames.get(key);
  const closed = closedByName ?? maps.folder;
  const open =
    maps.folderNamesExpanded.get(key) ?? closedByName ?? maps.folderExpanded ?? maps.folder;
  return { closed, open };
}
