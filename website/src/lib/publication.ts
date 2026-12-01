/**
 * Hourly publication on Base, as the site reads it.
 *
 * Every hour the publisher (server/commit-service/src/publication) writes one transaction to Base holding the root of
 * a tree over that hour's BitGraphs, then binds a note naming that block as a BitGraph (the floor). For each BitGraph
 * it keeps a bitgraph-publication/1 block in the ledger at publication/proofs/<epoch>/<count, 12 digits>.json: the
 * proof's path to the hour's root, the write's transaction with its block header and inclusion proof, and the floor.
 * The block rides in a downloaded proof's unsigned metadata, and @mikeargento/bitgraph-audit checks it offline
 * (checkPublication). The site only reads it and shows two lines: the block the BitGraph was published in, and the
 * block it was made after.
 *
 * Under epoch genesis there is one write at the start of each epoch instead: a receipt of a note that closes the
 * epoch before it, written to Base whole (bitgraph-genesis/1). A BitGraph's record is then a bitgraph-publication/2
 * record that names the genesis records holding the evidence; /api/publication joins them into the block the offline
 * check takes (checkEpochPublication). The two lines read the same: published in the block of the genesis that closed
 * its epoch, made after the block the genesis that opened its epoch names.
 */

export const PUBLICATION_METADATA_KEY = "bitgraph-publication/1";
export const EPOCH_PUBLICATION_KEY = "bitgraph-publication/2";
export const GENESIS_FORMAT = "bitgraph-genesis/1";

export interface PublicationSummary {
  chainId: number;
  /** The block that published the BitGraph's hour: it existed by this block. */
  publishedIn: { blockNumber: number; blockTimestamp: number; txHash: string };
  /** The block it was made after, from its floor; null before its epoch's first floor. Under epoch genesis the floor
   *  is a block the genesis note names, with no transaction of its own. */
  madeAfter: { blockNumber: number; blockTimestamp: number; txHash?: string } | null;
}

type Block = {
  format?: string;
  write?: { chainId?: number; blockNumber?: number; blockTimestamp?: number; txHash?: string };
  floor?: { note?: string } | null;
  closedBy?: { chainId?: number; blockNumber?: number; blockTimestamp?: number; txHash?: string };
  openedBy?: { calldata?: string } | null;
};

/** The note inside a genesis write's calldata (0x hex of the receipt's JSON text); null when it is not one. */
export function genesisNoteOf(calldataHex: unknown): string | null {
  if (typeof calldataHex !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(calldataHex)) return null;
  try {
    const bytes = new Uint8Array(calldataHex.length / 2 - 1);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(calldataHex.slice(2 + i * 2, 4 + i * 2), 16);
    const j = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as { metadata?: Record<string, { note?: unknown }> };
    const note = j.metadata?.[GENESIS_FORMAT]?.note;
    return typeof note === "string" ? note : null;
  } catch { return null; }
}

/** The two lines a proof page shows, from a publication block; null when the block is not one. */
export function summarize(block: unknown): PublicationSummary | null {
  const b = block as Block | null;
  if (b && b.format === EPOCH_PUBLICATION_KEY && b.closedBy) {
    const c = b.closedBy;
    if (typeof c.chainId !== "number" || typeof c.blockNumber !== "number" || typeof c.blockTimestamp !== "number" || typeof c.txHash !== "string") return null;
    const note = b.openedBy ? genesisNoteOf(b.openedBy.calldata) : null;
    const a = note ? /\nafter block: (\d+)\nafter block hash: 0x[0-9a-f]{64}\nafter block time: (\d+)\n$/.exec(note) : null;
    return {
      chainId: c.chainId, publishedIn: { blockNumber: c.blockNumber, blockTimestamp: c.blockTimestamp, txHash: c.txHash },
      madeAfter: a ? { blockNumber: Number(a[1]), blockTimestamp: Number(a[2]) } : null,
    };
  }
  if (!b || b.format !== PUBLICATION_METADATA_KEY || !b.write) return null;
  const w = b.write;
  if (typeof w.chainId !== "number" || typeof w.blockNumber !== "number" || typeof w.blockTimestamp !== "number" || typeof w.txHash !== "string") return null;
  let madeAfter: PublicationSummary["madeAfter"] = null;
  const m = typeof b.floor?.note === "string"
    ? /\nblock: (\d+)\nblock hash: 0x[0-9a-f]{64}\nblock time: (\d+)\ntransaction: (0x[0-9a-f]{64})\n/.exec(b.floor.note)
    : null;
  if (m) madeAfter = { blockNumber: Number(m[1]), blockTimestamp: Number(m[2]), txHash: m[3]! };
  return { chainId: w.chainId, publishedIn: { blockNumber: w.blockNumber, blockTimestamp: w.blockTimestamp, txHash: w.txHash }, madeAfter };
}

/** Where a block can be looked at. */
export function explorerBlock(chainId: number, blockNumber: number): string {
  return `${chainId === 84532 ? "https://sepolia.basescan.org" : "https://basescan.org"}/block/${blockNumber}`;
}

/** Where a transaction can be looked at. */
export function explorerTx(chainId: number, txHash: string): string {
  return `${chainId === 84532 ? "https://sepolia.basescan.org" : "https://basescan.org"}/tx/${txHash}`;
}

/** The ledger key of a BitGraph's publication block. */
export function publicationKey(epochId: string, counter: string | number): string {
  const safe = epochId.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `publication/proofs/${safe}/${String(counter).padStart(12, "0")}.json`;
}

/** The ledger key of a floor BitGraph's record: the note it binds and the hourly write that note names. */
export function floorKey(epochId: string, counter: string | number): string {
  const safe = epochId.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `publication/floors/${safe}/${String(counter).padStart(12, "0")}.json`;
}

/** What a floor's page shows: the write it binds. For an epoch's genesis BitGraph (`genesis: true`) it is the write
 *  that carries its own receipt. Null when the record is neither. */
export function floorWrite(record: unknown): { chainId: number; blockNumber: number; blockTimestamp: number; txHash: string; genesis: boolean } | null {
  const r = record as { format?: string; write?: { chainId?: unknown; blockNumber?: unknown; blockTimestamp?: unknown; txHash?: unknown } } | null;
  if (!r || (r.format !== "bitgraph-hour-floor/1" && r.format !== GENESIS_FORMAT) || !r.write) return null;
  const w = r.write;
  if (typeof w.chainId !== "number" || typeof w.blockNumber !== "number" || typeof w.blockTimestamp !== "number" || typeof w.txHash !== "string") return null;
  return { chainId: w.chainId, blockNumber: w.blockNumber, blockTimestamp: w.blockTimestamp, txHash: w.txHash, genesis: r.format === GENESIS_FORMAT };
}

/** What an epoch published on Base at its start, from its genesis BitGraph's record: the BitGraph's count, the write
 *  that carries its receipt, and the Base block its note names. Null when the record is not one. */
export function epochGenesis(record: unknown): { counter: number; chainId: number; blockNumber: number; blockTimestamp: number; txHash: string; after: { blockNumber: number; blockTimestamp: number } | null } | null {
  const w = floorWrite(record);
  const r = record as { counter?: unknown; note?: unknown } | null;
  const counter = Number(r?.counter);
  if (!w || !w.genesis || !Number.isSafeInteger(counter)) return null;
  const a = typeof r?.note === "string" ? /\nafter block: (\d+)\nafter block hash: 0x[0-9a-f]{64}\nafter block time: (\d+)\n$/.exec(r.note) : null;
  return { counter, chainId: w.chainId, blockNumber: w.blockNumber, blockTimestamp: w.blockTimestamp, txHash: w.txHash, after: a ? { blockNumber: Number(a[1]), blockTimestamp: Number(a[2]) } : null };
}

/** A BitGraph's record under epoch genesis, as the publisher keeps it: its path and the keys of the genesis records. */
export interface EpochBlockRecord {
  format: typeof EPOCH_PUBLICATION_KEY;
  epochId: string; counter: string; chainHashB64: string; leafIndex: number; path: string;
  closedBy: { key: string };
  openedBy: { key: string } | null;
}

/** The block the offline check takes, joined from a BitGraph's record and the genesis records it names. The raw
 *  transaction is left out: it is the leaf of the inclusion proof, and the check reads it from there. */
export function joinEpochBlock(r: EpochBlockRecord, closing: { write: Record<string, unknown> }, opening: { calldata: string } | null): Record<string, unknown> {
  const evidence: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(closing.write)) if (k !== "rawTx") evidence[k] = v;
  return {
    format: EPOCH_PUBLICATION_KEY, epochId: r.epochId, counter: r.counter, chainHashB64: r.chainHashB64, leafIndex: r.leafIndex, path: r.path,
    closedBy: evidence, openedBy: r.openedBy && opening ? { calldata: opening.calldata } : null,
  };
}
