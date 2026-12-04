// Copyright (c) 2024-2026 Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * A TOT's public floor (record version bitgraph/slot/2), and the optional online step that looks it up.
 *
 * The floor is a block of a public chain: its network, number and hash, signed into the TOT body with the random
 * value. The host that ran the enclave named it; the enclave has no network and did not check it. So the floor is
 * a claim until someone looks: when that chain holds a block with that number and that hash, the TOT was made after
 * the block existed, because nobody can know a block's hash before the block. That is all a floor shows, and it is
 * a statement about order, not a clock reading of the receipt.
 *
 * Looking is optional and never changes whether a receipt is valid. Three answers:
 *
 *   confirmed       the chain holds that block. The block's time is reported, with the gap from it to the
 *                   attestation document's time. The two times come from two clocks that know nothing of each
 *                   other (the chain's sequencer and AWS's hardware), so the gap can come out negative.
 *   not-confirmed   the chain holds no block of that number, or one with another hash. The floor shows nothing.
 *                   The receipt is exactly as valid as one with no floor.
 *   not-checked     the lookup could not be made (no network, a chain this checker does not know).
 *
 * `checkFloorAgainstBlock` is the whole rule and fetches nothing: the caller supplies what the chain says.
 * `checkFloorOnline` asks a node and then applies it.
 */

import type { BitGraphProof, SlotFloor } from "./types.js";
import { base64ToBytes, slotFloorProblem, SLOT_VERSION_2, FLOOR_NETWORK_BASE } from "./fuse.js";
import { headerRlpFromRpc, type RpcBlockHeader } from "./ceiling.js";
import { bytesToHex } from "./ceiling-evm.js";

/** What each known floor network is called, where its blocks can be read, and where a person can look one up. */
export const FLOOR_NETWORKS: Readonly<Record<string, { name: string; rpcUrl: string; blockUrl: (number: string) => string }>> = Object.freeze({
  [FLOOR_NETWORK_BASE]: { name: "Base", rpcUrl: "https://mainnet.base.org", blockUrl: (n: string) => `https://basescan.org/block/${n}` },
});

export interface FloorCheck {
  /** "none": the TOT carries no signed floor. */
  status: "none" | "confirmed" | "not-confirmed" | "not-checked";
  floor?: SlotFloor;
  /** The floor's block hash as the chain writes it: 0x and 64 lowercase hex. */
  hashHex?: string;
  /** The network's plain name, when this checker knows it. */
  networkName?: string;
  /** A page where a person can look the block up, when this checker knows the network. */
  blockUrl?: string;
  /** Why it is not confirmed, or why it was not checked. */
  detail?: string;
  /** confirmed: the block's own time, milliseconds since 1970. */
  blockTimeMs?: number;
  /**
   * confirmed: whether the block's time is bound by its hash. True when the header the node returned rebuilds to
   * the floor's hash: its whole-second time is then part of what the hash covers, and any finer part is as the
   * node reports. False when the header could not be rebuilt and the time is the node's word alone.
   */
  timeBoundByHash?: boolean;
  /** The attestation document's time, when the caller gave it. */
  attestedAtMs?: number;
  /** confirmed, with attestedAtMs: the attestation's time minus the block's. Negative when the two clocks disagree. */
  gapMs?: number;
  /** With maxGapMs: whether the gap is larger than it. A flag for the reader; it never makes a receipt invalid. */
  stale?: boolean;
}

/** The floor a receipt's TOT carries under its signature, or null: no floor, not a slot/2 record, or not in form. */
export function totFloorOf(proof: Pick<BitGraphProof, "slotAllocation"> | null | undefined): SlotFloor | null {
  const slot = proof?.slotAllocation;
  if (!slot || slot.version !== SLOT_VERSION_2 || slotFloorProblem(slot) !== null) return null;
  const f = slot.floor!;
  return { network: f.network, number: f.number, hashB64: f.hashB64 };
}

/** The floor's hash as 0x hex, or null when it is not 32 bytes. */
export function floorHashHex(floor: SlotFloor): string | null {
  const b = base64ToBytes(floor.hashB64);
  return b !== null && b.length === 32 ? bytesToHex(b) : null; // bytesToHex writes the 0x itself
}

function describe(floor: SlotFloor): Pick<FloorCheck, "floor" | "hashHex" | "networkName" | "blockUrl"> {
  const known = FLOOR_NETWORKS[floor.network];
  const hashHex = floorHashHex(floor);
  return {
    floor,
    ...(hashHex ? { hashHex } : {}),
    ...(known ? { networkName: known.name, blockUrl: known.blockUrl(floor.number) } : {}),
  };
}

/**
 * The rule, with what the chain says supplied by the caller. `block` is the chain's block at the floor's number as
 * a node returns it (eth_getBlockByNumber), or null when the chain has no block of that number.
 */
export function checkFloorAgainstBlock(args: {
  proof: Pick<BitGraphProof, "slotAllocation">;
  block: (Partial<RpcBlockHeader> & { timestampMs?: string }) | null;
  attestedAtMs?: number | null;
  maxGapMs?: number;
}): FloorCheck {
  const floor = totFloorOf(args.proof);
  if (floor === null) return { status: "none" };
  const d = describe(floor);
  const attested = typeof args.attestedAtMs === "number" ? { attestedAtMs: args.attestedAtMs } : {};
  if (args.block === null) return { status: "not-confirmed", ...d, ...attested, detail: `${d.networkName ?? floor.network} has no block ${floor.number}` };
  const b = args.block;
  const got = typeof b.hash === "string" ? b.hash.toLowerCase() : "";
  const numberMatches = typeof b.number === "string" && /^0x[0-9a-f]+$/i.test(b.number) && BigInt(b.number).toString(10) === floor.number;
  if (!numberMatches) return { status: "not-confirmed", ...d, ...attested, detail: "the block returned is not the block asked for" };
  if (got !== d.hashHex) return { status: "not-confirmed", ...d, ...attested, detail: `block ${floor.number} on ${d.networkName ?? floor.network} has another hash` };

  // The block is there. Its time: the whole seconds are part of the header the hash covers, when the header rebuilds.
  const seconds = typeof b.timestamp === "string" && /^0x[0-9a-f]+$/i.test(b.timestamp) ? Number(BigInt(b.timestamp)) : null;
  if (seconds === null || !Number.isSafeInteger(seconds)) return { status: "confirmed", ...d, ...attested };
  const timeBoundByHash = headerRlpFromRpc(b as RpcBlockHeader, d.hashHex!) !== null;
  const finer = typeof b.timestampMs === "string" && /^0x[0-9a-f]+$/i.test(b.timestampMs) ? Number(BigInt(b.timestampMs)) : null;
  // A finer time is used only when it falls inside the header's own second.
  const blockTimeMs = finer !== null && Number.isSafeInteger(finer) && Math.floor(finer / 1000) === seconds ? finer : seconds * 1000;
  const out: FloorCheck = { status: "confirmed", ...d, ...attested, blockTimeMs, timeBoundByHash };
  if (typeof args.attestedAtMs === "number") {
    out.gapMs = args.attestedAtMs - blockTimeMs;
    if (typeof args.maxGapMs === "number") out.stale = out.gapMs > args.maxGapMs;
  }
  return out;
}

/**
 * The online step: ask a node of the floor's network for the block at the floor's number, then apply the rule.
 * A lookup that cannot be made is "not-checked", never a verdict on the floor.
 */
export async function checkFloorOnline(args: {
  proof: Pick<BitGraphProof, "slotAllocation">;
  attestedAtMs?: number | null;
  maxGapMs?: number;
  /** A node to ask. Default: the network's public node. */
  rpcUrl?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): Promise<FloorCheck> {
  const floor = totFloorOf(args.proof);
  if (floor === null) return { status: "none" };
  const d = describe(floor);
  const attested = typeof args.attestedAtMs === "number" ? { attestedAtMs: args.attestedAtMs } : {};
  const known = FLOOR_NETWORKS[floor.network];
  const url = args.rpcUrl ?? known?.rpcUrl;
  if (!url) return { status: "not-checked", ...d, ...attested, detail: `this checker does not know the network ${floor.network}` };
  let block: unknown;
  try {
    const r = await (args.fetcher ?? fetch)(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: [`0x${BigInt(floor.number).toString(16)}`, false] }),
      signal: AbortSignal.timeout(args.timeoutMs ?? 8000),
    });
    if (!r.ok) return { status: "not-checked", ...d, ...attested, detail: `the node answered HTTP ${r.status}` };
    const j = (await r.json()) as { result?: unknown; error?: unknown };
    if (j.error !== undefined || !("result" in j)) return { status: "not-checked", ...d, ...attested, detail: "the node did not answer the lookup" };
    block = j.result;
  } catch (e) {
    return { status: "not-checked", ...d, ...attested, detail: `the lookup failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (block !== null && (typeof block !== "object" || Array.isArray(block))) return { status: "not-checked", ...d, ...attested, detail: "the node's answer is not a block" };
  return checkFloorAgainstBlock({
    proof: args.proof,
    block: block as (Partial<RpcBlockHeader> & { timestampMs?: string }) | null,
    ...(typeof args.attestedAtMs === "number" ? { attestedAtMs: args.attestedAtMs } : {}),
    ...(typeof args.maxGapMs === "number" ? { maxGapMs: args.maxGapMs } : {}),
  });
}
