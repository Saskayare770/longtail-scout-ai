import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { ContactLine, LegalPage, type LegalSection } from "@/components/legal/legal-page";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Policy",
  description:
    "What Longtail Scout AI stores, why, who processes it and how to delete it.",
  path: "/privacy",
});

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
          <strong>Without an account:</strong> your preferences, watchlist and AI research history are kept in your
          browser&apos;s local storage, not on our servers. To show figures for your saved tokens, the Watchlist page sends
          their token ids (not your notes or price levels) to our server, which looks them up in the public token list and
          does not keep them. Our servers keep nothing else about you except the short-lived sign-in and abuse-protection
          records described below.
        </p>
        <p>
          <strong>While you sign in</strong> (with or without an account, even if you never finish): when we send you a
          sign-in code, we store the email address you entered (lower-cased, not hashed) together with a keyed hash of the
          code; when you sign in with a wallet, we store your wallet address together with the one-time message to sign.
          They are deleted when used, after 5 wrong tries for a code, or automatically after they expire (see How long we
          keep it).
        </p>
        <p>
          <strong>With an account:</strong>
        </p>
        <ul>
          <li>your email address and/or Solana wallet address (whichever you sign in with);</li>
          <li>the display name and profile photo you add (photos are resized in your browser and stripped of location and camera data before upload);</li>
          <li>your synced preferences, watchlist (including notes and price levels) and the last 10 AI research runs, including any question you typed; the preferences include the whale alert settings, the wallets you follow and the tokens you turned whale alerts on for;</li>
          <li>alerts the service sent you (the last 100) and the devices where you turned on notifications (a push address issued by your browser&apos;s push service, its encryption keys and a short label such as &quot;Chrome on Android&quot;);</li>
          <li>sign-in sessions (only a one-way hash of the session token).</li>
        </ul>
        <p>
          <strong>Counts without personal data:</strong> daily page-view counts per page type (for example
          &quot;/token/[slug]&quot;, never the address you visited) and error reports with a scrubbed message, the page
          type and the browser family. No IP addresses, user ids, emails, cookies or full URLs are stored with them, and page
          views are not counted when your browser sends Do Not Track or Global Privacy Control.
        </p>
        <p>
          <strong>Abuse protection:</strong> to limit requests per visitor, the server keeps short-lived counters keyed by
          your network address in memory (minutes to a day); these in-memory counters are never written to the database.
          For sign-in limits it also stores in the database, for up to 24 hours, so the limits hold across all servers: a
          keyed one-way hash of the email address you asked a code for (address aliases combined) with the time of each code
          sent or wrong code entered, and a keyed one-way hash of your network address (your IP address, or its /64 network
          for IPv6) with the time of each code sent from it. For AI research limits (5 runs an hour per visitor, a daily
          total for the site) it stores a keyed one-way hash of your network with the time of each run, also for up to 24
          hours. The readable email or IP address is not part of these records.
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
            <strong>Database</strong> (Turso) stores the account data and the sign-in records listed above (plus public facts
            about tokens, such as holder counts, which say nothing about you). For the Whales page it also keeps, for 7 days,
            large trades in the most traded tokens, and in tokens accounts turned whale alerts on for, as the Solana blockchain
            records them for everyone: the sending wallet address, the size, the price, the time and the transaction. A token you
            turn whale alerts on for (from its page or your watchlist) can therefore appear on the public Whales page; for those
            tokens the site keeps only how many accounts watch each one, never which accounts. It also keeps, for 7 days, those tokens&apos; lists of
            top traders (wallet address and profit) and top holders (wallet address and share), and for 30 days the date of a
            large trader&apos;s first transaction. When a visitor asks for a wallet&apos;s full profit and holdings, the answer is
            kept for 30 minutes so the next visitor does not ask again. When followed wallets are watched in real time (below),
            it also keeps their large swaps in any token for 7 days (shown on the wallet&apos;s page and used for alerts, not in
            the public feed) and, for each watched wallet, how many accounts follow it and how many swaps arrived that day, never
            which accounts. These are public records about wallets and trades, not about you, and are never linked to visitors. The labels shown with them (such as &quot;Profitable&quot; or
            &quot;Bot-like&quot;) are worked out by this site from those records.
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
            <strong>Market data</strong> comes from CoinGecko and DexScreener, and token and network facts from the Solana
            blockchain through an RPC provider (Helius or the public Solana endpoint); our server asks them for token data
            (token addresses only, and for the Whales pages public wallet addresses) and never sends anything about you. When
            real-time whale alerts are on, the site gives Helius the addresses of up to 200 wallets that accounts follow, so Helius
            can report their swaps to our server as they happen; that list carries no account and nothing about you. Token logos
            load in your browser directly from their image servers, which therefore see your IP address.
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
          Sign-in codes, with the email address they were sent to: until used, 5 wrong tries, or 10 minutes; wallet sign-in
          messages, with the wallet address: until used, or 5 minutes. This applies whether or not you finish signing in.
          Expired ones are deleted automatically, normally within minutes and at most a day later. Sign-in and AI research
          limit records (keyed hashes of the email and network address): 24 hours, then deleted by the same automatic cleanup.
        </li>
        <li>
          Alerts: the last 100 per account (price and whale alerts together); for whale alerts that fire at most every 6 hours, the
          time one last fired for a token: 7 days. Notification devices: until you turn them off, sign out on that device, or
          the push service rejects them.
        </li>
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
      updated="16 December 2026"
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
          Account la&apos;aan, settings-kaaga, watchlist-kaaga iyo research-kaagu waxay ku jiraan browser-kaaga oo keliya.
          Bogga Watchlist-ku wuxuu server-ka u diraa id-yada token-yada aad kaydsatay (ma aha qoraalladaada ama heerarka
          qiimaha) si tirooyinkooda loo soo saaro; server-ku ma kaydiyo.
          Marka aad codsato code gelitaan (sign-in), waxaan kaydinaa email-ka aad qortay (ma aha hash) iyo hash code-ka ah,
          ilaa la isticmaalo ama 10 daqiiqo; wallet-ka: cinwaanka wallet-ka iyo fariinta la saxiixayo, 5 daqiiqo. Tani waxay
          dhacdaa xitaa haddii aadan dhammaystirin gelitaanka; kadib si toos ah ayaa loo tirtiraa, inta badan daqiiqado gudahood,
          ugu dambeyn hal maalin gudaheed. Si loo xaddido isku-dayada badan (gelitaanka iyo AI research-ka), waxaan 24 saac
          kaydinaa keyed hash oo keliya oo ah email-ka iyo network-kaaga (IP), ma aha email-ka ama IP-ga laftooda. Haddii aad account sameyso, waxaan kaydinaa
          email-kaaga ama wallet-kaaga, magaca iyo sawirka aad ku darto, iyo xogta aad doorato inay la socoto account-ka. Password,
          seed phrase ama private key weligeen ma weydiino, lacagna ma dhaqaajinno. Xayeysiis iyo raadraac ma jiraan. Account-kaaga
          iyo dhammaan xogtiisa waad tirtiri kartaa goor kasta oo aad rabto, bogga Profile. Bogga Whales wuxuu 7 maalmood kaydiyaa
          ganacsiyada waaweyn ee blockchain-ka Solana ay u diiwaangelisay qof walba (wallet-ka diray, cadadka, waqtiga) iyo liisaska
          top traders iyo top holders, 30 maalmoodna taariikhda transaction-ka ugu horreeyay ee wallet-yada waaweyn; xog adiga kugu
          saabsan ma aha, booqdayaashana laguma xiro. Labels-ka (sida &quot;Profitable&quot;) bogga ayaa xisaabiya. Haddii aad whale alerts
          daarto, wallet-yada aad raacdo iyo tokens-ka aad dooratay waxay ku jiraan preferences-ka account-kaaga. Token-ka aad whale alerts
          u daarto wuxuu ka soo muuqan karaa bogga Whales; waxaa la kaydiyaa oo keliya inta account ee daawata, ma aha account-yada ay yihiin.
          Marka wallet-yada la raaco si real-time ah loo daawado, Helius waxaa la siiyaa address-yada wallet-yadaas oo keliya (ugu
          badnaan 200) si uu server-keenna ugu sheego swaps-kooda; liiskaas kuma jiro account ama xog adiga kugu saabsan.
        </p>
      }
      sections={SECTIONS}
      other={{ href: "/terms", label: "Terms of Use" }}
    />
  );
}
