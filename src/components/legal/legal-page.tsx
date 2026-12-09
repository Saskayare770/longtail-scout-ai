import Link from "next/link";
import { Card } from "@/components/ui/card";
import { PageIntro } from "@/components/ui/page-intro";

export interface LegalSection {
  id: string;
  heading: string;
  body: React.ReactNode;
}

/** The public repository: the project's contact point when no CONTACT_EMAIL is configured. */
export const REPOSITORY_URL = "https://github.com/Saskayare770/longtail-scout-ai";

/**
 * How to reach the people running this site: CONTACT_EMAIL when the operator
 * set one (server-only env, never a personal address by default), otherwise
 * the public repository.
 */
export function ContactLine() {
  const email = process.env.CONTACT_EMAIL?.trim();
  return email && /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(email) ? (
    <>
      email{" "}
      <a href={`mailto:${email}`} className="text-accent hover:underline">
        {email}
      </a>{" "}
      or open an issue on{" "}
      <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
        GitHub
      </a>
    </>
  ) : (
    <>
      open an issue on the project&apos;s{" "}
      <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
        GitHub repository
      </a>{" "}
      (for anything private, use &quot;Report a vulnerability&quot; there, which only the maintainers can read)
    </>
  );
}

/** Shared layout for the Privacy Policy and Terms: intro, a Somali summary, contents and numbered sections. */
export function LegalPage({
  eyebrow,
  title,
  updated,
  intro,
  somaliSummary,
  sections,
  other,
}: {
  eyebrow: string;
  title: string;
  updated: string;
  intro: React.ReactNode;
  somaliSummary: React.ReactNode;
  sections: LegalSection[];
  other: { href: string; label: string };
}) {
  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-4 py-1">
      <PageIntro eyebrow={eyebrow} title={title} description={<>Last updated {updated}.</>} />
      <Card className="flex flex-col gap-3 p-5 text-[12.5px] leading-relaxed text-muted">
        {intro}
        <div lang="so" className="rounded-lg bg-glass/[0.04] px-3.5 py-3 ring-1 ring-inset ring-line">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-dim">Soo koobid (Soomaali)</p>
          <div className="text-[12px] text-ink">{somaliSummary}</div>
        </div>
      </Card>
      <nav aria-label="On this page" className="px-1">
        <ol className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px]">
          {sections.map((section, index) => (
            <li key={section.id}>
              <a href={`#${section.id}`} className="text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center">
                {index + 1}. {section.heading}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <Card className="flex flex-col gap-6 p-5 sm:p-6">
        {sections.map((section, index) => (
          <section key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`} className="scroll-mt-20">
            <h3 id={`${section.id}-heading`} className="mb-2 text-[14px] font-semibold tracking-tight text-ink">
              {index + 1}. {section.heading}
            </h3>
            <div className="flex flex-col gap-2 text-[12.5px] leading-relaxed text-muted [&_li]:ml-4 [&_li]:list-disc [&_strong]:font-semibold [&_strong]:text-ink">
              {section.body}
            </div>
          </section>
        ))}
      </Card>
      <p className="px-1 text-[11px] text-dim">
        See also the{" "}
        <Link href={other.href} className="text-accent hover:underline">
          {other.label}
        </Link>
        .
      </p>
    </div>
  );
}
