import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as vscode from "vscode";

import {
  COLOR_THEME_KIND,
  IconThemeService,
  decodeFontCharacter,
  extensionCandidates,
  type ExtensionLike,
  type IconThemeEnvironment
} from "@/extension/icons/icon-theme-service";
import { stripJsonc } from "@/extension/icons/jsonc";

const toUri = (fsPath: string) => ({ fsPath }) as unknown as vscode.Uri;
const toWebviewUri = (uri: vscode.Uri) => `webview://${uri.fsPath.replace(/\\/g, "/")}`;

let root: string;

function makeExtension(
  name: string,
  contributes: Record<string, unknown>,
  files: Record<string, string>
): ExtensionLike {
  const dir = path.join(root, name);
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  fs.mkdirSync(dir, { recursive: true });
  return { id: `test.${name}`, extensionUri: toUri(dir), packageJSON: { contributes } };
}

function makeEnv(
  extensions: ExtensionLike[],
  themeId: string | null,
  kind: number = COLOR_THEME_KIND.Dark
): IconThemeEnvironment & { kind: number; themeId: string | null } {
  const env = {
    kind,
    themeId,
    getIconThemeId: () => env.themeId,
    getColorThemeKind: () => env.kind,
    getExtensions: () => extensions,
    readFile: (fsPath: string) => fs.promises.readFile(fsPath, "utf8"),
    toFileUri: toUri
  };
  return env;
}

const MATERIAL_JSON = `{
  // Chú thích dòng đơn
  /* Chú thích
     khối nhiều dòng */
  "iconDefinitions": {
    "_file": { "iconPath": "./icons/file.svg" },
    "_ts": { "iconPath": "./icons/ts.svg" },
    "_test_ts": { "iconPath": "./icons/test-ts.svg" },
    "_json": { "iconPath": "./icons/json.svg" },
    "_npm": { "iconPath": "./icons/npm.svg" },
    "_fsharp": { "iconPath": "./icons/fsharp.svg" },
    "_folder": { "iconPath": "./icons/folder.svg" },
    "_folder_open": { "iconPath": "./icons/folder-open.svg" },
    "_src": { "iconPath": "./icons/src.svg" },
    "_src_open": { "iconPath": "./icons/src-open.svg" },
    "_docs": { "iconPath": "./icons/docs.svg" },
    "_ts_light": { "iconPath": "./icons/ts-light.svg" },
    "_evil": { "iconPath": "../../../etc/passwd" },
    "_url": { "iconPath": "https://example.com/x.svg" },
  },
  "file": "_file",
  "folder": "_folder",
  "folderExpanded": "_folder_open",
  "fileNames": { "Package.JSON": "_npm", "evil.txt": "_evil", "url.txt": "_url" },
  "fileExtensions": { "ts": "_ts", "test.tsx": "_test_ts", "tsx": "_ts", "json": "_json" },
  "folderNames": { "src": "_src", "docs": "_docs" },
  "folderNamesExpanded": { "src": "_src_open" },
  "languageIds": { "fsharp": "_fsharp" },
  "light": { "fileExtensions": { "ts": "_ts_light" } },
  "description": "a // b /* c */ string",
}`;

const SETI_JSON = `{
  "fonts": [{ "id": "seti", "src": [{ "path": "./seti.woff", "format": "woff" }], "size": "150%" }],
  "iconDefinitions": {
    "_default": { "fontCharacter": "\\\\E023", "fontColor": "#d4d7d6" },
    "_typescript": { "fontCharacter": "\\\\E0D6", "fontColor": "#519aba" }
  },
  "file": "_default",
  "languageIds": { "typescript": "_typescript" }
}`;

let material: ExtensionLike;
let seti: ExtensionLike;
let languages: ExtensionLike;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-icons-"));
  material = makeExtension(
    "material",
    { iconThemes: [{ id: "material-icon-theme", path: "./dist/material-icons.json" }] },
    { "dist/material-icons.json": MATERIAL_JSON }
  );
  seti = makeExtension(
    "seti",
    { iconThemes: [{ id: "vs-seti", path: "./icons/vs-seti-icon-theme.json" }] },
    { "icons/vs-seti-icon-theme.json": SETI_JSON }
  );
  languages = makeExtension(
    "languages",
    {
      languages: [
        { id: "fsharp", extensions: [".fs", ".fsx"] },
        { id: "typescript", extensions: [".ts"] },
        { id: "dockerfile", filenames: ["Dockerfile"] }
      ]
    },
    {}
  );
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function iconName(icon: unknown): string | null {
  if (icon === null || icon === undefined) {
    return null;
  }
  const uri = (icon as { uri?: string }).uri;
  return uri === undefined ? null : path.basename(uri);
}

describe("stripJsonc", () => {
  it("removes comments and trailing commas but keeps strings intact", () => {
    const parsed = JSON.parse(stripJsonc(MATERIAL_JSON)) as Record<string, unknown>;
    expect(parsed["description"]).toBe("a // b /* c */ string");
    expect(parsed["file"]).toBe("_file");
  });
});

describe("helpers", () => {
  it("lists extension candidates from longest to shortest", () => {
    expect(extensionCandidates("app.test.tsx")).toEqual(["test.tsx", "tsx"]);
    expect(extensionCandidates(".gitignore")).toEqual(["gitignore"]);
    expect(extensionCandidates("dockerfile")).toEqual([]);
  });

  it("decodes font characters", () => {
    expect(decodeFontCharacter("\\E023")).toBe("\uE023");
  });
});

describe("IconThemeService — image theme", () => {
  const service = () =>
    new IconThemeService(makeEnv([material, languages, seti], "material-icon-theme"));

  it("follows the 4-level file precedence", async () => {
    const result = await service().resolveBatch(
      {
        files: ["package.json", "app.test.tsx", "main.ts", "Program.fs", "README.md", "x.json"],
        folders: []
      },
      toWebviewUri
    );
    expect(result.theme.themeId).toBe("material-icon-theme");
    expect(iconName(result.files["package.json"])).toBe("npm.svg");
    expect(iconName(result.files["app.test.tsx"])).toBe("test-ts.svg");
    expect(iconName(result.files["main.ts"])).toBe("ts.svg");
    expect(iconName(result.files["program.fs"])).toBe("fsharp.svg");
    expect(iconName(result.files["readme.md"])).toBe("file.svg");
    expect(iconName(result.files["x.json"])).toBe("json.svg");
    expect(result.files["main.ts"]).toMatchObject({ kind: "uri" });
    expect((result.files["main.ts"] as { uri: string }).uri.startsWith("webview://")).toBe(true);
  });

  it("resolves closed and open folder icons with fallbacks", async () => {
    const result = await service().resolveBatch(
      { files: [], folders: ["src", "Docs", "other"] },
      toWebviewUri
    );
    expect(iconName(result.folders["src"]!.closed)).toBe("src.svg");
    expect(iconName(result.folders["src"]!.open)).toBe("src-open.svg");
    // Không có folderNamesExpanded → dùng chung biểu tượng của folderNames.
    expect(iconName(result.folders["docs"]!.open)).toBe("docs.svg");
    expect(iconName(result.folders["other"]!.closed)).toBe("folder.svg");
    expect(iconName(result.folders["other"]!.open)).toBe("folder-open.svg");
  });

  it("drops icon paths escaping the extension folder or pointing to the network", async () => {
    const result = await service().resolveBatch(
      { files: ["evil.txt", "url.txt"], folders: [] },
      toWebviewUri
    );
    expect(result.files["evil.txt"]).toBeNull();
    expect(result.files["url.txt"]).toBeNull();
  });

  it("applies the light overrides in light colour themes", async () => {
    const light = new IconThemeService(
      makeEnv([material, languages], "material-icon-theme", COLOR_THEME_KIND.Light)
    );
    const result = await light.resolveBatch({ files: ["a.ts"], folders: [] }, toWebviewUri);
    expect(iconName(result.files["a.ts"])).toBe("ts-light.svg");
  });

  it("exposes the active theme extension root", () => {
    expect(service().getActiveThemeExtensionUri()?.fsPath).toBe(material.extensionUri.fsPath);
  });
});

describe("IconThemeService — font glyph theme", () => {
  it("decodes glyphs, colours and font faces", async () => {
    const service = new IconThemeService(makeEnv([seti, languages], "vs-seti"));
    const result = await service.resolveBatch(
      { files: ["index.ts", "unknown.zzz"], folders: [] },
      toWebviewUri
    );
    expect(result.files["index.ts"]).toMatchObject({
      kind: "glyph",
      text: "\uE0D6",
      color: "#519aba",
      fontSize: "150%"
    });
    expect(result.files["unknown.zzz"]).toMatchObject({ kind: "glyph", text: "\uE023" });
    expect(result.theme.fonts).toHaveLength(1);
    expect(result.theme.fonts[0]!.src[0]).toMatchObject({ format: "woff" });
    expect(result.theme.fonts[0]!.src[0]!.uri.endsWith("seti.woff")).toBe(true);
    expect((result.files["index.ts"] as { fontFamily: string }).fontFamily).toBe(
      result.theme.fonts[0]!.fontFamily
    );
  });
});

describe("IconThemeService — disabled and broken themes", () => {
  it("returns themeId null when icons are turned off", async () => {
    const service = new IconThemeService(makeEnv([material], null));
    const result = await service.resolveBatch({ files: ["a.ts"], folders: ["src"] }, toWebviewUri);
    expect(result.theme.themeId).toBeNull();
    expect(result.files).toEqual({});
    expect(service.getActiveThemeExtensionUri()).toBeUndefined();
  });

  it("degrades safely when the theme is missing", async () => {
    const service = new IconThemeService(makeEnv([material], "not-installed"));
    const result = await service.resolveBatch({ files: ["a.ts"], folders: [] }, toWebviewUri);
    expect(result.theme.themeId).toBeNull();
  });

  it("bumps the version and reloads on invalidate", async () => {
    const env = makeEnv([material, seti], "material-icon-theme");
    const service = new IconThemeService(env);
    const first = await service.getMeta(toWebviewUri);
    env.themeId = "vs-seti";
    const next = await service.invalidate(toWebviewUri);
    expect(next.version).toBe(first.version + 1);
    expect(next.themeId).toBe("vs-seti");
    expect(next.fonts[0]!.fontFamily).toContain(`-v${next.version}`);
  });
});
