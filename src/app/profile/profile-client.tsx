"use client";

import { useRef, useState } from "react";
import { Avatar } from "@/components/account/account-entry";
import { AuthError, requestJson, resizeToAvatar, uploadAvatar } from "@/components/account/auth-client";
import { EmailCodeForm, WalletSignIn } from "@/components/account/sign-in-methods";
import { pauseAccountSync, useSyncStatus } from "@/components/account/sync-control";
import { disablePush } from "@/components/alerts/push-client";
import { leaveAccount, useSession } from "@/components/providers/session-provider";
import { useToast } from "@/components/providers/toast-provider";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, TextInput } from "@/components/ui/controls";
import { displayName, type SessionUser } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

function messageOf(error: unknown): string {
  return error instanceof AuthError ? error.message : "Something went wrong. Check your connection and try again.";
}

function shortWallet(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function ProfileClient() {
  const { user } = useSession();
  // The server page only renders for a signed-in user; null appears for a moment after signing out.
  if (!user) return null;
  return (
    <div className="mx-auto flex w-full max-w-[980px] flex-col gap-4 py-1">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <IdentityCard user={user} />
        <SignInMethodsCard user={user} />
      </div>
      <SyncCard />
      <DangerCard />
    </div>
  );
}

function IdentityCard({ user }: { user: SessionUser }) {
  const { refresh } = useSession();
  const { push } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user.name ?? "");
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = displayName(user);
  const nameChanged = name.trim() !== (user.name ?? "");

  async function saveName(event: React.FormEvent) {
    event.preventDefault();
    if (!nameChanged || saving) return;
    setSaving(true);
    setError(null);
    try {
      await requestJson("PATCH", "/api/me", { name: name.trim() });
      refresh();
      push({ tone: "success", title: "Name saved" });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }

  async function changePhoto(file: File | undefined) {
    if (!file || photoBusy) return;
    setPhotoBusy(true);
    setError(null);
    try {
      await uploadAvatar(await resizeToAvatar(file));
      refresh();
      push({ tone: "success", title: "Photo updated" });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPhotoBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function removePhoto() {
    if (photoBusy) return;
    setPhotoBusy(true);
    setError(null);
    try {
      await requestJson("DELETE", "/api/me/avatar");
      refresh();
      push({ tone: "info", title: "Photo removed" });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPhotoBusy(false);
    }
  }

  return (
    <Card tone="raised" className="flex flex-col gap-5 p-5">
      <div className="flex items-center gap-4">
        <div className={cn("relative rounded-full", photoBusy && "animate-pulse")}>
          <Avatar name={label} src={user.avatarUrl} size={76} />
        </div>
        <div className="min-w-0">
          <h2 className="truncate text-[17px] font-semibold tracking-tight text-ink">{label}</h2>
          <p className="truncate text-[11.5px] text-muted">{user.email ?? (user.wallet ? shortWallet(user.wallet) : "")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="xs" variant="secondary" disabled={photoBusy} onClick={() => fileInput.current?.click()}>
              {photoBusy ? "Saving…" : user.avatarUrl ? "Change photo" : "Add photo"}
            </Button>
            {user.avatarUrl ? (
              <Button size="xs" variant="ghost" disabled={photoBusy} onClick={() => void removePhoto()}>
                Remove
              </Button>
            ) : null}
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => void changePhoto(event.target.files?.[0])}
            />
          </div>
        </div>
      </div>

      <form onSubmit={saveName} className="flex flex-col gap-2.5">
        <Field label="Display name">
          <TextInput
            value={name}
            maxLength={40}
            autoComplete="nickname"
            placeholder="Your name"
            onChange={(event) => setName(event.target.value)}
            className="h-9.5 text-[13px]"
          />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10.5px] text-dim">Shown on your profile. Up to 40 characters.</p>
          <Button type="submit" variant="primary" size="sm" disabled={!nameChanged || saving}>
            {saving ? "Saving…" : "Save name"}
          </Button>
        </div>
      </form>

      {error ? (
        <p role="alert" className="text-[11.5px] text-rose">
          {error}
        </p>
      ) : null}
      <p className="text-[10.5px] leading-relaxed text-dim">
        Photos are cropped to a square and resized in your browser before upload; location and camera details are removed.
      </p>
    </Card>
  );
}

function MethodRow({
  title,
  value,
  canRemove,
  onRemove,
  busy,
  children,
}: {
  title: string;
  value: string | null;
  canRemove: boolean;
  onRemove: () => void;
  busy: boolean;
  children: React.ReactNode;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-glass/[0.03] p-3.5 ring-1 ring-inset ring-line">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dim">{title}</p>
          <p className={cn("mt-0.5 truncate text-[12.5px]", value ? "text-ink" : "text-muted")}>{value ?? "Not linked"}</p>
        </div>
        {value ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={!canRemove || busy}
            title={canRemove ? undefined : "Your only way to sign in can't be removed"}
            onClick={onRemove}
          >
            Remove
          </Button>
        ) : (
          <Button size="xs" variant={adding ? "ghost" : "secondary"} aria-expanded={adding} onClick={() => setAdding((open) => !open)}>
            {adding ? "Cancel" : "Add"}
          </Button>
        )}
      </div>
      {!value && adding ? children : null}
    </div>
  );
}

function SignInMethodsCard({ user }: { user: SessionUser }) {
  const { refresh } = useSession();
  const { push } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function linked(kind: "Email" | "Wallet") {
    return () => {
      refresh();
      push({ tone: "success", title: `${kind} linked`, description: "You can now sign in with it on any device." });
    };
  }

  async function unlink(kind: "email" | "wallet") {
    setBusy(true);
    setError(null);
    try {
      await requestJson("PATCH", "/api/me", { unlink: kind });
      refresh();
      push({ tone: "info", title: kind === "email" ? "Email removed" : "Wallet removed" });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  const both = Boolean(user.email && user.wallet);
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <CardHeader title="Ways to sign in" hint="Link both to reach the same account with either one" />
      <MethodRow title="Email" value={user.email} canRemove={both} busy={busy} onRemove={() => void unlink("email")}>
        <EmailCodeForm onDone={linked("Email")} submitLabel="Link email" intent="link" />
      </MethodRow>
      <MethodRow
        title="Solana wallet"
        value={user.wallet ? shortWallet(user.wallet) : null}
        canRemove={both}
        busy={busy}
        onRemove={() => void unlink("wallet")}
      >
        <WalletSignIn onDone={linked("Wallet")} label="Link" intent="link" />
      </MethodRow>
      {user.wallet ? (
        <p className="break-all font-mono text-[10.5px] text-dim" title="Full wallet address">
          {user.wallet}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-[11.5px] text-rose">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

const SYNC_LABEL = {
  idle: { text: "Connecting…", tone: "text-muted" },
  syncing: { text: "Saving…", tone: "text-muted" },
  synced: { text: "Up to date", tone: "text-mint" },
  error: { text: "Not saved yet — retrying", tone: "text-amber" },
} as const;

function SyncCard() {
  const { signOut } = useSession();
  const status = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function leave(everywhere: boolean) {
    setBusy(true);
    setError(null);
    try {
      await signOut({ everywhere });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not sign out.");
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h3 className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink">
          Synced to your account
          <span role="status" className={cn("text-[11px] font-medium", SYNC_LABEL[status].tone)}>
            {SYNC_LABEL[status].text}
          </span>
        </h3>
        <p className="mt-1 max-w-xl text-[11.5px] leading-relaxed text-muted">
          Your watchlist, settings and AI research history are saved to this account and appear on every device where you sign
          in. Signing out saves any last changes and removes them from this browser; they stay in your account.
        </p>
        {error ? (
          <p role="alert" className="mt-1.5 text-[11.5px] text-rose">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void leave(false)}>
          {busy ? "Signing out…" : "Sign out"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          title="Ends your session on every phone and computer"
          onClick={() => void leave(true)}
        >
          Sign out everywhere
        </Button>
      </div>
    </Card>
  );
}

function DangerCard() {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(event: React.FormEvent) {
    event.preventDefault();
    if (confirm !== "DELETE" || busy) return;
    setBusy(true);
    setError(null);
    // Stop saving first: a sync request still running after the deletion could otherwise recreate data for the account.
    const resumeSync = pauseAccountSync();
    try {
      await requestJson("DELETE", "/api/me", { confirm: "DELETE" });
      // The server already forgot this device; drop the browser's own subscription too.
      await disablePush({ tellServer: false }).catch(() => undefined);
      leaveAccount();
    } catch (caught) {
      resumeSync();
      setError(messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3 border-rose/25 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-ink">Delete account</h3>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
            Permanently deletes your account, photo and everything synced to it, and removes that data from this browser. This
            cannot be undone.
          </p>
        </div>
        {!open ? (
          <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
            Delete account…
          </Button>
        ) : null}
      </div>
      {open ? (
        <form onSubmit={remove} className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <div className="sm:w-64">
            <Field label="Type DELETE to confirm">
              <TextInput
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                autoFocus
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="danger" size="sm" disabled={confirm !== "DELETE" || busy}>
              {busy ? "Deleting…" : "Delete forever"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setConfirm("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-[11.5px] text-rose">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
