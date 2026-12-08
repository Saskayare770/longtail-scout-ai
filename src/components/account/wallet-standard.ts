/**
 * The app side of the Wallet Standard registration protocol, written out here
 * instead of pulling in the @wallet-standard packages:
 *
 * - a wallet that loads after the app dispatches `wallet-standard:register-wallet`
 *   with a callback, which the app calls with its `{ register }` API;
 * - a wallet that loaded first listens for `wallet-standard:app-ready`, which
 *   the app dispatches once with the same API.
 *
 * Only wallets that can connect (`standard:connect`) and sign a message
 * (`solana:signMessage`) on a Solana chain are kept. Everything a wallet hands
 * over is treated as untrusted: shapes are checked defensively and the only
 * wallet methods ever called are `connect` and `signMessage` — never a
 * transaction.
 */

/** Minimal signer the sign-in flow needs. Only connect and signMessage are ever called. */
export interface SolanaWallet {
  connect(): Promise<unknown>;
  publicKey?: { toBase58(): string } | null;
  signMessage(message: Uint8Array, display?: "utf8"): Promise<{ signature: Uint8Array } | Uint8Array>;
}

export interface NamedWallet {
  name: string;
  wallet: SolanaWallet;
}

export const REGISTER_WALLET_EVENT = "wallet-standard:register-wallet";
export const APP_READY_EVENT = "wallet-standard:app-ready";

/** Solana addresses are base58, 32–44 characters. */
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOLANA_CHAIN = /^solana:[a-z0-9-]+$/i;
/** A page lists a handful of wallets; anything beyond this is noise (or abuse). */
const MAX_WALLETS = 16;
const MAX_ACCOUNTS = 50;
const MAX_NAME_LENGTH = 40;

type Indexable = Record<string, unknown>;

const isObject = (value: unknown): value is Indexable =>
  (typeof value === "object" || typeof value === "function") && value !== null;

const isSolanaChain = (value: unknown) => typeof value === "string" && SOLANA_CHAIN.test(value);

/** Control, zero-width and bidi-override characters, plus "|" (the UI snapshot separator). */
function unsafeChar(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff ||
    code === 0x7c
  );
}

/**
 * A display name from wallet-controlled text: unsafe characters replaced,
 * whitespace collapsed, length capped. Empty means unusable.
 */
export function cleanWalletName(value: unknown): string {
  if (typeof value !== "string") return "";
  let cleaned = "";
  for (const char of value.slice(0, MAX_NAME_LENGTH * 4)) cleaned += unsafeChar(char.codePointAt(0) ?? 0) ? " " : char;
  return [...cleaned.replace(/\s+/g, " ").trim()].slice(0, MAX_NAME_LENGTH).join("").trim();
}

/** Same wallet, different spelling: "Phantom" / "phantom" / " Phantom ". */
const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, "");

interface ConnectFeature {
  connect(): Promise<unknown>;
}

interface SignMessageFeature {
  signMessage(input: { account: object; message: Uint8Array }): Promise<unknown>;
}

function featureWith<T>(features: Indexable, id: string, method: string): T | null {
  const feature = features[id];
  return isObject(feature) && typeof feature[method] === "function" ? (feature as unknown as T) : null;
}

/** The Solana address of a wallet account, or null when it is not one. */
function addressOf(account: unknown): string | null {
  if (!isObject(account)) return null;
  const address = account.address;
  return typeof address === "string" && SOLANA_ADDRESS.test(address) ? address : null;
}

/** First account with a valid address that is not limited to another chain. */
function pickAccount(accounts: unknown): { account: object; address: string } | null {
  if (!Array.isArray(accounts)) return null;
  for (const account of accounts.slice(0, MAX_ACCOUNTS)) {
    const address = addressOf(account);
    if (!address) continue;
    const chains = (account as Indexable).chains;
    if (Array.isArray(chains) && chains.length > 0 && !chains.some(isSolanaChain)) continue;
    return { account: account as object, address };
  }
  return null;
}

/** Non-empty signature bytes from a wallet answer; accepts a Uint8Array made in another realm. */
export function signatureBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value.length > 0 ? value : null;
  if (Object.prototype.toString.call(value) !== "[object Uint8Array]") return null;
  const view = value as Uint8Array;
  return view.byteLength > 0 ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength) : null;
}

/**
 * Wraps a Wallet Standard wallet as a sign-in option, or returns null when it
 * cannot sign a message on Solana. Reading a wallet property can run wallet
 * code (getters), so the whole check is guarded.
 */
export function adaptStandardWallet(candidate: unknown): NamedWallet | null {
  if (!isObject(candidate)) return null;
  const source: Indexable = candidate;
  let name: string;
  let connectFeature: ConnectFeature;
  let signFeature: SignMessageFeature;
  try {
    name = cleanWalletName(candidate.name);
    const chains = candidate.chains;
    const features = candidate.features;
    if (!name || !Array.isArray(chains) || !chains.some(isSolanaChain) || !isObject(features)) return null;
    const connect = featureWith<ConnectFeature>(features, "standard:connect", "connect");
    const sign = featureWith<SignMessageFeature>(features, "solana:signMessage", "signMessage");
    if (!connect || !sign) return null;
    connectFeature = connect;
    signFeature = sign;
  } catch {
    return null;
  }

  let connected: { account: object; address: string } | null = null;
  const wallet: SolanaWallet = {
    async connect() {
      connected = null;
      const output: unknown = await connectFeature.connect();
      connected = pickAccount(isObject(output) ? output.accounts : null) ?? pickAccount(source.accounts);
      if (!connected) throw new Error("The wallet did not share a Solana account.");
    },
    get publicKey() {
      const address = connected?.address;
      return address ? { toBase58: () => address } : null;
    },
    async signMessage(message: Uint8Array) {
      if (!connected) throw new Error("The wallet is not connected.");
      // The account object is passed back exactly as the wallet gave it: wallets compare by identity.
      const outputs: unknown = await signFeature.signMessage({ account: connected.account, message });
      const first: unknown = Array.isArray(outputs) ? outputs[0] : null;
      const signature = signatureBytes(isObject(first) ? first.signature : null);
      if (!signature) throw new Error("The wallet did not return a signature.");
      return { signature };
    },
  };
  return { name, wallet };
}

/**
 * Injected wallets first (they are what desktop sign-in has always used), then
 * Wallet Standard wallets whose name is not listed yet.
 */
export function mergeWallets(injected: readonly NamedWallet[], standard: readonly NamedWallet[]): NamedWallet[] {
  const merged: NamedWallet[] = [];
  const seen = new Set<string>();
  for (const option of [...injected, ...standard]) {
    const key = nameKey(option.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(option);
  }
  return merged;
}

export interface WalletRegistry {
  /** Starts listening and announces the app (once; later calls do nothing). */
  start(): void;
  /** Registered sign-in capable wallets, in registration order. Same array until something changes. */
  wallets(): readonly NamedWallet[];
  subscribe(listener: () => void): () => void;
}

/**
 * An `app-ready` event whose propagation cannot be stopped, so one wallet's
 * listener cannot hide the app from the others.
 */
function appReadyEvent(detail: unknown): Event {
  const event = new CustomEvent(APP_READY_EVENT, { detail, bubbles: false, cancelable: false, composed: false });
  const refuse = () => {
    throw new Error(`${APP_READY_EVENT} cannot be stopped or cancelled`);
  };
  Object.defineProperties(event, {
    preventDefault: { value: refuse },
    stopPropagation: { value: refuse },
    stopImmediatePropagation: { value: refuse },
  });
  return event;
}

export function createWalletRegistry(target: EventTarget): WalletRegistry {
  const entries = new Map<object, NamedWallet>();
  const listeners = new Set<() => void>();
  let list: readonly NamedWallet[] = [];
  let started = false;

  const emit = () => {
    list = [...entries.values()];
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A failing listener must not stop the others.
      }
    }
  };

  /** The API handed to wallets. Only `register` matters to them; `get`/`on` exist so a probing wallet does not throw. */
  const api = Object.freeze({
    register(...wallets: unknown[]): () => void {
      const added: object[] = [];
      for (const raw of wallets) {
        if (entries.size >= MAX_WALLETS) break;
        if (!isObject(raw) || entries.has(raw)) continue;
        const option = adaptStandardWallet(raw);
        if (!option) continue;
        entries.set(raw, option);
        added.push(raw);
      }
      if (added.length) emit();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        let removed = false;
        for (const raw of added) removed = entries.delete(raw) || removed;
        if (removed) emit();
      };
    },
    get: (): readonly object[] => [...entries.keys()],
    on: (): (() => void) => () => undefined,
  });

  const onRegister = (event: Event) => {
    const callback: unknown = (event as CustomEvent<unknown>).detail;
    if (typeof callback !== "function") return;
    try {
      callback(api);
    } catch {
      // A broken wallet must not break sign-in for the others.
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      try {
        target.addEventListener(REGISTER_WALLET_EVENT, onRegister);
      } catch {
        // Nothing to listen on: no wallets will be discovered.
      }
      try {
        target.dispatchEvent(appReadyEvent(api));
      } catch {
        // A wallet listener threw; the ones before it have registered.
      }
    },
    wallets: () => list,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

let shared: WalletRegistry | null = null;

/** The page's registry, started on first use. Null on the server. */
export function standardWalletRegistry(): WalletRegistry | null {
  if (typeof window === "undefined") return null;
  shared ??= createWalletRegistry(window);
  shared.start();
  return shared;
}

/** Calls `onChange` whenever a Wallet Standard wallet registers or leaves. */
export function watchStandardWallets(onChange: () => void): () => void {
  return standardWalletRegistry()?.subscribe(onChange) ?? (() => undefined);
}
