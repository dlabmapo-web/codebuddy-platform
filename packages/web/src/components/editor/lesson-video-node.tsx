"use client";

import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type Editor, type NodeViewProps } from "@tiptap/react";
import { GripHorizontal, Trash2 } from "lucide-react";
import { lessonVideoAttribute, lessonVideoFrom, lessonYouTubeAttribute, type LessonVideo } from "@cove/shared";
import { LessonVideoBlock } from "@/components/video/lesson-video";
import { useEditorTranslation } from "./use-editor-translation";

const attributesOf = (video: LessonVideo) =>
  video.kind === "upload" ? { [lessonVideoAttribute]: video.assetId } : { [lessonYouTubeAttribute]: video.videoId };

function LessonVideoView({ node, selected, editor, deleteNode }: NodeViewProps) {
  const { t } = useEditorTranslation();
  const video = lessonVideoFrom(node.attrs);
  if (!video) return <NodeViewWrapper />;
  return (
    <NodeViewWrapper data-testid="editor-video" className={`my-4 rounded-xl border bg-canvas p-2 ${selected ? "border-brand ring-2 ring-brand/25" : "border-border"}`}>
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-sub">
        <span data-drag-handle className={`flex flex-1 items-center gap-1.5 px-1 py-1 ${editor.isEditable ? "cursor-grab" : ""}`}>
          {editor.isEditable ? <GripHorizontal aria-hidden className="size-4" /> : null}{t("video")}
        </span>
        {editor.isEditable ? <button type="button" onClick={deleteNode} aria-label={t("video_remove")} title={t("video_remove")}
          className="grid size-8 place-items-center rounded-lg text-sub hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:outline-brand"><Trash2 aria-hidden className="size-4" /></button> : null}
      </div>
      <LessonVideoBlock video={video} />
    </NodeViewWrapper>
  );
}

/**
 * A video between two blocks of text. Every editor knows it, so opening a text
 * that has one never drops it; only editors given `videos` can add one.
 */
export const LessonVideoNode = Node.create({
  name: "lessonVideo",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return { [lessonVideoAttribute]: { default: undefined }, [lessonYouTubeAttribute]: { default: undefined } };
  },
  parseHTML() {
    return [lessonVideoAttribute, lessonYouTubeAttribute].map((name) => ({
      tag: `div[${name}]`,
      priority: 60,
      getAttrs: (element: HTMLElement) => {
        const video = lessonVideoFrom({
          [lessonVideoAttribute]: element.getAttribute(lessonVideoAttribute) ?? undefined,
          [lessonYouTubeAttribute]: element.getAttribute(lessonYouTubeAttribute) ?? undefined,
        });
        return video ? attributesOf(video) : false;
      },
    }));
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes)];
  },
  addNodeView() {
    // The player keeps its own clicks and keys; only the handle moves the block.
    return ReactNodeViewRenderer(LessonVideoView, {
      stopEvent: ({ event }) => !/^(?:drag|drop)/.test(event.type) && !(event.target as Element | null)?.closest?.("[data-drag-handle]"),
    });
  },
});

/** Only the text's top level takes a video: not a table, a list or a quote. */
export const LessonDocument = Node.create({ name: "doc", topNode: true, content: "(block | lessonVideo)+" });

/** Adds the video after the paragraph being edited, or in place of an empty one. */
export function insertLessonVideo(editor: Editor, video: LessonVideo) {
  const { $to } = editor.state.selection;
  const block = $to.depth ? $to.node(1) : null;
  const end = $to.depth ? $to.after(1) : $to.pos;
  const at = block?.type.name === "paragraph" && !block.content.size ? { from: $to.before(1), to: end } : end;
  editor.chain().focus().insertContentAt(at, { type: "lessonVideo", attrs: attributesOf(video) }).run();
}
