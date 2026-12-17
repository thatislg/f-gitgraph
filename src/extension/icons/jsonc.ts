/**
 * Bóc tách JSON có chú thích (JSONC) của tệp đặc tả File Icon Theme: loại bỏ chú thích
 * dòng đơn, chú thích khối và dấu phẩy thừa trước `]`/`}`, giữ nguyên nội dung chuỗi.
 * Tham khảo thiết kế:
 * docs/02_design/phase3/12_IDE_File_Icon_Theme_Integration_Design.md (Mục 2.2).
 */
export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (ch === '"') {
      // Chép nguyên chuỗi, tôn trọng ký tự thoát.
      let j = i + 1;
      while (j < n) {
        const c = text[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === '"') {
          j++;
          break;
        }
        j++;
      }
      out += text.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  return removeTrailingCommas(out);
}

function removeTrailingCommas(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < n) {
        const c = text[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === '"') {
          j++;
          break;
        }
        j++;
      }
      out += text.slice(i, j);
      i = j;
      continue;
    }
    if (ch === ",") {
      let k = i + 1;
      while (k < n && /\s/.test(text[k]!)) {
        k++;
      }
      if (text[k] === "]" || text[k] === "}") {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** Giải mã JSONC; ném lỗi nếu cú pháp hỏng nặng. */
export function parseJsonc(text: string): unknown {
  // Bỏ BOM đầu tệp nếu có.
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return JSON.parse(stripJsonc(body));
}
