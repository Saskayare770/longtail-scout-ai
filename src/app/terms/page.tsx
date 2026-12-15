import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { ContactLine, LegalPage, REPOSITORY_URL, type LegalSection } from "@/components/legal/legal-page";

export const metadata: Metadata = pageMetadata({
  title: "Terms of Use",
  description:
    "The rules for using Longtail Scout AI: research only, not financial advice, no trading.",
  path: "/terms",
});

// Reads CONTACT_EMAIL at request time.
export const dynamic = "force-dynamic";

const SECTIONS: LegalSection[] = [
  {
    id: "service",
    heading: "What the service is",
    body: (
      <p>
        Longtail Scout AI is a free research dashboard for Solana tokens: market data, a transparent score, risk flags, AI
        summaries of that data and price alerts. It never trades, never holds or moves funds and never asks for a seed phrase or
        private key. By using the site you agree to these terms; if you don&apos;t, please don&apos;t use it.
      </p>
    ),
  },
  {
    id: "not-advice",
    heading: "Not financial advice",
    body: (
      <>
        <p>
          <strong>Nothing on this site is financial, investment, legal or tax advice</strong>, and nothing is a recommendation to
          buy, sell or hold any token. Scores, risk flags, AI answers and alerts are automated readings of public data and can be
          wrong, late or incomplete.
        </p>
        <p>
          Crypto tokens, and new or small ones above all, are extremely risky; many lose most or all of their value and some are
          scams. A paid &quot;boost&quot; is promotion, not a sign of quality. Do your own research and only risk what you can
          afford to lose.
        </p>
      </>
    ),
  },
  {
    id: "data",
    heading: "Data, AI answers and alerts",
    body: (
      <ul>
        <li>Market data comes from third parties and may be delayed, partial or wrong; the site says so when it knows.</li>
        <li>The simulated demo dataset is always labelled as simulated and is never real market data.</li>
        <li>AI answers may contain mistakes. Every statement must cite the data it used, but check the facts before acting.</li>
        <li>
          Whale trades and wallet labels (such as &quot;Smart money&quot;, &quot;Whale&quot; or &quot;Bot-like&quot;) are worked
          out by this site from public records and are estimates, not facts about who owns a wallet. A wallet can be a bot, a
          router or an exchange, and a large trade or a profitable wallet is not a signal to buy or sell. Whale alerts come from the same records, only for the tokens the whale tracker follows, and can arrive many minutes after the trade.
        </li>
        <li>
          Alerts are checked every few minutes, not in real time, and depend on your device, browser and push service. A
          missed, late or wrong alert is possible; don&apos;t rely on alerts for time-critical decisions.
        </li>
      </ul>
    ),
  },
  {
    id: "accounts",
    heading: "Accounts",
    body: (
      <ul>
        <li>An account is optional. You sign in with a one-time email code or by signing a message with your Solana wallet.</li>
        <li>
          Keep access to your email and wallet: there is no password to reset, so losing both means losing the account.
        </li>
        <li>
          Your wallet is only ever asked to sign a plain text message. If anything claiming to be this site asks you to approve a
          transaction or reveal a seed phrase, it is not us.
        </li>
        <li>You can delete your account at any time from your profile. We may suspend accounts that abuse the service.</li>
      </ul>
    ),
  },
  {
    id: "use",
    heading: "Acceptable use",
    body: (
      <>
        <p>Please don&apos;t:</p>
        <ul>
          <li>try to get around rate limits, scrape the site at scale or create accounts automatically;</li>
          <li>attack, overload or probe the service, other than through responsible disclosure;</li>
          <li>use it for anything illegal, or to mislead others by presenting its output as advice or as your own guarantee.</li>
        </ul>
        <p>Usage limits (for example a few AI research runs per hour) keep the free service available to everyone.</p>
      </>
    ),
  },
  {
    id: "third-parties",
    heading: "Third-party content and links",
    body: (
      <p>
        Token names, logos, descriptions and links are written by token creators and data providers, not by us. Links to other
        sites are provided for convenience; we are not responsible for their content. Market data is credited to CoinGecko and
        DexScreener at the bottom of every page.
      </p>
    ),
  },
  {
    id: "open-source",
    heading: "Open source",
    body: (
      <p>
        The source code is published under the MIT License in the{" "}
        <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
          project repository
        </a>
        . That licence covers the code; these terms cover your use of this hosted site.
      </p>
    ),
  },
  {
    id: "liability",
    heading: "No warranty and limits of liability",
    body: (
      <p>
        The service is provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind. It may change,
        pause or stop at any time. To the fullest extent the law allows, the people running it are not liable for any loss,
        including trading losses, lost profits or lost data, arising from using or relying on the service. Nothing here limits
        rights that the law of your country does not allow to be limited.
      </p>
    ),
  },
  {
    id: "changes",
    heading: "Changes and contact",
    body: (
      <>
        <p>
          These terms may change as the service changes; the date at the top shows the current version, and continuing to use
          the site means you accept it. Our <Link href="/privacy" className="text-accent hover:underline">Privacy Policy</Link>{" "}
          explains how personal data is handled.
        </p>
        <p>
          Questions: <ContactLine />.
        </p>
      </>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      eyebrow="Legal"
      title="Terms of Use"
      updated="16 December 2026"
      intro={
        <p>
          These terms apply to the Longtail Scout AI website and its optional accounts, run by the maintainers of the open-source
          Longtail Scout AI project.
        </p>
      }
      somaliSummary={
        <p>
          Bogani waa qalab cilmi-baaris oo bilaash ah. Waxa ku jira <strong>talo maaliyadeed ma aha</strong>, mana ganacsado, lacagna
          ma hayo. Xogta, dhibcaha, jawaabaha AI-da, labels-ka whale-ka iyo alerts-ku way khaldami karaan ama dib u dhici karaan; ganacsi weyn ama wallet faa&apos;iido sameeyay ma aha calaamad iibsi ama iib. Crypto-gu khatar weyn
          buu leeyahay. Wallet-kaaga waxaa laga codsadaa oo keliya inuu saxiixo fariin qoraal ah; haddii wax isku sheegaya bogan
          ay kaa codsadaan transaction ama seed phrase, annaga ma aha.
        </p>
      }
      sections={SECTIONS}
      other={{ href: "/privacy", label: "Privacy Policy" }}
    />
  );
}
