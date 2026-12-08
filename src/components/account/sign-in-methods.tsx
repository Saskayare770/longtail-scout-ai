"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/controls";
import {
  AuthError,
  findWallets,
  requestEmailCode,
  signInWithWallet,
  verifyEmailCode,
  type AuthIntent,
  type SignInResult,
} from "@/components/account/auth-client";
import { isMobileBrowser, walletBrowseLink, WALLET_APPS } from "@/components/account/wallet-links";
import { watchStandardWallets } from "@/components/account/wallet-standard";

function messageOf(error: unknown): string {
  return error instanceof AuthError ? error.message : "Something went wrong. Check your connection and try again.";
}

function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-[11.5px] leading-relaxed text-rose">
      {children}
    </p>
  );
}

/**
 * Email sign-in in two steps: the address, then the 6-digit code that was
 * mailed to it. Used to sign in (or sign up) and, when already signed in, to
 * add an email to the account.
 */
export function EmailCodeForm({
  onDone,
  submitLabel = "Continue",
  intent = "signin",
}: {
  onDone: (result: SignInResult) => void;
  submitLabel?: string;
  intent?: AuthIntent;
}) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** True after "Use another email", so focus returns to the email field. */
  const [returned, setReturned] = useState(false);

  async function sendCode(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestEmailCode(email.trim());
      setStep("code");
      setCode("");
      setNotice(
        step === "code"
          ? `A new code is on its way to ${email.trim()}. Earlier codes no longer work.`
          : `We sent a 6-digit code to ${email.trim()}. It works for 10 minutes.`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await verifyEmailCode(email.trim(), code, intent));
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }

  if (step === "email") {
    return (
      <form onSubmit={sendCode} className="flex flex-col gap-3" noValidate>
        <Field label="Email">
          <TextInput
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="h-10 text-[13px]"
            required
            maxLength={254}
            autoFocus={returned}
          />
        </Field>
        {error ? <ErrorLine>{error}</ErrorLine> : null}
        <Button type="submit" variant="primary" size="md" block disabled={busy || !email.includes("@")}>
          {busy ? "Sending code…" : "Email me a code"}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="flex flex-col gap-3" noValidate>
      <p role="status" className="text-[11.5px] leading-relaxed text-muted">
        {notice}
      </p>
      <Field label="6-digit code">
        <TextInput
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]*"
          placeholder="123456"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          className="num h-10 font-mono text-[16px] tracking-[0.4em]"
          autoFocus
          required
        />
      </Field>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      <Button type="submit" variant="primary" size="md" block disabled={busy || code.length !== 6}>
        {busy ? "Checking…" : submitLabel}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <button
          type="button"
          className="text-muted underline-offset-2 hover:text-ink hover:underline pointer-coarse:min-h-9"
          onClick={() => {
            setStep("email");
            setError(null);
            setNotice(null);
            setReturned(true);
          }}
        >
          Use another email
        </button>
        <button
          type="button"
          className="text-accent underline-offset-2 hover:underline disabled:opacity-50 pointer-coarse:min-h-9"
          disabled={busy}
          onClick={() => void sendCode()}
        >
          Send a new code
        </button>
      </div>
    </form>
  );
}

/**
 * Wallet extensions inject themselves into `window` (re-checked when the tab
 * regains focus, e.g. after installing one); Wallet Standard wallets announce
 * themselves through the registry.
 */
function subscribeWallets(onChange: () => void) {
  const stopWatching = watchStandardWallets(onChange);
  window.addEventListener("focus", onChange);
  window.addEventListener("load", onChange);
  return () => {
    stopWatching();
    window.removeEventListener("focus", onChange);
    window.removeEventListener("load", onChange);
  };
}

/**
 * "m:" (phone/tablet) or "d:" (desktop), then the wallet names joined by "|".
 * The server snapshot is "": nothing is known until the browser has looked.
 */
const walletSnapshot = () => `${isMobileBrowser() ? "m" : "d"}:${findWallets().map((option) => option.name).join("|")}`;
const serverSnapshot = () => "";

function WalletIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <rect x="1.8" y="3.5" width="12.4" height="9.5" rx="2" />
      <path d="M10.5 8.2h3.7M1.8 6h9" strokeLinecap="round" />
    </svg>
  );
}

/**
 * On a phone without an injected wallet: links that open this page inside a
 * wallet app's own browser, where the wallet is available. Only rendered in
 * the browser (the snapshot is "" on the server), so reading the location is
 * safe here.
 */
function OpenInWalletApp({ intent }: { intent: AuthIntent }) {
  const page = window.location.href;
  const links = WALLET_APPS.flatMap((app) => {
    const href = walletBrowseLink(app, page);
    return href ? [{ app, href }] : [];
  });
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[11.5px] leading-relaxed text-muted">
        {!links.length
          ? "No Solana wallet was found in this browser."
          : intent === "link"
            ? "No wallet was found in this browser. Open this page in your wallet app, sign in there with your email, then link the wallet."
            : "No wallet was found in this browser. Open this page in your wallet app to sign in there:"}
      </p>
      {links.map(({ app, href }) => (
        <a
          key={app.id}
          href={href}
          rel="noopener noreferrer"
          className="inline-flex h-9.5 w-full select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-glass/[0.05] px-4 text-[13px] text-ink ring-1 ring-inset ring-line-strong transition-[background-color,box-shadow] duration-150 hover:bg-glass/[0.08] hover:ring-glass/20 pointer-coarse:min-h-9"
        >
          <WalletIcon />
          Open in {app.name}
        </a>
      ))}
      <p className="text-[10.5px] leading-relaxed text-dim">
        On a phone, wallet sign-in needs this site&apos;s public https address: a local address such as localhost can&apos;t be
        opened from a phone.
      </p>
    </div>
  );
}

/**
 * "Continue with Phantom / Solflare / Backpack" buttons for the wallets
 * available in this browser (extensions, in-app browsers, Wallet Standard).
 * On a phone without one, "Open in …" links hand the page to a wallet app.
 * The wallet only signs a one-time text message: no transaction, no fee.
 */
export function WalletSignIn({
  onDone,
  label = "Continue with",
  intent = "signin",
}: {
  onDone: (result: SignInResult) => void;
  label?: string;
  intent?: AuthIntent;
}) {
  const snapshot = useSyncExternalStore(subscribeWallets, walletSnapshot, serverSnapshot);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const known = snapshot !== "";
  const mobile = snapshot.startsWith("m:");
  const names = snapshot.slice(2);
  const installed = names ? names.split("|") : [];

  async function connect(name: string) {
    const option = findWallets().find((candidate) => candidate.name === name);
    if (!option || busy) return;
    setBusy(name);
    setError(null);
    try {
      onDone(await signInWithWallet(option, intent));
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      {!known ? (
        // Server render and hydration: the same button-sized placeholder, replaced once the browser has looked.
        <div aria-hidden className="h-9.5 rounded-lg bg-glass/[0.04] ring-1 ring-inset ring-line" />
      ) : installed.length ? (
        installed.map((name) => (
          <Button key={name} variant="secondary" size="md" block disabled={busy !== null} onClick={() => void connect(name)}>
            <WalletIcon />
            {busy === name ? `Waiting for ${name}…` : `${label} ${name}`}
          </Button>
        ))
      ) : mobile ? (
        <OpenInWalletApp intent={intent} />
      ) : (
        <p className="rounded-lg bg-glass/[0.04] px-3 py-2.5 text-[11.5px] leading-relaxed text-muted ring-1 ring-inset ring-line">
          No Solana wallet was found in this browser. Install a wallet extension such as{" "}
          <a href="https://phantom.com/download" target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
            Phantom
          </a>{" "}
          or{" "}
          <a href="https://www.solflare.com/download/" target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
            Solflare
          </a>
          , or open this site in your wallet app&apos;s browser.
        </p>
      )}
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      <p className="text-[10.5px] leading-relaxed text-dim">
        Your wallet only signs a one-time text message to prove it is yours. It never sends a transaction, moves funds or costs
        a fee.
      </p>
    </div>
  );
}
