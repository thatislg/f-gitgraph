import { describe, expect, it } from "vitest";

import { GRAPH_LOAD_ERRORS, normalizeGraphLoadError } from "@/extension/sidecar/graph-error";

describe("normalizeGraphLoadError", () => {
  it("passes through normalized sentences embedded by the F# core", () => {
    const raw = `f-gitgraph-core (1): Lỗi thư viện C gốc (-1): ${GRAPH_LOAD_ERRORS.sha256RequiresNewerGit}.`;
    expect(normalizeGraphLoadError(new Error(raw))).toBe(GRAPH_LOAD_ERRORS.sha256RequiresNewerGit);
  });

  it("maps repository-not-found errors", () => {
    expect(
      normalizeGraphLoadError(new Error("f-gitgraph-core (1): Không tìm thấy kho Git tại '/x'."))
    ).toBe(GRAPH_LOAD_ERRORS.notRepository);
  });

  it("maps raw git stderr patterns", () => {
    expect(
      normalizeGraphLoadError("fatal: unknown repository extensions found: objectformat")
    ).toBe(GRAPH_LOAD_ERRORS.sha256RequiresNewerGit);
    expect(normalizeGraphLoadError("fatal: bad revision 'gone'")).toBe(
      GRAPH_LOAD_ERRORS.referenceMissing
    );
    expect(normalizeGraphLoadError(new Error("spawn git ENOENT"))).toBe(
      GRAPH_LOAD_ERRORS.gitNotExecutable
    );
  });

  it("falls back to the core engine message", () => {
    expect(normalizeGraphLoadError(new Error("sidecar chưa được khởi động"))).toBe(
      GRAPH_LOAD_ERRORS.coreEngineUnavailable
    );
  });
});
