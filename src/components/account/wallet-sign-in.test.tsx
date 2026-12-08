// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { WalletSignIn } from "@/components/account/sign-in-methods";
import { APP_READY_EVENT, REGISTER_WALLET_EVENT } from "@/components/account/wallet-standard";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

type TestWindow = Window & { phantom?: unknown };
const w = window as TestWindow;

function pretendPhone() {
  Object.defineProperty(window.navigator, "userAgent", { value: IPHONE, configurable: true });
  Object.defineProperty(window, "matchMedia", {
    value: (query: string) => ({ matches: query === "(pointer: coarse)", media: query }),
    configurable: true,
    writable: true,
  });
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanup();
  for (const undo of cleanups.splice(0)) undo();
  delete (window.navigator as unknown as Record<string, unknown>).userAgent;
  delete (window as unknown as Record<string, unknown>).matchMedia;
  delete w.phantom;
});

/** A Wallet Standard wallet registering itself the way wallets do. */
function registerStandardWallet(name: string) {
  const account = { address: ADDRESS, chains: ["solana:mainnet"] };
  const wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,PHN2Zy8+",
    chains: ["solana:mainnet"],
    accounts: [],
    features: {
      "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) },
      "solana:signMessage": { version: "1.0.0", signMessage: async () => [{ signature: new Uint8Array(64) }] },
    },
  };
  let unregister = () => undefined as void;
  const callback = (api: { register: (wallet: unknown) => () => void }) => {
    unregister = api.register(wallet);
  };
  const onReady = (event: Event) => callback((event as CustomEvent).detail);
  window.addEventListener(APP_READY_EVENT, onReady);
  window.dispatchEvent(new CustomEvent(REGISTER_WALLET_EVENT, { detail: callback }));
  cleanups.push(() => {
    window.removeEventListener(APP_READY_EVENT, onReady);
    unregister();
  });
}

describe("WalletSignIn", () => {
  it("renders the same neutral placeholder on the server, whatever the browser has", () => {
    w.phantom = { solana: { connect: async () => undefined, signMessage: async () => new Uint8Array(64) } };
    const html = renderToString(<WalletSignIn onDone={() => undefined} />);
    expect(html).not.toContain("Phantom");
    expect(html).not.toContain("No Solana wallet");
    expect(html).toContain("aria-hidden");
  });

  it("keeps the install help on a desktop without a wallet", () => {
    render(<WalletSignIn onDone={() => undefined} />);
    expect(screen.getByText(/Install a wallet extension/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Open in/ })).toBeNull();
  });

  it("offers Continue buttons for an injected wallet, on desktop and phone alike", () => {
    pretendPhone();
    w.phantom = { solana: { connect: async () => undefined, signMessage: async () => new Uint8Array(64) } };
    render(<WalletSignIn onDone={() => undefined} />);
    expect(screen.getByRole("button", { name: "Continue with Phantom" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Open in/ })).toBeNull();
  });

  it("on a phone without a wallet, opens this page in each wallet app", () => {
    pretendPhone();
    render(<WalletSignIn onDone={() => undefined} />);
    const page = encodeURIComponent(window.location.href);
    const ref = encodeURIComponent(window.location.origin);
    expect(screen.getByRole("link", { name: "Open in Phantom" }).getAttribute("href")).toBe(
      `https://phantom.com/ul/browse/${page}?ref=${ref}`,
    );
    expect(screen.getByRole("link", { name: "Open in Solflare" }).getAttribute("href")).toBe(
      `https://solflare.com/ul/v1/browse/${page}?ref=${ref}`,
    );
    expect(screen.getByRole("link", { name: "Open in Backpack" }).getAttribute("href")).toBe(
      `https://backpack.app/ul/v1/browse/${page}?ref=${ref}`,
    );
    expect(screen.getByText(/needs this site's public https address/)).toBeTruthy();
    expect(screen.queryByText(/Install a wallet extension/)).toBeNull();
  });

  it("explains linking from a phone: sign in inside the wallet app first", () => {
    pretendPhone();
    render(<WalletSignIn onDone={() => undefined} label="Link" intent="link" />);
    expect(screen.getByText(/sign in there with your email, then link the wallet/)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /^Open in/ })).toHaveLength(3);
  });

  it("shows a Wallet Standard wallet as soon as it registers", () => {
    pretendPhone();
    render(<WalletSignIn onDone={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Continue with Glow" })).toBeNull();
    act(() => registerStandardWallet("Glow"));
    expect(screen.getByRole("button", { name: "Continue with Glow" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Open in/ })).toBeNull();
  });

  it("lists an extension once when it is both injected and registered", () => {
    w.phantom = { solana: { connect: async () => undefined, signMessage: async () => new Uint8Array(64) } };
    registerStandardWallet("Phantom");
    render(<WalletSignIn onDone={() => undefined} />);
    expect(screen.getAllByRole("button", { name: /Phantom/ })).toHaveLength(1);
  });
});
