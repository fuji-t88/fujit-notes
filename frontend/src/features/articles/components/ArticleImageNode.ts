import { Node } from "@tiptap/core";

const IMAGE_PATH = /^\/api\/public\/media\/[a-f0-9]{32}\.(?:jpg|png|webp)$/;

export const ArticleImageNode = Node.create({
  name: "articleImage",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" },
    };
  },

  parseHTML() {
    return [{
      tag: "img[src]",
      getAttrs: (element) =>
        IMAGE_PATH.test(element.getAttribute("src") ?? "") ? {} : false,
    }];
  },

  renderHTML({ HTMLAttributes }) {
    const src = typeof HTMLAttributes.src === "string" &&
      IMAGE_PATH.test(HTMLAttributes.src)
      ? HTMLAttributes.src
      : "";
    const alt = typeof HTMLAttributes.alt === "string"
      ? HTMLAttributes.alt.slice(0, 120)
      : "";

    return ["img", {
      src,
      alt,
      loading: "lazy",
      decoding: "async",
      class: "max-w-full h-auto rounded-lg",
    }];
  },
});
