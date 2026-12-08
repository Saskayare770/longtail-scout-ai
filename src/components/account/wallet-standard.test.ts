// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adaptStandardWallet,
  APP_READY_EVENT,
  cleanWalletName,
  createWalletRegistry,
  mergeWallets,
  REGISTER_WALLET_EVENT,
  type NamedWallet,
} from "@/components/account/wallet-standard";
import { findWallets, signInWithWallet } from "@/components/account/auth-client";

const ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const SIGNATURE = new Uint8Array(64).fill(7);

/** An invented Wallet Standard wallet; spies show which wallet methods were called. */
function fakeWallet(name = "Glow", overrides: Record<string, unknown> = {}) {
  const account = { address: ADDRESS, publicKey: new Uint8Array(32), chains: ["solana:mainnet"], features: ["solana:signMessage"] };
  const connect = vi.fn(async () => ({ accounts: [account] }));
  const signMessage = vi.fn(async (input: { account: unknown; message: Uint8Array }) => [
    { signedMessage: input.message, signature: SIGNATURE },
  ]);
  const signTransaction = vi.fn();
  const disconnect = vi.fn();
  const wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,PHN2Zy8+",
    chains: ["solana:mainnet", "solana:devnet"],
    accounts: [] as unknown[],
    features: {
      "standard:connect": { version: "1.0.0", connect },
      "standard:disconnect": { version: "1.0.0", disconnect },
      "solana:signMessage": { version: "1.0.0", signMessage },
      "solana:signTransaction": { version: "1.0.0", signTransaction },
    },
    ...overrides,
  };
  return { wallet, account, connect, signMessage, signTransaction, disconnect };
}

type RegisterApi = { register: (...wallets: unknown[]) => () => void };

/** What a wallet does on its side of the protocol (as @wallet-standard/wallet's registerWallet does). */
function walletSideRegister(target: EventTarget, wallet: unknown) {
  let unregister = () => undefined as void;
  const callback = (api: RegisterApi) => {
    unregister = api.register(wallet);
  };
  const onAppReady = (event: Event) => callback((event as CustomEvent<RegisterApi>).detail);
  target.dispatchEvent(new CustomEvent(REGISTER_WALLET_EVENT, { detail: callback }));
  target.addEventListener(APP_READY_EVENT, onAppReady);
  return () => {
    target.removeEventListener(APP_READY_EVENT, onAppReady);
    unregister();
  };
}

const names = (options: readonly NamedWallet[]) => options.map((option) => option.name);

describe("Wallet Standard registration", () => {
  it("picks up a wallet that loaded before the app (app-ready)", () => {
    const target = new EventTarget();
    walletSideRegister(target, fakeWallet().wallet);
    const registry = createWalletRegistry(target);
    expect(registry.wallets()).toEqual([]);
    registry.start();
    expect(names(registry.wallets())).toEqual(["Glow"]);
  });

  it("picks up a wallet that loads after the app (register-wallet) and notifies", () => {
    const target = new EventTarget();
    const registry = createWalletRegistry(target);
    const listener = vi.fn();
    registry.subscribe(listener);
    registry.start();
    walletSideRegister(target, fakeWallet().wallet);
    expect(names(registry.wallets())).toEqual(["Glow"]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("announces itself once, however often it is started", () => {
    const target = new EventTarget();
    const announced = vi.fn();
    target.addEventListener(APP_READY_EVENT, announced);
    const registry = createWalletRegistry(target);
    registry.start();
    registry.start();
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it("lists the same wallet object once and forgets it when it unregisters", () => {
    const target = new EventTarget();
    const registry = createWalletRegistry(target);
    registry.start();
    const { wallet } = fakeWallet();
    const stopFirst = walletSideRegister(target, wallet);
    walletSideRegister(target, wallet);
    expect(names(registry.wallets())).toEqual(["Glow"]);
    const listener = vi.fn();
    registry.subscribe(listener);
    stopFirst();
    expect(registry.wallets()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps the wallet list stable between changes", () => {
    const target = new EventTarget();
    const registry = createWalletRegistry(target);
    registry.start();
    walletSideRegister(target, fakeWallet().wallet);
    expect(registry.wallets()).toBe(registry.wallets());
  });

  it("does not let one wallet stop the app-ready event for the others", () => {
    const target = new EventTarget();
    let stopped = true;
    target.addEventListener(APP_READY_EVENT, (event) => {
      try {
        event.stopImmediatePropagation();
      } catch {
        stopped = false;
      }
    });
    walletSideRegister(target, fakeWallet("Glow").wallet);
    const registry = createWalletRegistry(target);
    registry.start();
    expect(stopped).toBe(false);
    expect(names(registry.wallets())).toEqual(["Glow"]);
  });

  it("ignores wallets that cannot sign a message on Solana, and malformed registrations", () => {
    const target = new EventTarget();
    const registry = createWalletRegistry(target);
    registry.start();
    const noSign = fakeWallet("NoSign");
    delete (noSign.wallet.features as Record<string, unknown>)["solana:signMessage"];
    const noConnect = fakeWallet("NoConnect");
    (noConnect.wallet.features as Record<string, unknown>)["standard:connect"] = { version: "1.0.0", connect: "nope" };
    const throwing = {
      name: "Throwing",
      chains: ["solana:mainnet"],
      get features(): unknown {
        throw new Error("boom");
      },
    };
    const rejected = [
      noSign.wallet,
      noConnect.wallet,
      fakeWallet("Sui only", { chains: ["sui:mainnet"] }).wallet,
      fakeWallet("", {}).wallet,
      fakeWallet("Nameless", { name: 42 }).wallet,
      fakeWallet("No chains", { chains: "solana:mainnet" }).wallet,
      throwing,
      null,
      "wallet",
    ];
    for (const wallet of rejected) walletSideRegister(target, wallet);
    // A registration whose detail is not a callback is ignored without throwing.
    expect(() => target.dispatchEvent(new CustomEvent(REGISTER_WALLET_EVENT, { detail: "not a function" }))).not.toThrow();
    expect(registry.wallets()).toEqual([]);
  });
});

describe("Wallet Standard adapter", () => {
  it("connects, shares the address and signs with the wallet's own account object; nothing else is called", async () => {
    const fake = fakeWallet();
    const option = adaptStandardWallet(fake.wallet);
    expect(option?.name).toBe("Glow");
    await option!.wallet.connect();
    expect(option!.wallet.publicKey?.toBase58()).toBe(ADDRESS);
    const message = new TextEncoder().encode("Sign in");
    const signed = await option!.wallet.signMessage(message, "utf8");
    expect(signed).toEqual({ signature: SIGNATURE });
    expect(fake.signMessage).toHaveBeenCalledWith({ account: fake.account, message });
    expect(fake.signMessage.mock.calls[0][0].account).toBe(fake.account);
    expect(fake.signTransaction).not.toHaveBeenCalled();
    expect(fake.disconnect).not.toHaveBeenCalled();
  });

  it("falls back to the wallet's accounts when connect returns none", async () => {
    const fake = fakeWallet();
    fake.connect.mockResolvedValueOnce({ accounts: [] });
    fake.wallet.accounts = [fake.account];
    const option = adaptStandardWallet(fake.wallet)!;
    await option.wallet.connect();
    expect(option.wallet.publicKey?.toBase58()).toBe(ADDRESS);
  });

  it("refuses accounts that are not Solana addresses or belong to another chain", async () => {
    const fake = fakeWallet();
    fake.connect.mockResolvedValueOnce({
      accounts: [
        { address: "0x1234567890abcdef1234567890abcdef12345678" },
        { address: ADDRESS, chains: ["sui:mainnet"] },
      ],
    } as never);
    const option = adaptStandardWallet(fake.wallet)!;
    await expect(option.wallet.connect()).rejects.toThrow();
    expect(option.wallet.publicKey).toBeNull();
    await expect(option.wallet.signMessage(new Uint8Array([1]))).rejects.toThrow();
    expect(fake.signMessage).not.toHaveBeenCalled();
  });

  it("refuses an answer without a signature", async () => {
    const fake = fakeWallet();
    fake.signMessage.mockResolvedValueOnce([]);
    const option = adaptStandardWallet(fake.wallet)!;
    await option.wallet.connect();
    await expect(option.wallet.signMessage(new Uint8Array([1]))).rejects.toThrow();
  });

  it("cleans wallet-controlled names", () => {
    expect(cleanWalletName("  Glow‮|x\n ")).toBe("Glow x");
    expect(cleanWalletName("a".repeat(100))).toHaveLength(40);
    expect(cleanWalletName("​\u0000")).toBe("");
    expect(cleanWalletName(undefined)).toBe("");
  });
});

describe("wallet list dedupe", () => {
  const stub = { connect: async () => undefined, signMessage: async () => new Uint8Array(64) };

  it("keeps injected wallets first and drops standard wallets with the same name", () => {
    const injected = [{ name: "Phantom", wallet: stub }];
    const phantomStandard = { name: "phantom", wallet: { ...stub } };
    const merged = mergeWallets(injected, [phantomStandard, { name: "Glow", wallet: stub }, { name: "G low", wallet: stub }]);
    expect(names(merged)).toEqual(["Phantom", "Glow"]);
    expect(merged[0]).toBe(injected[0]);
  });
});

describe("findWallets and signInWithWallet in the browser", () => {
  type TestWindow = Window & Partial<Record<"phantom" | "solflare" | "backpack" | "solana", unknown>>;
  const w = window as unknown as TestWindow;
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    for (const key of ["phantom", "solflare", "backpack", "solana"] as const) delete w[key];
    vi.unstubAllGlobals();
  });

  const injectedProvider = () => ({
    connect: vi.fn(async () => undefined),
    publicKey: { toBase58: () => ADDRESS },
    signMessage: vi.fn(async () => ({ signature: SIGNATURE })),
  });

  it("lists injected wallets, then Wallet Standard wallets not already listed", () => {
    const phantom = injectedProvider();
    w.phantom = { solana: phantom };
    w.solflare = {}; // not a usable provider
    cleanups.push(walletSideRegister(window, fakeWallet("Phantom").wallet));
    cleanups.push(walletSideRegister(window, fakeWallet("Glow").wallet));
    const options = findWallets();
    expect(names(options)).toEqual(["Phantom", "Glow"]);
    expect(options[0].wallet).toBe(phantom);
  });

  it("uses the generic window.solana only when nothing else is found", () => {
    w.solana = injectedProvider();
    expect(names(findWallets())).toEqual(["Solana wallet"]);
    cleanups.push(walletSideRegister(window, fakeWallet("Glow").wallet));
    expect(names(findWallets())).toEqual(["Glow"]);
  });

  it("signs in with a Wallet Standard wallet using only connect and signMessage", async () => {
    const fake = fakeWallet("Glow");
    cleanups.push(walletSideRegister(window, fake.wallet));
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      void init;
      const body = url.endsWith("/nonce") ? { nonce: "n-1", message: "example.test wants you to sign in" } : { user: { id: "u1" }, created: false };
      return { ok: true, json: async () => body } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const option = findWallets().find((candidate) => candidate.name === "Glow")!;
    const result = await signInWithWallet(option, "signin");
    expect(result.created).toBe(false);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/auth/wallet/nonce", "/api/auth/wallet/verify"]);
    const verify = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(verify).toEqual({ address: ADDRESS, nonce: "n-1", signature: btoa(String.fromCharCode(...SIGNATURE)), intent: "signin" });
    expect(new TextDecoder().decode(fake.signMessage.mock.calls[0][0].message)).toBe("example.test wants you to sign in");
    expect(fake.signTransaction).not.toHaveBeenCalled();
    expect(fake.disconnect).not.toHaveBeenCalled();
  });
});
