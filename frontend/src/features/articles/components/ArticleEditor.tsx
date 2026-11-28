"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { ArticleImageNode } from "./ArticleImageNode";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

type ArticleEditorProps = {
  initialContent?: string;
  onChange: (html: string) => void;
};

export default function ArticleEditor({
  initialContent = "",
  onChange,
}: ArticleEditorProps) {
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const editor = useEditor({
    extensions: [StarterKit, ArticleImageNode],
    content: initialContent,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        "aria-label": "記事本文エディタ",
        class:
          "min-h-[360px] px-5 py-4 focus:outline-none " +
          "text-gray-800 leading-8 break-words " +
          "[&_h1]:text-3xl [&_h1]:font-bold " +
          "[&_h2]:text-2xl [&_h2]:font-bold " +
          "[&_h3]:text-xl [&_h3]:font-bold " +
          "[&_p]:my-3 " +
          "[&_ul]:list-disc [&_ul]:pl-6 " +
          "[&_ol]:list-decimal [&_ol]:pl-6 " +
          "[&_blockquote]:border-l-4 " +
          "[&_blockquote]:border-orange-400 " +
          "[&_blockquote]:pl-4 " +
          "[&_blockquote]:italic " +
          "[&_pre]:overflow-x-auto " +
          "[&_pre]:rounded-lg " +
          "[&_pre]:bg-gray-900 " +
          "[&_pre]:p-4 " +
          "[&_pre]:text-gray-100 " +
          "[&_code]:font-mono " +
          "[&_hr]:my-6 [&_hr]:border-gray-300 " +
          "[&_img]:my-4 [&_img]:max-w-full [&_img]:h-auto " +
          "[&_img]:rounded-lg",
      },
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML());
    },
  });

  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor?.isActive("bold") ?? false,
      italic: editor?.isActive("italic") ?? false,
      strike: editor?.isActive("strike") ?? false,
      inlineCode: editor?.isActive("code") ?? false,
      heading1: editor?.isActive("heading", { level: 1 }) ?? false,
      heading2: editor?.isActive("heading", { level: 2 }) ?? false,
      heading3: editor?.isActive("heading", { level: 3 }) ?? false,
      bulletList: editor?.isActive("bulletList") ?? false,
      orderedList: editor?.isActive("orderedList") ?? false,
      blockquote: editor?.isActive("blockquote") ?? false,
      codeBlock: editor?.isActive("codeBlock") ?? false,
      canUndo: editor?.can().undo() ?? false,
      canRedo: editor?.can().redo() ?? false,
    }),
  });

  if (!editor) {
    return (
      <div className="rounded-lg border border-gray-300 p-5 text-gray-500">
        エディタを準備しています...
      </div>
    );
  }

  const buttons = [
    {
      label: "H1",
      title: "大見出し",
      active: state?.heading1,
      action: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      label: "H2",
      title: "中見出し",
      active: state?.heading2,
      action: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: "H3",
      title: "小見出し",
      active: state?.heading3,
      action: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      label: "太字",
      title: "太字 (Ctrl+B)",
      active: state?.bold,
      action: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: "斜体",
      title: "斜体 (Ctrl+I)",
      active: state?.italic,
      action: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: "取り消し線",
      title: "選択した文字に取り消し線を付ける",
      active: state?.strike,
      action: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      label: "行内コード",
      title: "選択した文字をコードとして表示",
      active: state?.inlineCode,
      action: () => editor.chain().focus().toggleCode().run(),
    },
    {
      label: "箇条書き",
      title: "箇条書き",
      active: state?.bulletList,
      action: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: "番号付き",
      title: "番号付きリスト",
      active: state?.orderedList,
      action: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "引用",
      title: "引用ブロック",
      active: state?.blockquote,
      action: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      label: "コードブロック",
      title: "複数行のソースコード",
      active: state?.codeBlock,
      action: () => editor.chain().focus().toggleCodeBlock().run(),
    },
    {
      label: "区切り線",
      title: "区切り線を挿入",
      active: false,
      action: () => editor.chain().focus().setHorizontalRule().run(),
    },
  ];

  function togglePreview() {
    if (!editor) {
      return;
    }

    const nextPreview = !preview;
    editor.setEditable(!nextPreview);
    setPreview(nextPreview);
  }

  async function uploadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file || !editor || uploading) {
      return;
    }

    if (
      file.size === 0 ||
      file.size > 5 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    ) {
      setUploadMessage("JPEG・PNG・WebP形式、5MB以下の画像を選択してください。");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    setUploading(true);
    setUploadMessage("");

    try {
      const response = await fetch("/api/admin/media", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });

      if (!response.ok) {
        setUploadMessage(
          response.status === 401
            ? "ログインが必要です。再ログインしてください。"
            : `画像をアップロードできませんでした。（HTTP ${response.status}）`,
        );
        return;
      }

      const data: unknown = await response.json();
      if (
        typeof data !== "object" ||
        data === null ||
        !("url" in data) ||
        typeof data.url !== "string" ||
        !/^\\/api\\/public\\/media\\/[a-f0-9]{32}\\.(?:jpg|png|webp)$/.test(data.url)
      ) {
        setUploadMessage("アップロード結果が不正です。");
        return;
      }

      editor.chain().focus().insertContent({
        type: "articleImage",
        attrs: { src: data.url, alt: file.name.slice(0, 120) },
      }).run();
      setUploadMessage("画像を挿入しました。");
    } catch {
      setUploadMessage("画像の通信に失敗しました。");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-gray-300 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-50 p-3">
        <span className="text-sm font-semibold text-gray-700">
          {preview ? "プレビュー（編集不可）" : "本文を編集"}
        </span>
        <button
          type="button"
          onClick={togglePreview}
          aria-pressed={preview}
          className="rounded-md border border-orange-400 bg-white px-3 py-2 text-sm font-semibold text-orange-700 hover:bg-orange-50"
        >
          {preview ? "編集に戻る" : "プレビュー"}
        </button>
      </div>

      {!preview && (
        <div className="border-b border-gray-200 bg-gray-50 px-3 py-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            aria-label="記事画像を選択"
            onChange={(event) => { void uploadImage(event); }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-md border border-orange-400 bg-white px-3 py-2 text-sm font-semibold text-orange-700 hover:bg-orange-50 disabled:opacity-40"
          >
            {uploading ? "画像アップロード中..." : "画像を挿入"}
          </button>
          <span className="ml-3 text-xs text-gray-500">
            JPEG・PNG・WebP、最大5MB。画像URLは公開されます。
          </span>
          {uploadMessage && (
            <p role="status" className="mt-2 text-sm text-gray-700">
              {uploadMessage}
            </p>
          )}
        </div>
      )}

      {!preview && (
        <div
          role="toolbar"
          aria-label="記事本文の書式設定"
          className="flex flex-wrap gap-2 border-b border-gray-200 bg-gray-50 p-3"
        >
          {buttons.map((button) => (
            <button
              key={button.label}
              type="button"
              onClick={button.action}
              title={button.title}
              aria-pressed={Boolean(button.active)}
              className={
                "rounded-md border px-3 py-2 text-sm font-semibold transition " +
                (button.active
                  ? "border-orange-500 bg-orange-100 text-orange-700"
                  : "border-gray-200 bg-white text-gray-700 hover:bg-gray-100")
              }
            >
              {button.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!state?.canUndo}
            className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm disabled:opacity-40"
          >
            元に戻す
          </button>

          <button
            type="button"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!state?.canRedo}
            className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm disabled:opacity-40"
          >
            やり直す
          </button>
        </div>
      )}

      <div aria-label={preview ? "記事のプレビュー" : "記事の編集領域"}>
        <EditorContent editor={editor} />
      </div>

      {!preview && (
        <p className="border-t border-gray-100 px-5 py-2 text-xs text-gray-500">
          ヒント：Ctrl+Bで太字、Ctrl+Iで斜体、Ctrl+Zで元に戻せます。
        </p>
      )}
    </div>
  );
}
