export type FsHandler = (uri: { fsPath: string }) => void;

export type MockFileSystemWatcher = {
  onDidCreate: (fn: FsHandler) => { dispose: () => void };
  onDidChange: (fn: FsHandler) => { dispose: () => void };
  onDidDelete: (fn: FsHandler) => { dispose: () => void };
  dispose: () => void;
  /** Tiện ích cho test: bắn sự kiện giả lập vào handler đã đăng ký. */
  _fire: (event: "create" | "change" | "del", fsPath: string) => void;
};

/** Danh sách watcher đã tạo để test có thể kích hoạt sự kiện tệp giả lập. */
export const createdWatchers: MockFileSystemWatcher[] = [];

type Listener<T> = (event: T) => void;

/** Bộ phát sự kiện tối giản cho các sự kiện IDE giả lập. */
function createEmitter<T>() {
  const listeners = new Set<Listener<T>>();
  const event = (fn: Listener<T>) => {
    listeners.add(fn);
    return { dispose: () => listeners.delete(fn) };
  };
  return { event, fire: (e: T) => listeners.forEach((fn) => fn(e)), listeners };
}

/** Sự kiện đổi cấu hình: test gọi `_fireConfigurationChange(["workbench.iconTheme"])`. */
export const configurationChange = createEmitter<{
  affectsConfiguration: (section: string) => boolean;
}>();
export function _fireConfigurationChange(sections: string[]): void {
  configurationChange.fire({
    affectsConfiguration: (section: string) => sections.includes(section)
  });
}
export const colorThemeChange = createEmitter<unknown>();
export const extensionsChange = createEmitter<void>();

export const workspace = {
  getConfiguration: () => ({ get: (_key: string, def: unknown) => def }),
  workspaceFolders: undefined,
  createFileSystemWatcher: () => {
    const handlers: Partial<Record<"create" | "change" | "del", FsHandler>> = {};
    const watcher: MockFileSystemWatcher = {
      onDidCreate: (fn) => {
        handlers.create = fn;
        return { dispose: () => {} };
      },
      onDidChange: (fn) => {
        handlers.change = fn;
        return { dispose: () => {} };
      },
      onDidDelete: (fn) => {
        handlers.del = fn;
        return { dispose: () => {} };
      },
      dispose: () => {},
      _fire: (event, fsPath) => handlers[event]?.({ fsPath })
    };
    createdWatchers.push(watcher);
    return watcher;
  },
  onDidChangeWorkspaceFolders: () => ({ dispose: () => {} }),
  onDidChangeConfiguration: configurationChange.event
};

export class RelativePattern {
  constructor(
    public base: string,
    public pattern: string
  ) {}
}

export const Uri = {
  file: (p: string) => ({ fsPath: p }),
  joinPath: (...parts: string[]) => parts.join("/")
};

export class Disposable {
  constructor(private readonly callback?: () => void) {}
  dispose() {
    this.callback?.();
  }
}

export const commands = {
  registerCommand: () => ({ dispose: () => {} })
};

export enum ColorThemeKind {
  Light = 1,
  Dark = 2,
  HighContrast = 3,
  HighContrastLight = 4
}

export const window = {
  showErrorMessage: () => Promise.resolve(undefined),
  createOutputChannel: () => ({}),
  activeColorTheme: { kind: ColorThemeKind.Dark as ColorThemeKind },
  onDidChangeActiveColorTheme: colorThemeChange.event
};

export const extensions = {
  all: [] as unknown[],
  onDidChange: extensionsChange.event
};
