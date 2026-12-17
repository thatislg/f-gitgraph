// Từ điển kiểu dữ liệu biểu tượng tệp/thư mục từ File Icon Theme của IDE, dùng chung cho
// Webview và Extension Host (không phụ thuộc Node.js hay `vscode`).
// Tham khảo thiết kế:
// docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 3.1).

/** Một nguồn tệp phông chữ đã chuyển sang URI nội bộ Webview. */
export type IconFontSource = {
  uri: string;
  /** Định dạng CSS: `woff2`, `woff`, `truetype`, `opentype`. */
  format: string;
};

/** Họ phông chữ biểu tượng cần đăng ký động vào tài liệu Webview. */
export type IconThemeFontFace = {
  fontFamily: string;
  src: IconFontSource[];
  weight?: string;
  style?: string;
  size?: string;
};

/** Biểu tượng ảnh/vector, kết xuất qua thẻ `<img>` độc lập trỏ tới `asWebviewUri`. */
export type ResolvedUriIcon = {
  kind: "uri";
  uri: string;
};

/** Biểu tượng ký tự phông chữ (ví dụ bộ Seti). */
export type ResolvedGlyphIcon = {
  kind: "glyph";
  text: string;
  fontFamily: string;
  color?: string;
  fontSize?: string;
};

export type ResolvedIcon = ResolvedUriIcon | ResolvedGlyphIcon;

/** Cặp biểu tượng cho hai trạng thái đóng và mở của cùng một tên thư mục. */
export type ResolvedFolderIcon = {
  closed: ResolvedIcon | null;
  open: ResolvedIcon | null;
};

/** Siêu dữ liệu phiên bản hiện hành của hệ thống Icon Theme. */
export type IconThemeMeta = {
  /** `null` khi người dùng tắt biểu tượng trong IDE (hoặc theme không dùng được). */
  themeId: string | null;
  /** Tăng đơn điệu mỗi khi đổi theme hoặc chế độ màu. */
  version: number;
  fonts: IconThemeFontFace[];
};

export type IconResolveParams = {
  files: string[];
  folders: string[];
};

export type IconResolveResult = {
  theme: IconThemeMeta;
  /** Khóa là tên tệp cơ sở chữ thường. */
  files: Record<string, ResolvedIcon | null>;
  /** Khóa là tên thư mục chữ thường. */
  folders: Record<string, ResolvedFolderIcon>;
};

/** Độ dài tối đa của một tên tệp/thư mục được chấp nhận để tra cứu. */
export const ICON_KEY_MAX_LENGTH = 255;

/** Số tên tối đa mỗi mảng trong một lô `icons.resolve`. */
export const ICON_BATCH_LIMIT = 500;

/**
 * Chuẩn hóa một tên tệp/thư mục (hoặc đường dẫn) thành khóa tra cứu: lấy phần tên cơ sở
 * cuối cùng theo `/` hoặc `\`, cắt khoảng trắng, chuyển chữ thường. Trả `null` khi rỗng,
 * quá dài hoặc chứa ký tự NUL.
 */
export function toIconKey(name: string): string | null {
  if (typeof name !== "string" || name.includes("\0")) {
    return null;
  }
  const trimmed = name.trim().replace(/[\\/]+$/, "");
  const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = (lastSep >= 0 ? trimmed.slice(lastSep + 1) : trimmed).trim().toLowerCase();
  if (base === "" || base.length > ICON_KEY_MAX_LENGTH) {
    return null;
  }
  return base;
}
