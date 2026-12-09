/**
 * The small part of Markdown people actually write in a support message: bold, emphasis, code, links, lists,
 * headings and quotes. Everything is turned into plain spans of text; nothing here can run or open anything.
 */
export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean };
export type Block = { kind: 'paragraph' | 'bullet' | 'heading' | 'quote'; marker?: string; spans: Span[] };

const INLINE =
  /\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\s][^*\n]*)\*|(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])|`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

export function parseInline(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) spans.push({ text: text.slice(last, index) });
    const [whole, bold, boldAlt, italic, italicAlt, code, label, url] = match;
    if (bold ?? boldAlt) spans.push({ text: bold ?? boldAlt, bold: true });
    else if (italic ?? italicAlt) spans.push({ text: italic ?? italicAlt, italic: true });
    else if (code) spans.push({ text: code, code: true });
    // A link shows where it goes: the address is written out, never hidden behind its label.
    else if (label && url) spans.push({ text: label === url ? url : `${label} (${url})` });
    last = index + whole.length;
  }
  if (last < text.length) spans.push({ text: text.slice(last) });
  return spans.length ? spans : [{ text }];
}

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', spans: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line);
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (heading) {
      flush();
      blocks.push({ kind: 'heading', spans: parseInline(heading[1]).map(span => ({ ...span, bold: true })) });
    } else if (bullet) {
      flush();
      blocks.push({ kind: 'bullet', marker: '•', spans: parseInline(bullet[1]) });
    } else if (ordered) {
      flush();
      blocks.push({ kind: 'bullet', marker: `${ordered[1]}.`, spans: parseInline(ordered[2]) });
    } else if (quote) {
      flush();
      blocks.push({ kind: 'quote', spans: parseInline(quote[1]) });
    } else paragraph.push(line);
  }
  flush();
  return blocks;
}
