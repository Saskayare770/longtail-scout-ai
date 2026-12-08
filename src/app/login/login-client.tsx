"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmailCodeForm, WalletSignIn } from "@/components/account/sign-in-methods";
import type { SignInResult } from "@/components/account/auth-client";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/providers/toast-provider";

const BENEFITS = [
  "Your watchlist, settings and AI research history on every device",
  "Price alerts for your watchlist, even when the app is closed",
  "A profile with your name and photo",
  "No password: a one-time code by email, or your Solana wallet",
];

export function LoginClient({ next }: { next: string }) {
  const router = useRouter();
  const { push } = useToast();

  function done({ created }: SignInResult) {
    push({
      tone: "success",
      title: created ? "Account created" : "Signed in",
      description: created ? "Add your name and photo on your profile." : "Your saved data is syncing to this device.",
    });
    // A new account starts on the profile so the person can add a name and photo.
    router.replace(created ? "/profile" : next);
    router.refresh();
  }

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col gap-5 py-2 lg:flex-row lg:items-start lg:gap-8 lg:py-8">
      <section className="flex flex-col gap-3 lg:w-[44%] lg:pt-4">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-accent">Account</p>
        <h2 className="text-gradient text-[24px] font-semibold tracking-[-0.02em] sm:text-[28px]">Sign in or create an account</h2>
        <p className="text-[12.5px] leading-relaxed text-muted">
          One account for every device. New here? The same steps create your account.
        </p>
        <ul className="mt-1 flex flex-col gap-2">
          {BENEFITS.map((benefit) => (
            <li key={benefit} className="flex items-start gap-2 text-[12px] text-ink">
              <svg viewBox="0 0 16 16" className="mt-0.5 size-3.5 shrink-0 text-mint" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="m3.5 8.5 3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {benefit}
            </li>
          ))}
        </ul>
      </section>

      <Card tone="raised" className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-1">
        <div className="flex flex-col gap-3">
          <h3 className="text-[13px] font-semibold text-ink">With email</h3>
          <EmailCodeForm onDone={done} submitLabel="Sign in" />
        </div>

        <div className="flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-dim" aria-hidden>
          <span className="h-px flex-1 bg-line" />
          or
          <span className="h-px flex-1 bg-line" />
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-[13px] font-semibold text-ink">With a Solana wallet</h3>
          <WalletSignIn onDone={done} />
        </div>

        <p className="border-t border-line pt-3 text-[10.5px] leading-relaxed text-dim">
          Signing in stores your email or wallet address, your name and photo if you add them, and the data you choose to
          keep (watchlist, settings, research history, alert history, and the devices where you turn on notifications).
          You can delete your account and all of it at any time from your profile. By continuing you agree to the{" "}
          <Link href="/terms" className="text-accent hover:underline">
            Terms
          </Link>{" "}
          and the{" "}
          <Link href="/privacy" className="text-accent hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </Card>
    </div>
  );
}
