// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * The host's side of a TOT's public floor (enclave v14, record version bitgraph/slot/2).
 *
 * The host listens to a public chain's new blocks and keeps only the newest one, in memory. When a bind is about to
 * be sent to the enclave, the newest block goes with it as the floor: its network, number and hash. The enclave
 * checks the floor's form and signs it into the TOT; it has no network and cannot check the block.
 *
 * Three rules, all kept here:
 *
 *   - A receipt never waits. `current()` reads memory and returns at once; no bind ever triggers a network call.
 *   - A stale floor is no floor. A block the host first heard of more than `maxAgeMs` ago is not handed out; the
 *     bind goes without a floor and makes a bitgraph/slot/1 record. Age is measured on this process's own
 *     monotonic clock from the moment the block arrived, never against the block's time or a wall clock.
 *   - The floor comes from the chain's nodes, never from an API caller. Nothing in a request reaches this module.
 *
 * The feed is a WebSocket subscription to newHeads. When no feed is delivering, the newest block is asked for once
 * a second over HTTP instead. Both name several nodes and move to the next when one fails.
 */

export const FLOOR_NETWORK_BASE = "eip155:8453";

export interface Floor {
  network: string;
  /** The block's number, a decimal string. */
  number: string;
  /** The block's 32-byte hash, standard base64 with padding. */
  hashB64: string;
}

export interface FloorStatus {
  on: boolean;
  network: string;
  /** The newest block held, or null when none has arrived. */
  number: string | null;
  /** Milliseconds since that block arrived, or null. */
  ageMs: number | null;
  /** Whether a bind made now would carry it. */
  fresh: boolean;
  /** Where the newest block came from. */
  via: "feed" | "poll" | null;
  /** How many binds were given a floor, and how many went without because none was fresh. */
  given: number;
  withheld: number;
}

/** A minimal view of the `ws` package's socket, which is all this module uses. */
interface FeedSocket {
  on(event: string, listener: (...args: unknown[]) => void): void;
  send(data: string): void;
  terminate(): void;
}

export interface FloorSourceOptions {
  network?: string;
  /** WebSocket nodes to subscribe to, tried in order. */
  wsUrls: string[];
  /** HTTP nodes to ask when no feed is delivering, tried in order. */
  rpcUrls: string[];
  /** A block older than this, counted from its arrival, is not handed out. Default 2000. */
  maxAgeMs?: number;
  /** A monotonic clock in milliseconds. Default performance.now. */
  now?: () => number;
  log?: (line: string) => void;
  /** Opens a feed socket. Default: the `ws` package, loaded on first use. */
  openSocket?: (url: string) => Promise<FeedSocket>;
  fetcher?: typeof fetch;
}

const HASH_HEX = /^0x[0-9a-fA-F]{64}$/;
const QUANTITY_HEX = /^0x(0|[1-9a-fA-F][0-9a-fA-F]{0,15})$/;

/** A block header as a node reports it, read strictly: a number and a 32-byte hash, or nothing. */
export function readHead(header: unknown): { number: bigint; hashB64: string } | null {
  if (header === null || typeof header !== "object") return null;
  const h = header as Record<string, unknown>;
  if (typeof h["number"] !== "string" || !QUANTITY_HEX.test(h["number"])) return null;
  if (typeof h["hash"] !== "string" || !HASH_HEX.test(h["hash"])) return null;
  return { number: BigInt(h["number"]), hashB64: Buffer.from(h["hash"].slice(2), "hex").toString("base64") };
}

export class FloorSource {
  readonly #network: string;
  readonly #wsUrls: string[];
  readonly #rpcUrls: string[];
  readonly #maxAgeMs: number;
  readonly #now: () => number;
  readonly #log: (line: string) => void;
  readonly #openSocket: (url: string) => Promise<FeedSocket>;
  readonly #fetch: typeof fetch;

  #head: { number: bigint; hashB64: string; at: number; via: "feed" | "poll" } | null = null;
  #socket: FeedSocket | null = null;
  #feedAt = -Infinity;
  #wsIndex = 0;
  #rpcIndex = 0;
  #running = false;
  #timers: Array<ReturnType<typeof setInterval>> = [];
  #reconnect: ReturnType<typeof setTimeout> | null = null;
  #polling = false;
  #given = 0;
  #withheld = 0;

  constructor(opts: FloorSourceOptions) {
    this.#network = opts.network ?? FLOOR_NETWORK_BASE;
    this.#wsUrls = opts.wsUrls;
    this.#rpcUrls = opts.rpcUrls;
    this.#maxAgeMs = opts.maxAgeMs ?? 2000;
    this.#now = opts.now ?? (() => performance.now());
    this.#log = opts.log ?? (() => undefined);
    this.#openSocket = opts.openSocket ?? defaultOpenSocket;
    this.#fetch = opts.fetcher ?? fetch;
  }

  /** The floor a bind made now carries, or undefined when no block is fresh enough. Reads memory; never waits. */
  current(): Floor | undefined {
    const h = this.#head;
    if (h === null || this.#now() - h.at > this.#maxAgeMs) { this.#withheld++; return undefined; }
    this.#given++;
    return { network: this.#network, number: h.number.toString(10), hashB64: h.hashB64 };
  }

  status(): FloorStatus {
    const h = this.#head;
    const ageMs = h ? Math.round(this.#now() - h.at) : null;
    return {
      on: this.#running, network: this.#network,
      number: h ? h.number.toString(10) : null, ageMs,
      fresh: ageMs !== null && ageMs <= this.#maxAgeMs,
      via: h ? h.via : null, given: this.#given, withheld: this.#withheld,
    };
  }

  /**
   * A block a node reported. Kept when it is newer than the one held, or stands at the same height with another
   * hash (the chain replaced its newest block). An older height is ignored.
   */
  note(header: unknown, via: "feed" | "poll"): boolean {
    const b = readHead(header);
    if (b === null) return false;
    const h = this.#head;
    if (h !== null && (b.number < h.number || (b.number === h.number && b.hashB64 === h.hashB64))) return false;
    this.#head = { ...b, at: this.#now(), via };
    return true;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    if (this.#wsUrls.length > 0) void this.#connect();
    // Once a second: ask over HTTP when no feed has delivered for a second and a half, and drop a feed that has
    // gone quiet for five seconds so the next node is tried.
    this.#timers.push(setInterval(() => {
      const quiet = this.#now() - this.#feedAt;
      if (quiet > 1500) void this.#poll();
      if (quiet > 5000 && this.#socket !== null) { this.#log("feed quiet for 5 s, reconnecting"); this.#drop(); }
    }, 1000));
    for (const t of this.#timers) (t as { unref?: () => void }).unref?.();
  }

  stop(): void {
    this.#running = false;
    for (const t of this.#timers) clearInterval(t);
    this.#timers = [];
    if (this.#reconnect) clearTimeout(this.#reconnect);
    this.#reconnect = null;
    try { this.#socket?.terminate(); } catch { /* already gone */ }
    this.#socket = null;
  }

  #drop(): void {
    const s = this.#socket;
    this.#socket = null;
    try { s?.terminate(); } catch { /* already gone */ }
    if (!this.#running || this.#reconnect) return;
    this.#wsIndex = (this.#wsIndex + 1) % Math.max(1, this.#wsUrls.length);
    this.#reconnect = setTimeout(() => { this.#reconnect = null; void this.#connect(); }, 1000);
    (this.#reconnect as { unref?: () => void }).unref?.();
  }

  async #connect(): Promise<void> {
    if (!this.#running || this.#socket !== null || this.#wsUrls.length === 0) return;
    const url = this.#wsUrls[this.#wsIndex % this.#wsUrls.length]!;
    let socket: FeedSocket;
    try {
      socket = await this.#openSocket(url);
    } catch (e) {
      this.#log(`feed ${hostOf(url)} did not open: ${e instanceof Error ? e.message : String(e)}`);
      this.#drop();
      return;
    }
    if (!this.#running) { try { socket.terminate(); } catch { /* gone */ } return; }
    this.#socket = socket;
    this.#feedAt = this.#now(); // give a new feed its five seconds before it is judged quiet
    socket.on("open", () => {
      this.#log(`feed ${hostOf(url)} open`);
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_subscribe", params: ["newHeads"] }));
    });
    socket.on("message", (data: unknown) => {
      if (this.#socket !== socket) return;
      let msg: unknown;
      try { msg = JSON.parse(String(data)); } catch { return; }
      const m = msg as { method?: unknown; params?: { result?: unknown } };
      if (m.method !== "eth_subscription") return;
      this.#feedAt = this.#now();
      this.note(m.params?.result, "feed");
    });
    const gone = (why: string) => {
      if (this.#socket !== socket) return;
      this.#log(`feed ${hostOf(url)} ${why}`);
      this.#drop();
    };
    socket.on("close", () => gone("closed"));
    socket.on("error", (e: unknown) => gone(`error: ${e instanceof Error ? e.message : String(e)}`));
  }

  async #poll(): Promise<void> {
    if (this.#polling || this.#rpcUrls.length === 0) return;
    this.#polling = true;
    const url = this.#rpcUrls[this.#rpcIndex % this.#rpcUrls.length]!;
    try {
      const r = await this.#fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] }),
        signal: AbortSignal.timeout(1500),
      });
      const j = (await r.json()) as { result?: unknown };
      if (!r.ok || readHead(j.result) === null) throw new Error(`HTTP ${r.status}`);
      this.note(j.result, "poll");
    } catch {
      this.#rpcIndex = (this.#rpcIndex + 1) % this.#rpcUrls.length;
    } finally {
      this.#polling = false;
    }
  }
}

/** A node's host name, for the log: an address can carry a key in its path. */
function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return "node"; }
}

async function defaultOpenSocket(url: string): Promise<FeedSocket> {
  // The `ws` package, loaded only when a feed is opened. It is not a build input of anything else here.
  const mod = (await import("ws" as string)) as { default?: new (u: string) => FeedSocket; WebSocket?: new (u: string) => FeedSocket };
  const Ctor = mod.WebSocket ?? mod.default;
  if (!Ctor) throw new Error("the ws package has no WebSocket");
  return new Ctor(url);
}

/** A comma-separated list from the environment, trimmed, empty entries dropped. */
export function listFromEnv(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined) return fallback;
  return value.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}
