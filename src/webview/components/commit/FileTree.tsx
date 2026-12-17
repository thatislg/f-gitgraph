import { useState } from "preact/hooks";

import type { GitFileChange } from "@/types";
import { ThemeFileIcon, ThemeFolderIcon } from "@/webview/components/ui/ThemeIcon";
import { viewDiff } from "@/webview/lib/actions";
import type { FileTreeNode } from "@/webview/utils/fileTree";

const ICON_CLASS = "mr-2";
const ENTRY_CLASS = "flex w-full items-center overflow-hidden text-left whitespace-nowrap";

const FILE_COLOUR: Record<GitFileChange["type"], string> = {
  A: "text-git-added",
  D: "text-git-deleted",
  M: "text-git-modified",
  R: "text-git-modified"
};

/** Lines added and removed, which git only counts for a text file. */
function FileAddDel({ file }: { file: GitFileChange }) {
  if (file.additions === null || file.deletions === null) {
    return null;
  }

  const additions = file.additions;
  const deletions = file.deletions;

  return (
    <span class="ml-2 text-fg">
      (
      <span
        class="cursor-help px-0.75 text-git-added"
        title={(additions === 1
          ? window.l10n.tooltipAddition
          : window.l10n.tooltipAdditions
        ).replace("{0}", String(additions))}
      >
        +{additions}
      </span>
      |
      <span
        class="cursor-help px-0.75 text-git-deleted"
        title={(deletions === 1
          ? window.l10n.tooltipDeletion
          : window.l10n.tooltipDeletions
        ).replace("{0}", String(deletions))}
      >
        -{deletions}
      </span>
      )
    </span>
  );
}

function FileEntry({
  name,
  file,
  commitHash
}: {
  name: string;
  file: GitFileChange;
  commitHash: string;
}) {
  const binary = file.additions === null || file.deletions === null;
  const showAddDel = file.type !== "A" && file.type !== "D";

  return (
    <button
      type="button"
      class={`${ENTRY_CLASS} ${FILE_COLOUR[file.type]} ${binary ? "cursor-default" : "cursor-pointer"}`}
      title={binary ? window.l10n.tooltipBinaryFile : undefined}
      disabled={binary}
      onClick={() => viewDiff(commitHash, file)}
    >
      <ThemeFileIcon
        fileName={file.newFilePath || file.oldFilePath || name}
        deleted={file.type === "D"}
        class={ICON_CLASS}
      />
      <span class="truncate">{name}</span>
      {file.type === "R" && (
        <span
          class="ml-2 cursor-help text-fg"
          title={window.l10n.tooltipRenamedTo
            .replace("{0}", file.oldFilePath)
            .replace("{1}", file.newFilePath)}
        >
          R
        </span>
      )}
      {showAddDel && <FileAddDel file={file} />}
    </button>
  );
}

type TreeProps = {
  nodes: Array<FileTreeNode>;
  commitHash: string;
  closed: ReadonlySet<string>;
  onToggle: (path: string) => void;
  root?: boolean;
};

function Tree({ nodes, commitHash, closed, onToggle, root = false }: TreeProps) {
  return (
    <ul class={`list-none ${root ? "pl-2.5" : "pl-7.5"}`}>
      {nodes.map((node) => {
        if (node.type === "file") {
          return (
            <li key={node.file.newFilePath} class="mt-1 overflow-hidden">
              <FileEntry name={node.name} file={node.file} commitHash={commitHash} />
            </li>
          );
        }

        const open = !closed.has(node.path);

        return (
          <li key={node.path} class="mt-1 overflow-hidden">
            <button
              type="button"
              class={`${ENTRY_CLASS} cursor-pointer`}
              aria-expanded={open}
              onClick={() => onToggle(node.path)}
            >
              <ThemeFolderIcon folderName={node.name} open={open} class={ICON_CLASS} />
              <span class="truncate">{node.name}</span>
            </button>
            {open && (
              <Tree
                nodes={node.children}
                commitHash={commitHash}
                closed={closed}
                onToggle={onToggle}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The files a commit changed, as a folder tree. Folders open by default. */
export type FileTreeMode = "tree" | "list";

/** Flatten a folder tree back into an ordered list of files, folders-first order lost. */
function flattenFiles(nodes: Array<FileTreeNode>): Array<{ name: string; file: GitFileChange }> {
  const result: Array<{ name: string; file: GitFileChange }> = [];
  for (const node of nodes) {
    if (node.type === "file") {
      result.push({ name: node.name, file: node.file });
    } else {
      result.push(...flattenFiles(node.children));
    }
  }
  return result;
}

export function FileTree({
  nodes,
  commitHash,
  mode = "tree"
}: {
  nodes: Array<FileTreeNode>;
  commitHash: string;
  mode?: FileTreeMode;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());

  function toggle(path: string) {
    setClosed((current) => {
      const next = new Set(current);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });
  }

  if (mode === "list") {
    const files = flattenFiles(nodes);
    return (
      <ul class="list-none pl-2.5">
        {files.map(({ name, file }) => (
          <li key={file.newFilePath} class="mt-1 overflow-hidden">
            <FileEntry name={name} file={file} commitHash={commitHash} />
          </li>
        ))}
      </ul>
    );
  }

  return <Tree nodes={nodes} commitHash={commitHash} closed={closed} onToggle={toggle} root />;
}
