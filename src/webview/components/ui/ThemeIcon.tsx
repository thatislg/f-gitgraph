import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";

import type { ResolvedIcon } from "@/types";
import { Icon } from "@/webview/components/ui/Icons";
import { getFileIcon, getFolderIcon } from "@/webview/lib/stores/icon-theme.store";

/**
 * Biểu tượng tệp/thư mục đồng bộ từ File Icon Theme của IDE, đặt trong hộp cố định
 * 16×16px (không xô lệch dòng). Ảnh SVG/PNG của theme kết xuất qua `<img>` độc lập để cô
 * lập không gian định danh SVG; theme phông chữ kết xuất ký tự glyph; còn lại dùng SVG
 * đơn sắc dự phòng.
 * Tham khảo thiết kế:
 * docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 4.1, 4.3, 5.2).
 */

const BOX_CLASS = "inline-flex size-4 shrink-0 items-center justify-center";
const FALLBACK_CLASS = "size-3.25 fill-fg opacity-65";

function joinClass(...parts: Array<string | undefined | false>): string {
  return parts.filter(Boolean).join(" ");
}

export function FallbackFileIcon() {
  return (
    <Icon class={FALLBACK_CLASS} viewBox="0 0 30 30" data-icon-fallback="file">
      <path d="M24.707,8.793l-6.5-6.5C18.019,2.105,17.765,2,17.5,2H7C5.895,2,5,2.895,5,4v22c0,1.105,0.895,2,2,2h16c1.105,0,2-0.895,2-2 V9.5C25,9.235,24.895,8.981,24.707,8.793z M18,10c-0.552,0-1-0.448-1-1V3.904L23.096,10H18z" />
    </Icon>
  );
}

export function FallbackFolderIcon({ open }: { open: boolean }) {
  if (open) {
    return (
      <Icon class={FALLBACK_CLASS} viewBox="0 0 30 30" data-icon-fallback="folder-open">
        <path d="M 5 4 C 3.895 4 3 4.895 3 6 L 3 9 L 3 11 L 22 11 L 27 11 L 27 8 C 27 6.895 26.105 6 25 6 L 12.199219 6 L 11.582031 4.9707031 C 11.221031 4.3687031 10.570187 4 9.8671875 4 L 5 4 z M 2.5019531 13 C 1.4929531 13 0.77040625 13.977406 1.0664062 14.941406 L 4.0351562 24.587891 C 4.2941563 25.426891 5.0692656 26 5.9472656 26 L 15 26 L 24.052734 26 C 24.930734 26 25.705844 25.426891 25.964844 24.587891 L 28.933594 14.941406 C 29.229594 13.977406 28.507047 13 27.498047 13 L 15 13 L 2.5019531 13 z" />
      </Icon>
    );
  }
  return (
    <Icon class={FALLBACK_CLASS} viewBox="0 0 30 30" data-icon-fallback="folder">
      <path d="M 4 3 C 2.895 3 2 3.895 2 5 L 2 8 L 13 8 L 28 8 L 28 7 C 28 5.895 27.105 5 26 5 L 11.199219 5 L 10.582031 3.9707031 C 10.221031 3.3687031 9.5701875 3 8.8671875 3 L 4 3 z M 3 10 C 2.448 10 2 10.448 2 11 L 2 23 C 2 24.105 2.895 25 4 25 L 26 25 C 27.105 25 28 24.105 28 23 L 28 11 C 28 10.448 27.552 10 27 10 L 3 10 z" />
    </Icon>
  );
}

type ResolvedIconViewProps = {
  icon: ResolvedIcon | null | undefined;
  dimmed: boolean;
  fallback: () => JSX.Element;
  className: string | undefined;
};

function ResolvedIconView({ icon, dimmed, fallback, className }: ResolvedIconViewProps) {
  const uri = icon?.kind === "uri" ? icon.uri : undefined;
  const [failedUri, setFailedUri] = useState<string | undefined>(undefined);

  // Đổi sang ảnh khác (đổi theme) thì cho phép thử nạp lại.
  useEffect(() => {
    if (failedUri !== undefined && failedUri !== uri) {
      setFailedUri(undefined);
    }
  }, [uri, failedUri]);

  const opacityClass = dimmed ? "opacity-65" : "opacity-100";

  if (icon?.kind === "uri" && failedUri !== icon.uri) {
    return (
      <span class={joinClass(BOX_CLASS, className)} aria-hidden="true" data-theme-icon="uri">
        <img
          src={icon.uri}
          alt=""
          width={16}
          height={16}
          draggable={false}
          aria-hidden="true"
          class={joinClass("size-4", opacityClass)}
          onError={() => setFailedUri(icon.uri)}
        />
      </span>
    );
  }

  if (icon?.kind === "glyph") {
    return (
      <span
        class={joinClass(
          BOX_CLASS,
          "overflow-hidden leading-4 select-none",
          opacityClass,
          className
        )}
        aria-hidden="true"
        data-theme-icon="glyph"
        style={{
          fontFamily: `"${icon.fontFamily}"`,
          color: icon.color,
          fontSize: icon.fontSize ?? "14px"
        }}
      >
        {icon.text}
      </span>
    );
  }

  return (
    <span class={joinClass(BOX_CLASS, className)} aria-hidden="true" data-theme-icon="fallback">
      {fallback()}
    </span>
  );
}

export type ThemeFileIconProps = {
  /** Tên tệp hoặc đường dẫn tệp. */
  fileName: string;
  /** Tệp mang trạng thái xóa (`D`): giảm độ mờ về 65%. */
  deleted?: boolean;
  class?: string;
};

export function ThemeFileIcon({ fileName, deleted = false, class: className }: ThemeFileIconProps) {
  const icon = getFileIcon(fileName);
  return (
    <ResolvedIconView
      icon={icon}
      dimmed={deleted}
      fallback={() => <FallbackFileIcon />}
      className={className}
    />
  );
}

export type ThemeFolderIconProps = {
  folderName: string;
  open: boolean;
  class?: string;
};

export function ThemeFolderIcon({ folderName, open, class: className }: ThemeFolderIconProps) {
  const icon = getFolderIcon(folderName, open);
  return (
    <ResolvedIconView
      icon={icon}
      dimmed={false}
      fallback={() => <FallbackFolderIcon open={open} />}
      className={className}
    />
  );
}
