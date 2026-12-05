"use client";

/* The drop-target border. Since 2026-12-05 it is a solid line, 1.5px, in the blue of the enclave's outline in the
 * figures (DROP_EDGE): every drop box wears it, and it brightens on hover, focus and drag-over. The hook keeps its
 * name from when the edge was dashed.
 *
 * Earlier (2026-08-06): a dashed edge meant "this is where you drop files".
 *
 * 2026-09-17: a fine CSS dashed border with the site's 6px corners, tighter
 * and smaller than the drawn version.
 * Until today the dashes were DRAWN, four background gradients 2px thick with
 * a 9:7 dash solved per edge, because at 2px with square corners a CSS dashed
 * border fills each mitre into a solid L. At 1px on a rounded corner the
 * browser carries the dashes round the curve cleanly, so the drawing is no
 * longer needed; it is in git history if the corners are ever squared again.
 *
 * The API is unchanged: attach `ref` to the box and spread `edgeStyle(color)`
 * into its style, so hover, focus and drag-over can recolour the edge.
 */

import { useRef } from "react";

/** The drop box's edge at rest: the enclave outline's blue in the figures (.mf3-enclave, .hf-enclave). */
export const DROP_EDGE = "#0070f3";

export interface DashedEdges {
  /** Attach to the box whose edge is dashed. */
  ref: React.RefObject<HTMLDivElement | null>;
  /** Spread into the box's style, given the current edge color. */
  edgeStyle: (color: string) => React.CSSProperties;
}

export function useDashedEdges(): DashedEdges {
  const ref = useRef<HTMLDivElement | null>(null);
  const edgeStyle = (color: string): React.CSSProperties => ({
    border: `1.5px solid ${color}`,
    borderRadius: "var(--radius-card)",
  });
  return { ref, edgeStyle };
}
