# Security Policy

## Supported versions

Longtail Scout AI is in phase one (`0.1.x`). Security fixes are made on the `main` branch only.

| Version | Supported |
| --- | --- |
| `main` (0.1.x) | Yes |
| Older commits | No |

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub instead
([direct link](https://github.com/Saskayare770/longtail-scout-ai/security/advisories/new)):

1. Go to the repository's **Security** tab.
2. Click **Report a vulnerability**.
3. Describe the issue, including:
   - what is affected (file, route or dependency),
   - steps to reproduce or a proof of concept,
   - the impact you expect,
   - any fix you'd suggest.

Only the maintainers can see the report. This is a volunteer project, so responses are best effort. You'll be kept updated in the advisory thread, and credited when a fix is published unless you'd rather stay anonymous.

## Scope

Phase one has no backend, accounts or stored secrets, and makes no network requests at runtime. Relevant reports include:

- cross-site scripting or injection through rendered or `localStorage`-backed data,
- vulnerable or malicious dependencies,
- anything that would leak data or secrets once real data providers are added.

Market figures are simulated, so wrong numbers on screen are bugs, not security issues — please report those as normal issues.
