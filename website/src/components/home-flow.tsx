"use client";

// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

import { useEffect, useRef, useState } from "react";

/**
 * Home's figure: the mechanism in the fewest words, laid out left to right and lit one step at a time, on a loop
 * that starts when the figure comes into view: the hash sets out, the token is made, the two meet where the token
 * is consumed, the attestation covers it, the receipt comes out. The whole figure holds for a moment, dims, and the
 * loop starts again. Each box carries its name and nothing else: the detail is in the mechanism page's figure
 * (components/mechanism-figure.tsx).
 *
 * The receipt is the one box drawn as a document, because it is the thing a person keeps: a brighter edge, its name,
 * and under a rule the three things it holds, each keyed in the color of the step that made it. They appear one
 * after another, as a receipt prints. Nothing in the figure is a link and nothing in it is a picture: a token is
 * for anything digital, and one example would narrow it.
 *
 * The enclave box is even: the room its name takes above the row is left empty below it too. Lines stop short of
 * the boxes at both ends. On a narrow screen the same steps run top to bottom. With reduced motion it is the still
 * figure. Styles: .hf in app/site.css.
 */

type Tone = "plain" | "green" | "blue";
/** The steps, in order. Each one's turn in the loop is set by its name in app/site.css (.hf-s-*, .hf-w-*, .hf-h-*). */
type Step = "hash" | "made" | "consumed" | "att" | "receipt";
type Line = "feed" | "across" | "toatt" | "out";
interface BoxSpec { x: number; y: number; w: number; h: number; tone: Tone; title: string; at: Step }

/** A box with its name centered in it. */
function Box({ b }: { b: BoxSpec }) {
  return (
    <g className={`hf-step hf-s-${b.at} hf-box is-${b.tone}`}>
      <rect x={b.x + 0.5} y={b.y + 0.5} width={b.w - 1} height={b.h - 1} />
      <text className="hf-t" x={b.x + b.w / 2} y={b.y + b.h / 2 + 5}>{b.title}</text>
    </g>
  );
}

/** A line that draws itself, and the open arrowhead that appears where it lands. Lines stop 5 short of a box at both ends. */
function Wire({ d, at, head }: { d: string; at: Line; head: [number, number, "right" | "down" | "left"] }) {
  const [x, y, dir] = head;
  const pts = dir === "right" ? `${x - 6},${y - 4.5} ${x},${y} ${x - 6},${y + 4.5}`
    : dir === "left" ? `${x + 6},${y - 4.5} ${x},${y} ${x + 6},${y + 4.5}`
    : `${x - 4.5},${y - 6} ${x},${y} ${x + 4.5},${y - 6}`;
  return (
    <>
      <path className={`hf-wire hf-w-${at}`} d={d} pathLength={1} />
      <polyline className={`hf-head hf-h-${at}`} points={pts} />
    </>
  );
}

/** What a receipt holds, in the order it was made, each in the color of the step that made it. */
const HOLDS: Array<{ tone: Tone; name: string }> = [
  { tone: "green", name: "Token" },
  { tone: "blue", name: "Hash" },
  { tone: "plain", name: "Attestation" },
];

/**
 * The receipt, drawn as a document: its name, a rule, and what it holds. `across` lays the three out in one line
 * (the narrow page's wide, short box) at the given places; otherwise they stack.
 */
function Receipt({ x, y, w, h, across }: { x: number; y: number; w: number; h: number; across?: number[] }) {
  const left = x + 20;
  return (
    <g className="hf-step hf-s-receipt hf-receipt">
      <rect className="hf-receipt-frame" x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} />
      <text className="hf-t hf-receipt-t" x={left} y={y + 32}>BitGraph receipt</text>
      <line className="hf-rule" x1={left} x2={x + w - 20} y1={y + 47.5} y2={y + 47.5} />
      {HOLDS.map((r, i) => {
        const rx = across ? x + across[i] : left;
        const base = across ? y + 72 : y + 74 + i * 24;
        return (
          <g key={r.name} className={`hf-step hf-row hf-s-r${i + 1}`}>
            <rect className={`hf-key is-${r.tone}`} x={rx + 0.5} y={base - 9.5} width={10} height={10} />
            <text className="hf-row-t" x={rx + 20} y={base}>{r.name}</text>
          </g>
        );
      })}
    </g>
  );
}

/**
 * Left to right, for a wide page. In the enclave, three boxes of one size, 170 by 56, with 40 between them and 18
 * at the sides. The receipt stands beside the enclave, as tall as it.
 */
function Wide() {
  return (
    <svg className="hf-wide" viewBox="0 0 836 224" aria-hidden="true">
      <rect className="hf-enclave" x="0.75" y="80.75" width="624.5" height="142.5" />
      <text className="hf-head-t" x="18" y="109">AWS Nitro enclave</text>

      <Box b={{ x: 0, y: 0, w: 232, h: 56, tone: "plain", title: "Hash of anything digital", at: "hash" }} />
      <Wire d="M237,28 H313 V119" at="feed" head={[313, 119, "down"]} />

      <Box b={{ x: 18, y: 124, w: 170, h: 56, tone: "green", title: "TOT made", at: "made" }} />
      <Wire d="M193,152 H223" at="across" head={[223, 152, "right"]} />
      <Box b={{ x: 228, y: 124, w: 170, h: 56, tone: "blue", title: "TOT consumed", at: "consumed" }} />
      <Wire d="M403,152 H433" at="toatt" head={[433, 152, "right"]} />
      <Box b={{ x: 438, y: 124, w: 170, h: 56, tone: "plain", title: "Nitro attestation", at: "att" }} />

      <Wire d="M613,152 H653" at="out" head={[653, 152, "right"]} />
      <Receipt x={658} y={80} w={178} h={144} />
    </svg>
  );
}

/**
 * Top to bottom, for a narrow page, with 40 between the boxes so the arrows have length. The hash's line runs down
 * outside the enclave and in to the consuming record. The receipt stands under the enclave, as wide as it.
 */
function Tall() {
  return (
    <svg className="hf-tall" viewBox="0 0 343 558" aria-hidden="true">
      <rect className="hf-enclave" x="0.75" y="92.75" width="310.5" height="334.5" />
      <text className="hf-head-t" x="16" y="119">AWS Nitro enclave</text>

      <Box b={{ x: 16, y: 0, w: 279, h: 56, tone: "plain", title: "Hash of anything digital", at: "hash" }} />
      <Wire d="M155.5,61 V74 H327 V260 H300" at="feed" head={[300, 260, "left"]} />

      <Box b={{ x: 16, y: 132, w: 279, h: 56, tone: "green", title: "TOT made", at: "made" }} />
      <Wire d="M155.5,193 V227" at="across" head={[155.5, 227, "down"]} />
      <Box b={{ x: 16, y: 232, w: 279, h: 56, tone: "blue", title: "TOT consumed", at: "consumed" }} />
      <Wire d="M155.5,293 V327" at="toatt" head={[155.5, 327, "down"]} />
      <Box b={{ x: 16, y: 332, w: 279, h: 56, tone: "plain", title: "Nitro attestation", at: "att" }} />

      <Wire d="M155.5,393 V459" at="out" head={[155.5, 459, "down"]} />
      <Receipt x={0} y={464} w={312} h={94} across={[20, 104, 180]} />
    </svg>
  );
}

export function HomeFlow() {
  const ref = useRef<HTMLElement>(null);
  const [play, setPlay] = useState(false);
  // The loop starts when the figure is first on screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setPlay(true); io.disconnect(); }
    }, { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <figure
      ref={ref}
      className="hf not-prose"
      data-play={play ? "" : undefined}
      aria-label="The hash of anything digital goes into an AWS Nitro enclave. A Trusted Origin Token (TOT) is made first, then consumed by the hash. A Nitro attestation covers it, and a BitGraph receipt comes out, holding the token, the hash and the attestation."
    >
      <Wide />
      <Tall />
    </figure>
  );
}
