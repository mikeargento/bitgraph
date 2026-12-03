"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * No one-word last lines. After a page mounts, the last two words of every
 * prose block are joined with a no-break space, so a paragraph can never end
 * with a lone word on its own line; a short pair ("to track.") takes one or
 * two more words with it. Deterministic in every browser, unlike
 * `text-wrap: pretty`, which Safari applies across whole paragraphs and
 * Chrome only to the last lines. Runs once per block (marked with data-tight)
 * and never touches code, pre or SVG text.
 *
 * ⚠️ HYDRATION. A page that streams (the ledger: its content arrives after
 * the shell) can have blocks in the DOM that React has not hydrated yet, and
 * editing their text made React find a text node it did not write (seen on
 * /ledger, 2026-09-17, two loads in three). So a block is touched only once
 * React owns it, which its fiber key on the element says, and the pass is
 * retried for a few seconds so blocks that hydrate later get their turn.
 */
const SELECTOR = [
  ".prose p", ".prose li", ".prose dd", ".prose dt", ".prose blockquote", ".prose h2", ".prose h3",
  "#nd-page h1", "#nd-page h1 + p", "#nd-page > .grid a p", "#nd-page > .grid a > div",
  ".app-page p", ".app-page li", ".app-page h2", ".app-page h3",
  "figcaption", ".mf3-lines > div", ".mf3-note", ".pf-caption", ".note",
].join(", ");
const RETRY_MS = [0, 300, 1200, 3000, 6000];
/** The joined tail is at least this many characters, when the block has the words for it. */
const MIN_TAIL = 14;

const hydrated = (el: Element) => Object.keys(el).some((k) => k.startsWith("__reactFiber$"));

/** Terms like SHA-256 and 32-byte break at their hyphen; a hyphen next to a digit becomes a non-breaking hyphen
 *  (U+2011, drawn the same) so the term stays on one line. Text in code is left alone. */
const DIGIT_HYPHEN = /(?<=[A-Za-z0-9])-(?=\d)|(?<=\d)-(?=[A-Za-z])/g;
const HAS_DIGIT_HYPHEN = /(?<=[A-Za-z0-9])-(?=\d)|(?<=\d)-(?=[A-Za-z])/;
function keepTermsWhole() {
  document.querySelectorAll<HTMLElement>("#nd-page, .app-page").forEach((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest("pre, code, svg, kbd, script, style") || !HAS_DIGIT_HYPHEN.test(n.textContent ?? "") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes: Text[] = [];
    let n: Node | null;
    while ((n = walker.nextNode())) nodes.push(n as Text);
    for (const t of nodes) {
      if (!hydrated(t.parentElement!)) continue;
      t.data = t.data.replace(DIGIT_HYPHEN, "\u2011");
    }
  });
}

function pass() {
  keepTermsWhole();
  document.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
    if (el.dataset.tight === "1" || !hydrated(el)) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest("pre, code, svg, kbd") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes: Text[] = [];
    let n: Node | null;
    while ((n = walker.nextNode())) nodes.push(n as Text);
    for (let i = nodes.length - 1; i >= 0; i--) {
      const t = nodes[i];
      const tail = nodes.slice(i + 1).map((x) => x.data).join("");
      const s = t.data;
      // Ignore trailing whitespace when nothing meaningful follows this node.
      const searchIn = tail.trim() ? s : s.replace(/\s+$/, "");
      const idx = searchIn.lastIndexOf(" ");
      if (idx === -1) continue;
      if (!/\S/.test(searchIn.slice(idx + 1) + tail)) continue;
      // Join the last two words; when that tail is still short ("to track."), join one or two more, so the last line
      // is never a scrap of a few letters.
      let text = s.slice(0, idx) + "\u00a0" + s.slice(idx + 1);
      let at = idx;
      let tailLen = (searchIn.slice(idx + 1) + tail).trim().length;
      for (let joined = 1; tailLen < MIN_TAIL && joined < 3; joined++) {
        const prev = text.lastIndexOf(" ", at - 1);
        if (prev === -1) break;
        tailLen += at - prev;
        text = text.slice(0, prev) + "\u00a0" + text.slice(prev + 1);
        at = prev;
      }
      t.data = text;
      break;
    }
    el.dataset.tight = "1";
  });
}

export function NoOrphans() {
  const pathname = usePathname();
  useEffect(() => {
    const timers = RETRY_MS.map((ms) => window.setTimeout(pass, ms));
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [pathname]);
  return null;
}
