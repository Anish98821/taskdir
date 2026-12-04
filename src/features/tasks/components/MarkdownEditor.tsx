"use client";

import { useMemo, useRef, useState } from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  FileMentionPicker,
  type MentionRequest,
} from "@/features/tasks/components/FileMentionPicker";

const editorTheme = EditorView.theme({
  "&": { backgroundColor: "transparent", height: "100%" },
  ".cm-scroller": {
    fontFamily:
      "var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "13px",
  },
  ".cm-gutters": { backgroundColor: "transparent", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-content": { padding: "8px 0" },
});

function uriListToPaths(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => {
      if (line.startsWith("file://")) {
        try {
          return decodeURIComponent(new URL(line).pathname);
        } catch {
          return line;
        }
      }
      return line;
    });
}

function markdownLinks(paths: string[]): string {
  return paths.map((p) => `[${p}](${p})`).join("\n");
}

// A markdown link target that survives spaces and parentheses in filenames.
function linkTarget(name: string): string {
  return /[\s()<>]/.test(name) ? `<${name}>` : name;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

// Upload handler for files dragged in from the OS. Returns the names the
// files were saved under (which may differ from the originals on clashes).
export type DropFilesHandler = (files: File[]) => Promise<string[]>;

function fileDropExtension(onDropFiles: DropFilesHandler | undefined) {
  return EditorView.domEventHandlers({
    drop(event, view) {
      const dt = event.dataTransfer;
      if (!dt) return false;

      let paths: string[] = [];
      const uriList = dt.getData("text/uri-list");
      if (uriList) paths = uriListToPaths(uriList);

      const pos =
        view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
        view.state.selection.main.head;

      // Real files from the OS (no uri-list): store them in the task folder
      // and link them by their stored name.
      if (paths.length === 0 && dt.files && dt.files.length > 0 && onDropFiles) {
        event.preventDefault();
        const files = Array.from(dt.files);
        void onDropFiles(files).then((names) => {
          if (names.length === 0) return;
          const insert = names
            .map((n) => `${IMAGE_EXT.test(n) ? "!" : ""}[${n}](${linkTarget(n)})`)
            .join("\n");
          const at = Math.min(pos, view.state.doc.length);
          view.dispatch({
            changes: { from: at, to: at, insert },
            selection: { anchor: at + insert.length },
          });
        });
        return true;
      }

      if (paths.length === 0 && dt.files && dt.files.length > 0) {
        paths = Array.from(dt.files).map((f) => f.name);
      }

      if (paths.length === 0) return false;

      event.preventDefault();
      const insert = markdownLinks(paths);
      view.dispatch({
        changes: { from: pos, to: pos, insert },
        selection: { anchor: pos + insert.length },
      });
      return true;
    },
  });
}

const MENTION_TRIGGER = /(^|\s)#([\w./-]*)$/;

interface Props {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  lineNumbers?: boolean;
  editable?: boolean;
  height?: string;
  className?: string;
  // When set, files dropped from the OS are uploaded through it and linked.
  onDropFiles?: DropFilesHandler;
  // The task being edited: its own files lead the # picker.
  taskId?: string;
}

export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  lineNumbers = true,
  editable = true,
  height = "100%",
  className,
  onDropFiles,
  taskId,
}: Props) {
  const viewRef = useRef<EditorView | null>(null);
  // Pass a stable onDropFiles (useCallback): a new one reconfigures the editor.
  const dropExtension = useMemo(() => fileDropExtension(onDropFiles), [onDropFiles]);
  const [request, setRequest] = useState<MentionRequest | null>(null);

  const detectAndShow = (view: EditorView) => {
    const state = view.state;
    const head = state.selection.main.head;
    const lineStart = state.doc.lineAt(head).from;
    const before = state.sliceDoc(lineStart, head);
    const match = before.match(MENTION_TRIGGER);
    if (!match) {
      setRequest(null);
      return;
    }
    const hashIdx = lineStart + (match.index ?? 0) + match[1].length;
    const query = match[2];
    const coords = view.coordsAtPos(hashIdx);
    if (!coords) return;
    setRequest({
      query,
      anchor: { x: coords.left, y: coords.bottom },
      taskId,
      onSelect: (choice) => {
        // Task files link by bare name (resolved against the task folder in
        // the preview); images embed. Project files link by repo path.
        const insert =
          choice.source === "task"
            ? `${choice.image ? "!" : ""}[${choice.path}](${linkTarget(choice.path)})`
            : `[${choice.path}](${choice.path})`;
        viewRef.current?.dispatch({
          changes: { from: hashIdx, to: head, insert },
          selection: { anchor: hashIdx + insert.length },
        });
        viewRef.current?.focus();
      },
      onCancel: () => {
        viewRef.current?.focus();
      },
    });
  };

  const mentionWatcher = EditorView.updateListener.of((update) => {
    if (!update.docChanged && !update.selectionSet) return;
    detectAndShow(update.view);
  });

  return (
    <>
      <CodeMirror
        value={value}
        onChange={onChange}
        theme={oneDark}
        placeholder={placeholder}
        editable={editable}
        onCreateEditor={(view) => {
          viewRef.current = view;
        }}
        extensions={[
          markdown(),
          editorTheme,
          EditorView.lineWrapping,
          mentionWatcher,
          dropExtension,
        ]}
        basicSetup={{
          lineNumbers,
          foldGutter: false,
          highlightActiveLine: false,
          highlightActiveLineGutter: false,
          autocompletion: false,
        }}
        height={height}
        className={className}
      />
      <FileMentionPicker request={request} setRequest={setRequest} />
    </>
  );
}
