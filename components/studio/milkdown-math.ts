// Math for the Milkdown editor (components/studio/MarkdownEditor.tsx).
//
// Markdown stays the storage format, using the usual math syntax
// (remark-math, rendered for learners by marked-katex-extension in
// lib/markdown.ts):
//   inline  $a^2 + b^2 = c^2$
//   block   $$
//           \int_0^1 x\,dx
//           $$
// In the editor both are atom nodes drawn with KaTeX. Typing $…$
// makes inline math; "$$ " at the start of an empty line makes a block.
// Selecting a formula opens the editor's math panel to change it.

import katex from "katex";
import { InputRule } from "@milkdown/kit/prose/inputrules";
import { NodeSelection } from "@milkdown/kit/prose/state";
import { nodeRule } from "@milkdown/kit/prose";
import { $inputRule, $nodeSchema, $remark } from "@milkdown/kit/utils";
import remarkMath from "remark-math";

export const MATH_INLINE = "math_inline";
export const MATH_BLOCK = "math_block";

export const remarkMathPlugin = $remark("remarkMath", () => remarkMath);

type MdNode = { type: string; value?: string; children?: MdNode[]; position?: { start: { offset?: number }; end: { offset?: number } } };

// Like pandoc: "$5 and $10" is not math. Inline math that opens with a
// space, closes after a space, or is followed by a digit stays text.
export const remarkInlineMathGuard = $remark("remarkInlineMathGuard", () => () => (tree: unknown, file: { value?: unknown }) => {
  const source = typeof file.value === "string" ? file.value : undefined;
  if (!source) return;
  const walk = (node: MdNode) => {
    node.children?.forEach((child, i) => {
      if (child.type === "inlineMath") {
        const start = child.position?.start.offset;
        const end = child.position?.end.offset;
        if (start == null || end == null || source[start + 1] === "$") return;
        const raw = source.slice(start, end);
        if (/^\$\s/.test(raw) || /\s\$$/.test(raw) || /\d/.test(source[end] ?? "")) {
          node.children![i] = { type: "text", value: raw };
        }
        return;
      }
      walk(child);
    });
  };
  walk(tree as MdNode);
});

function renderInto(dom: HTMLElement, value: string, displayMode: boolean) {
  if (!value.trim()) {
    dom.textContent = displayMode ? "Empty formula" : "∅";
    dom.classList.add("math-empty");
    return;
  }
  katex.render(value, dom, { throwOnError: false, displayMode });
}

export const mathInlineSchema = $nodeSchema(MATH_INLINE, () => ({
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  attrs: { value: { default: "" } },
  parseDOM: [
    {
      tag: `span[data-type="${MATH_INLINE}"]`,
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value ?? "" }),
    },
  ],
  toDOM: (node) => {
    const dom = document.createElement("span");
    dom.dataset.type = MATH_INLINE;
    dom.dataset.value = node.attrs.value;
    dom.className = "math-node math-inline";
    renderInto(dom, node.attrs.value, false);
    return dom;
  },
  parseMarkdown: {
    match: (node) => node.type === "inlineMath",
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value as string });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === MATH_INLINE,
    runner: (state, node) => {
      state.addNode("inlineMath", undefined, node.attrs.value);
    },
  },
}));

export const mathBlockSchema = $nodeSchema(MATH_BLOCK, () => ({
  group: "block",
  atom: true,
  draggable: true,
  defining: true,
  attrs: { value: { default: "" } },
  parseDOM: [
    {
      tag: `div[data-type="${MATH_BLOCK}"]`,
      getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value ?? "" }),
    },
  ],
  toDOM: (node) => {
    const dom = document.createElement("div");
    dom.dataset.type = MATH_BLOCK;
    dom.dataset.value = node.attrs.value;
    dom.className = "math-node math-block";
    renderInto(dom, node.attrs.value, true);
    return dom;
  },
  parseMarkdown: {
    match: (node) => node.type === "math",
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value as string });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === MATH_BLOCK,
    runner: (state, node) => {
      state.addNode("math", undefined, node.attrs.value);
    },
  },
}));

// $E=mc^2$ -> inline math (no space just inside the dollars).
export const mathInlineInputRule = $inputRule((ctx) =>
  nodeRule(/\$([^\s$](?:[^$]*[^\s$])?)\$$/, mathInlineSchema.type(ctx), {
    getAttr: (match) => ({ value: match[1] ?? "" }),
  }),
);

// "$$ " on an empty line -> an empty math block, selected so the math
// panel opens for it.
export const mathBlockInputRule = $inputRule(
  (ctx) =>
    new InputRule(/^\$\$\s$/, (state, _match, start, end) => {
      const $start = state.doc.resolve(start);
      if ($start.parent.content.size !== end - start) return null;
      const type = mathBlockSchema.type(ctx);
      const from = $start.before();
      const tr = state.tr.replaceWith(from, $start.after(), type.create({ value: "" }));
      return tr.setSelection(NodeSelection.create(tr.doc, from));
    }),
);

export const mathPlugins = [
  remarkMathPlugin,
  remarkInlineMathGuard,
  mathInlineSchema,
  mathBlockSchema,
  mathInlineInputRule,
  mathBlockInputRule,
].flat();
