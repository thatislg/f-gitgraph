import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { simpleGit, type SimpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  METADATA_BATCH_SIZE,
  chunkHashes,
  getCommitMetadata
} from "@/backend/queries/commitMetadata";

function git(args: string[], cwd: string): string {
  return cp
    .execFileSync("git", args, {
      cwd,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "T",
        GIT_AUTHOR_EMAIL: "t@t.com",
        GIT_COMMITTER_NAME: "T",
        GIT_COMMITTER_EMAIL: "t@t.com"
      }
    })
    .toString()
    .trim();
}

/** Khởi tạo kho SHA-256; trả về null nếu bản Git không hỗ trợ. */
function makeSha256Repo(): string | null {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-sha256-"));
  try {
    git(["init", "-q", "--object-format=sha256"], dir);
  } catch {
    fs.rmSync(dir, { recursive: true, force: true });
    return null;
  }
  git(["symbolic-ref", "HEAD", "refs/heads/main"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);
  return dir;
}

describe("chunkHashes", () => {
  it("splits into batches of at most the batch size", () => {
    const hashes = Array.from({ length: 320 }, (_, i) => i.toString(16).padStart(64, "0"));
    const batches = chunkHashes(hashes, METADATA_BATCH_SIZE);
    expect(METADATA_BATCH_SIZE).toBe(150);
    expect(batches.map((b) => b.length)).toEqual([150, 150, 20]);
    expect(batches.flat()).toEqual(hashes);
  });
});

describe("getCommitMetadata batching", () => {
  it("filters '*' and empty hashes, batches git log calls and merges results", async () => {
    const hashes = Array.from({ length: 165 }, (_, i) => i.toString(16).padStart(64, "0"));
    const calls: string[][] = [];
    const raw = vi.fn(async (args: string[]) => {
      if (args[0] === "show-ref") {
        return `${hashes[0]} refs/heads/main\n`;
      }
      calls.push(args);
      const batchHashes = args.slice(3, -1);
      return batchHashes
        .map((h) =>
          [h, "", "A", "a@a", "1", "subject", ""].join("XX7Nal-YARtTpjCikii9nJxER19D6diSyk-AWkPb")
        )
        .map((s) => s + "YY9Commit-ZBpUq8vT7wL2kM4nE3xR1d-S5hJa")
        .join("\n");
    });
    const gitMock = { raw } as unknown as SimpleGit;

    const result = await getCommitMetadata(gitMock, ["*", "", ...hashes], "Commit Date", true);

    expect(calls).toHaveLength(2);
    for (const args of calls) {
      expect(args[0]).toBe("log");
      expect(args[1]).toBe("--no-walk");
      expect(args.at(-1)).toBe("--");
      expect(args).not.toContain("*");
    }
    expect(calls[0]!.length - 4).toBe(150);
    expect(calls[1]!.length - 4).toBe(15);
    expect(result.size).toBe(165);
    expect(result.get(hashes[0]!)?.refs.map((r) => r.name)).toEqual(["main"]);
  });

  it("returns an empty map without calling git when only '*' is requested", async () => {
    const raw = vi.fn();
    const result = await getCommitMetadata(
      { raw } as unknown as SimpleGit,
      ["*"],
      "Commit Date",
      true
    );
    expect(result.size).toBe(0);
    expect(raw).not.toHaveBeenCalled();
  });
});

describe("getCommitMetadata on a real SHA-256 repository", () => {
  let dir: string | null = null;
  let hashes: string[] = [];

  beforeAll(() => {
    dir = makeSha256Repo();
    if (dir === null) {
      return;
    }
    fs.writeFileSync(path.join(dir, "f.txt"), "one\n");
    git(["add", "."], dir);
    git(["commit", "-q", "-m", "first", "-m", "line 1\nline 2"], dir);
    git(["tag", "v1"], dir);
    for (let i = 0; i < 160; i++) {
      git(["commit", "-q", "--allow-empty", "-m", `c${i}`], dir);
    }
    hashes = git(["rev-list", "HEAD"], dir).split("\n");
  }, 120_000);

  afterAll(() => {
    if (dir !== null) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads 64-character hashes, messages and refs across batches", async () => {
    if (dir === null) {
      return; // Git quá cũ: bỏ qua an toàn.
    }
    expect(hashes).toHaveLength(161);
    expect(hashes.every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);

    const g = simpleGit({ baseDir: dir, trimmed: false });
    const result = await getCommitMetadata(g, ["*", ...hashes], "Commit Date", true);

    expect(result.size).toBe(161);
    const first = result.get(hashes.at(-1)!)!;
    expect(first.message).toBe("first");
    expect(first.body).toBe("line 1\nline 2");
    expect(first.parentHashes).toEqual([]);
    expect(first.refs.map((r) => `${r.type}:${r.name}`)).toContain("tag:v1");

    const head = result.get(hashes[0]!)!;
    expect(head.parentHashes).toEqual([hashes[1]]);
    expect(head.refs.map((r) => `${r.type}:${r.name}`)).toContain("head:main");
  });
});
