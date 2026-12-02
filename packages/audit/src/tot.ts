// Copyright (c) 2024-2026 Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * The reference check for the bitgraph-tot-v1 receipt format (spec/BITGRAPH-TOT-1.md).
 *
 * Two checks, as the spec defines them:
 *
 *   verifyTotReceipt   one receipt: its form (section 7, R1), then the full attested check that every BitGraph tool
 *                      runs (verifyAttested in @mikeargento/bitgraph-verify: the TOT and its binding, the count order,
 *                      both signatures, the Nitro document, its binding to this receipt, the measurement, and the
 *                      file when given), limited to the measurements this format accepts.
 *   checkSpentOnce     a set of receipts: refused when two different receipts spend one TOT (section 8). One receipt
 *                      on its own cannot show this, so it is a check over the set. It counts every receipt whose two
 *                      signatures and TOT binding hold (R2 to R6), attested or not: a key that signed one TOT into two
 *                      receipts has spent it twice whoever holds the key, and a receipt whose signatures fail is
 *                      nobody's and cannot refuse another.
 */

import {
  verifyAttested, verifyProofIntegrity, createVerificationContext, computeSignedBodyHash, computeSlotRecordHash, buildSignedBody,
  type BitGraphProof, type NitroCheck,
} from "@mikeargento/bitgraph-verify";

/** The format's name. */
export const TOT_FORMAT = "bitgraph-tot-v1";

/** The enclave measurements (PCR0, lowercase hex) this format accepts by default: the v13 image. */
export const TOT_V1_MEASUREMENTS: readonly string[] = Object.freeze([
  "adaad0bef62292d35197ae8db19e40685229f1a1e6070a7c77a148c4ada88ee66a1ca50819eebc2017c6716a49f2692f",
]);

export interface TotVerdict {
  verdict: "ACCEPT" | "REJECT";
  /** Why it was refused; absent on ACCEPT. */
  reason?: string;
  /** Whether a file was compared with the receipt's digest. */
  file: "compared" | "not-compared";
  /** The attestation document's own time, when the receipt was accepted (ISO 8601). */
  attestedAt?: string;
  /** The attestation's checks, in order, when the document was read. */
  checks: NitroCheck[];
}

const B64_32 = (s: unknown): boolean => {
  if (typeof s !== "string") return false;
  {
    const b = Buffer.from(s, "base64");
    return b.length === 32 && b.toString("base64") === s;
  }
};
const DEC = /^(0|[1-9][0-9]*)$/;
const HEX96 = /^[0-9a-f]{96}$/;
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** R1, the receipt's form: every field this format requires, in the shape it requires. Null when it is in form. */
export function totFormProblem(receipt: unknown): string | null {
  if (!isObject(receipt)) return "the receipt is not a JSON object";
  const r = receipt;
  if (r["version"] !== "bitgraph/1") return 'version must be "bitgraph/1"';
  const a = r["artifact"];
  if (!isObject(a) || a["hashAlg"] !== "sha256" || !B64_32(a["digestB64"])) return "artifact must be {hashAlg: \"sha256\", digestB64: 32 bytes in canonical base64}";
  const c = r["commit"];
  if (!isObject(c)) return "commit is missing";
  if (c["atomic"] !== true) return "commit.atomic must be true";
  if (!B64_32(c["nonceB64"])) return "commit.nonceB64 must be 32 bytes in canonical base64";
  if (typeof c["counter"] !== "string" || !DEC.test(c["counter"])) return "commit.counter must be a decimal string";
  if (typeof c["slotCounter"] !== "string" || !DEC.test(c["slotCounter"])) return "commit.slotCounter must be a decimal string";
  if (!B64_32(c["slotHashB64"])) return "commit.slotHashB64 must be 32 bytes in canonical base64";
  if (!B64_32(c["epochId"])) return "commit.epochId must be 32 bytes in canonical base64";
  if (c["prevB64"] !== undefined && !B64_32(c["prevB64"])) return "commit.prevB64, when present, must be 32 bytes in canonical base64";
  if (c["chainId"] !== "bitgraph:main") return 'commit.chainId must be "bitgraph:main"';
  const s = r["signer"];
  if (!isObject(s) || !B64_32(s["publicKeyB64"]) || typeof s["signatureB64"] !== "string") return "signer must carry publicKeyB64 (32 bytes) and signatureB64";
  const e = r["environment"];
  if (!isObject(e)) return "environment is missing";
  if (e["enforcement"] !== "measured-tee") return 'environment.enforcement must be "measured-tee"';
  if (typeof e["measurement"] !== "string" || !HEX96.test(e["measurement"])) return "environment.measurement must be 96 lowercase hex characters";
  const at = e["attestation"];
  if (!isObject(at) || at["format"] !== "aws-nitro" || typeof at["reportB64"] !== "string" || at["reportB64"].length === 0) return 'environment.attestation must be {format: "aws-nitro", reportB64}';
  const t = r["slotAllocation"];
  if (!isObject(t)) return "slotAllocation (the TOT) is missing";
  if (t["version"] !== "bitgraph/slot/1") return 'slotAllocation.version must be "bitgraph/slot/1"';
  if (typeof t["counter"] !== "string" || !DEC.test(t["counter"])) return "slotAllocation.counter must be a decimal string";
  if (t["time"] !== undefined) return "slotAllocation.time must be absent";
  if (!B64_32(t["nonceB64"]) || !B64_32(t["epochId"]) || !B64_32(t["publicKeyB64"])) return "slotAllocation.nonceB64, epochId and publicKeyB64 must each be 32 bytes in canonical base64";
  if (t["chainId"] !== "bitgraph:main") return 'slotAllocation.chainId must be "bitgraph:main"';
  if (typeof t["signatureB64"] !== "string") return "slotAllocation.signatureB64 is missing";
  return null;
}

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** R2: a signed record holds only strings, booleans and objects, with printable ASCII in every key and string. */
function recordProblem(value: unknown, path: string): string | null {
  if (typeof value === "boolean") return null;
  if (typeof value === "string") return PRINTABLE_ASCII.test(value) ? null : `${path} holds a character outside printable ASCII`;
  if (!isObject(value)) return `${path} is not a string, boolean or object`;
  for (const [k, v] of Object.entries(value)) {
    if (!PRINTABLE_ASCII.test(k)) return `${path} has a key outside printable ASCII`;
    const p = recordProblem(v, `${path}.${k}`);
    if (p) return p;
  }
  return null;
}

/** The check of one receipt, with the file when it is given. */
export async function verifyTotReceipt(opts: {
  receipt: unknown;
  file?: Uint8Array;
  /** The accepted measurements. Default: TOT_V1_MEASUREMENTS. */
  measurements?: readonly string[];
  /** A different root certificate (DER), for tests against a non-AWS chain. */
  rootDer?: Uint8Array;
}): Promise<TotVerdict> {
  const file = opts.file !== undefined ? "compared" : "not-compared";
  const form = totFormProblem(opts.receipt);
  if (form) return { verdict: "REJECT", reason: `R1 form: ${form}`, file, checks: [] };
  const p = opts.receipt as BitGraphProof;
  const { signatureB64: _sig, ...totBody } = p.slotAllocation as unknown as Record<string, unknown>;
  const records = recordProblem(buildSignedBody(p), "the signed body") ?? recordProblem(totBody, "the TOT body");
  if (records) return { verdict: "REJECT", reason: `R2 canonical records: ${records}`, file, checks: [] };
  const r = await verifyAttested({
    proof: opts.receipt as BitGraphProof,
    ...(opts.file !== undefined ? { bytes: opts.file } : {}),
    pcr0: opts.measurements ?? TOT_V1_MEASUREMENTS,
    ...(opts.rootDer ? { rootDer: opts.rootDer } : {}),
  });
  if (!r.valid) return { verdict: "REJECT", reason: r.reason ?? "the receipt does not verify", file, checks: r.checks };
  return {
    verdict: "ACCEPT",
    file,
    ...(r.attestedAtMs !== null ? { attestedAt: new Date(r.attestedAtMs).toISOString() } : {}),
    checks: r.checks,
  };
}

/** The set rule's reasons: two receipts spend one TOT, or two TOTs claim one position. */
export type SpentTwiceCode = "DUPLICATE_TOT" | "DUPLICATE_TOT_POSITION";

export interface SpentTwice {
  /** DUPLICATE_TOT: the receipts carry the same TOT. DUPLICATE_TOT_POSITION: different TOTs at one position (the same
   *  key, epoch, chain and count). */
  code: SpentTwiceCode;
  /** The indexes, in the set given, of the receipts that spend it. */
  receipts: number[];
}

/**
 * The set check (section 8): every TOT is spent once. Two receipts that differ in their signed bodies and carry the same
 * TOT, or two different TOTs at one position (the same key, epoch, chain and count), are refused together. The same
 * receipt given twice is one receipt, not two. Only receipts whose signatures and TOT binding hold are counted.
 */
export async function checkSpentOnce(receipts: readonly unknown[]): Promise<{ verdict: "ACCEPT" | "REJECT"; reason?: SpentTwiceCode; spentTwice: SpentTwice[]; counted: number[] }> {
  const byTot = new Map<string, Map<string, number[]>>();
  const byPosition = new Map<string, Map<string, number[]>>();
  const add = (m: Map<string, Map<string, number[]>>, key: string, body: string, i: number): void => {
    const bodies = m.get(key) ?? new Map<string, number[]>();
    const list = bodies.get(body) ?? [];
    list.push(i);
    bodies.set(body, list);
    m.set(key, bodies);
  };
  const counted: number[] = [];
  for (const [i, r] of receipts.entries()) {
    if (!isObject(r) || !isObject(r["slotAllocation"]) || !isObject(r["commit"]) || r["commit"]["atomic"] !== true) continue;
    const p = r as unknown as BitGraphProof;
    const ok = await verifyProofIntegrity({ proof: p, trustAnchors: { requireAtomic: true }, context: createVerificationContext() });
    if (!ok.valid) continue;
    counted.push(i);
    const t = p.slotAllocation!;
    const body = computeSignedBodyHash(p);
    const totHash = Buffer.from(computeSlotRecordHash(t)).toString("base64");
    add(byTot, totHash, body, i);
    add(byPosition, `${t.publicKeyB64}|${t.epochId}|${t.chainId ?? ""}|${t.counter}`, `${totHash}|${body}`, i);
  }
  const spentTwice: SpentTwice[] = [];
  for (const bodies of byTot.values()) {
    if (bodies.size > 1) spentTwice.push({ code: "DUPLICATE_TOT", receipts: [...bodies.values()].map((l) => l[0]!).sort((a, b) => a - b) });
  }
  for (const bodies of byPosition.values()) {
    const tots = new Set([...bodies.keys()].map((k) => k.split("|")[0]));
    if (tots.size > 1) spentTwice.push({ code: "DUPLICATE_TOT_POSITION", receipts: [...bodies.values()].map((l) => l[0]!).sort((a, b) => a - b) });
  }
  const first = spentTwice[0];
  return first ? { verdict: "REJECT", reason: first.code, spentTwice, counted } : { verdict: "ACCEPT", spentTwice, counted };
}
