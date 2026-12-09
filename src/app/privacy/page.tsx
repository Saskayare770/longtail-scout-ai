import type { Metadata } from "next";
import Link from "next/link";
import { ContactLine, LegalPage, type LegalSection } from "@/components/legal/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What Longtail Scout AI stores, why, who processes it and how to delete it.",
  alternates: { canonical: "/privacy" },
};

// Reads CONTACT_EMAIL at request time.
export const dynamic = "force-dynamic";

const SECTIONS: LegalSection[] = [
  {
    id: "summary",
    heading: "In short",
    body: (
      <ul>
        <li>You can use the dashboard without an account. Then your settings, watchlist and research history stay in your own browser.</li>
        <li>
          With an account we store your email address or Solana wallet address, the name and photo you add, and the data you
          choose to sync. We never ask for a password, a seed phrase or a private key, and we never move funds.
        </li>
        <li>No advertising, no tracking cookies, no selling of data. Page views and errors are counted without anything that identifies you.</li>
        <li>You can delete your account, and everything stored for it, at any time from your profile.</li>
      </ul>
    ),
  },
  {
    id: "what",
    heading: "What we store",
    body: (
      <>
        <p>
          <strong>Without an account:</strong> nothing about you on our servers. Your preferences, watchlist and AI research
          history are kept in your browser&apos;s local storage.
        </p>
        <p>
          <strong>With an account:</strong>
        </p>
        <ul>
          <li>your email address and/or Solana wallet address (whichever you sign in with);</li>
          <li>the display name and profile photo you add (photos are resized in your browser and stripped of location and camera data before upload);</li>
          <li>your synced preferences, watchlist (including notes and price levels) and the last 10 AI research runs, including any question you typed;</li>
          <li>alerts the service sent you (the last 100) and the devices where you turned on notifications (a push address issued by your browser&apos;s push service, its encryption keys and a short label such as &quot;Chrome on Android&quot;);</li>
          <li>sign-in sessions (only a one-way hash of the session token), short-lived sign-in codes (only a keyed hash) and one-time wallet sign-in messages.</li>
        </ul>
        <p>
          <strong>Counts without personal data:</strong> daily page-view counts per page type (for example
          &quot;/token/[slug]&quot;, never the address you visited) and error reports with a scrubbed message, the page
          type and the browser family. No IP addresses, user ids, emails, cookies or full URLs are stored with them, and page
          views are not counted when your browser sends Do Not Track or Global Privacy Control.
        </p>
        <p>
          <strong>Abuse protection:</strong> to limit requests per visitor, the server keeps short-lived counters keyed by
          your network address in memory (minutes to a day), which are never written to the database. For sign-in limits it
          also stores, for up to 24 hours, a keyed one-way hash of the email address you asked a code for (address aliases
          combined) with the time of each code sent or wrong code entered, so the limits hold across all servers.
        </p>
      </>
    ),
  },
  {
    id: "why",
    heading: "Why we use it",
    body: (
      <ul>
        <li>To sign you in and keep you signed in (necessary to provide the account you asked for).</li>
        <li>To show the same watchlist, settings and research on every device where you sign in.</li>
        <li>To check prices against the levels you set and notify you (only if you turn notifications on).</li>
        <li>To keep the service working and safe: rate limits, error counts and abuse prevention.</li>
      </ul>
    ),
  },
  {
    id: "processors",
    heading: "Services that process data for us",
    body: (
      <>
        <ul>
          <li>
            <strong>Hosting</strong> (Vercel) receives every request, including your IP address, to deliver the site.
          </li>
          <li>
            <strong>Database</strong> (Turso) stores the account data listed above.
          </li>
          <li>
            <strong>Email</strong> (Google Gmail) delivers sign-in codes, so it receives your email address and the code.
          </li>
          <li>
            <strong>AI research</strong> (Google Gemini, with Groq as backup): only public market figures about the tokens you
            pick and the optional question you type are sent. Nothing about you or your account is sent. On free tiers these
            providers may use what they receive to improve their products, so don&apos;t put personal details in a question.
          </li>
          <li>
            <strong>Push notifications</strong> are delivered through your browser maker&apos;s push service (Google, Apple,
            Mozilla or Microsoft), which receives the encrypted notification and your device&apos;s push address.
          </li>
          <li>
            <strong>Market data</strong> comes from CoinGecko and DexScreener; our server asks them for token data and never
            sends anything about you. Token logos load in your browser directly from their image servers, which therefore see
            your IP address.
          </li>
          <li>
            <strong>Your wallet</strong> (Phantom, Solflare, Backpack or another) only signs a one-time text message on your
            device; it never sends a transaction.
          </li>
        </ul>
        <p>Some of these services process data outside your country, including in the United States.</p>
      </>
    ),
  },
  {
    id: "cookies",
    heading: "Cookies and local storage",
    body: (
      <ul>
        <li>
          <strong>Session cookie</strong> (<code>__Host-ltsai_session</code> on the live site): keeps you signed in.
          Strictly necessary; it is httpOnly, secure and only sent to this site.
        </li>
        <li>
          <strong>Data-source cookie</strong> (<code>ltsai.source</code>): remembers whether you chose live or simulated
          data.
        </li>
        <li>
          <strong>Local storage</strong> in your browser: preferences, watchlist, research history and small bookkeeping
          values (which account this browser&apos;s data belongs to, which device turned notifications on).
        </li>
      </ul>
    ),
  },
  {
    id: "retention",
    heading: "How long we keep it",
    body: (
      <ul>
        <li>Account data: until you delete the account.</li>
        <li>Sessions: until you sign out, or after 30 days without use (expired sessions are deleted automatically, normally within minutes and at most a day later).</li>
        <li>
          Sign-in codes: until used, or 10 minutes; wallet sign-in messages: until used, or 5 minutes. Expired ones are deleted
          automatically, normally within minutes and at most a day later. Sign-in limit records: 24 hours.
        </li>
        <li>Alerts: the last 100 per account. Notification devices: until you turn them off, sign out on that device, or the push service rejects them.</li>
        <li>Error counts: 30 days after they last occur. Page-view counts: 180 days.</li>
      </ul>
    ),
  },
  {
    id: "rights",
    heading: "Your choices and rights",
    body: (
      <>
        <ul>
          <li>
            <strong>Delete everything:</strong> Profile → Delete account removes your account, photo, synced data, alerts
            and notification devices at once, and clears them from the browser you use.
          </li>
          <li>
            <strong>Correct or reduce:</strong> change or remove your name and photo, unlink an email or wallet, turn
            notifications off per device, or sign out everywhere from your profile.
          </li>
          <li>
            <strong>Access and other requests:</strong> depending on where you live (for example under the GDPR in the EU,
            EEA and UK) you may have the right to access, correct, delete or export your data and to object to processing.
            Contact us and we will answer within one month.
          </li>
        </ul>
        <p>You can also complain to your local data protection authority.</p>
      </>
    ),
  },
  {
    id: "security",
    heading: "Security",
    body: (
      <p>
        There are no passwords to leak: sign-in uses one-time email codes or wallet signatures. Session tokens and codes are
        stored only as hashes, all connections use https, and the source code is public so anyone can review it. No system is
        perfectly secure; if you find a problem, please report it privately (see Contact).
      </p>
    ),
  },
  {
    id: "children",
    heading: "Children",
    body: <p>The service is about crypto markets and is not intended for anyone under 18.</p>,
  },
  {
    id: "changes",
    heading: "Changes and contact",
    body: (
      <>
        <p>
          If this policy changes, the date at the top changes too; important changes are announced on the site. The full history
          of this page is public in the code repository.
        </p>
        <p>
          Questions or requests: <ContactLine />.
        </p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      eyebrow="Legal"
      title="Privacy Policy"
      updated="8 December 2026"
      intro={
        <p>
          This policy explains what Longtail Scout AI (&quot;the service&quot;, &quot;we&quot;) stores when you use this site,
          why, who processes it for us and how you can delete it. The service is run by the maintainers of the open-source
          Longtail Scout AI project. It is a research dashboard: it never trades, never holds funds and is not financial advice
          (see the <Link href="/terms" className="text-accent hover:underline">Terms</Link>).
        </p>
      }
      somaliSummary={
        <p>
          Account la&apos;aan, xogtaadu waxay ku jirtaa browser-kaaga oo keliya. Haddii aad account sameyso, waxaan kaydinaa
          email-kaaga ama wallet-kaaga, magaca iyo sawirka aad ku darto, iyo xogta aad doorato inay la socoto account-ka. Password,
          seed phrase ama private key weligeen ma weydiino, lacagna ma dhaqaajinno. Xayeysiis iyo raadraac ma jiraan. Account-kaaga
          iyo dhammaan xogtiisa waad tirtiri kartaa goor kasta oo aad rabto, bogga Profile.
        </p>
      }
      sections={SECTIONS}
      other={{ href: "/terms", label: "Terms of Use" }}
    />
  );
}
