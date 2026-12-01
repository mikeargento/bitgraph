import { NextResponse } from "next/server";
import { getObjectText, listKeysUnderPrefix } from "@/lib/s3";
import { EPOCH_PUBLICATION_KEY, GENESIS_FORMAT, PUBLICATION_METADATA_KEY, floorKey, joinEpochBlock, publicationKey, type EpochBlockRecord } from "@/lib/publication";

// GET /api/publication?epoch=<base64 or base64url>&counter=<count>: the BitGraph's bitgraph-publication/1 block (its
// path to its hour's root on Base, the write's evidence and its floor), once its hour is published. 404 until then.
// A block never changes once written, so a found one is cached for good; a miss is not cached, since the hour's write
// may land a minute later. With &kind=floor: the record of a floor BitGraph (the note it binds and the write it names),
// 404 for any BitGraph that is not a floor.
//
// Under epoch genesis the record is a bitgraph-publication/2 record naming the genesis records that hold the evidence;
// it is joined here into the block the offline check takes (checkEpochPublication). With &kind=floor an epoch's genesis
// BitGraph answers too, with the write that carries its receipt. With &kind=genesis (no counter needed): the record of
// the BitGraph the epoch published on Base at its start, 404 for an epoch that has none.

const GENESIS_KEY = /^publication\/genesis\/[A-Za-z0-9_-]{43}\/[0-9]{12}-[0-9a-f]{16}\.json$/;
async function genesisRecord(key: unknown): Promise<{ write: Record<string, unknown>; calldata: string } | null> {
  if (typeof key !== "string" || !GENESIS_KEY.test(key)) return null;
  const text = await getObjectText(key);
  if (!text) return null;
  try {
    const r = JSON.parse(text) as { format?: string; write?: Record<string, unknown>; calldata?: string };
    return r.format === GENESIS_FORMAT && r.write && typeof r.calldata === "string" ? { write: r.write, calldata: r.calldata } : null;
  } catch { return null; }
}

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<NextResponse> {
  const url = new URL(req.url);
  const epoch = (url.searchParams.get("epoch") ?? "").trim();
  const counter = (url.searchParams.get("counter") ?? "").trim();
  if (url.searchParams.get("kind") === "genesis" && /^[A-Za-z0-9+/_-]{43}=?$/.test(epoch)) {
    // An epoch has a handful of records here at most (one under epoch genesis, one an hour before it): the first that is
    // a genesis record is the epoch's.
    const safe = epoch.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    for (const key of (await listKeysUnderPrefix(`publication/floors/${safe}/`, 50)).sort()) {
      const text = await getObjectText(key);
      try {
        const r = text ? (JSON.parse(text) as { format?: string }) : null;
        if (r?.format === GENESIS_FORMAT) return NextResponse.json(r, { headers: { "Cache-Control": "public, max-age=31536000, immutable" } });
      } catch { /* not a record; try the next */ }
    }
    return NextResponse.json({ error: "no genesis for this epoch" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(epoch) || !/^[1-9][0-9]{0,11}$/.test(counter)) {
    return NextResponse.json({ error: "give epoch (base64 or base64url) and counter (a count)" }, { status: 400 });
  }
  const floor = url.searchParams.get("kind") === "floor";
  const text = await getObjectText(floor ? floorKey(epoch, counter) : publicationKey(epoch, counter));
  if (!text) return NextResponse.json({ error: "not published yet" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  let block: unknown;
  try { block = JSON.parse(text); } catch { return NextResponse.json({ error: "unreadable" }, { status: 500 }); }
  const format = (block as { format?: string }).format;
  const immutable = { headers: { "Cache-Control": "public, max-age=31536000, immutable" } };
  if (floor) {
    if (format !== "bitgraph-hour-floor/1" && format !== GENESIS_FORMAT) return NextResponse.json({ error: "unreadable" }, { status: 500 });
    return NextResponse.json(block, immutable);
  }
  if (format === EPOCH_PUBLICATION_KEY) {
    const r = block as EpochBlockRecord;
    const closing = await genesisRecord(r.closedBy?.key);
    const opening = r.openedBy ? await genesisRecord(r.openedBy.key) : null;
    if (!closing || (r.openedBy && !opening)) return NextResponse.json({ error: "unreadable" }, { status: 500 });
    return NextResponse.json(joinEpochBlock(r, closing, opening), immutable);
  }
  if (format !== PUBLICATION_METADATA_KEY) return NextResponse.json({ error: "unreadable" }, { status: 500 });
  return NextResponse.json(block, immutable);
}
