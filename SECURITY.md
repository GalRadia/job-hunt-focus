# Security

Job Hunt Focus keeps all data in `chrome.storage.local` on your device. It has no server, no account and no analytics.
This file describes what the extension trusts, what it doesn't, and how each risk is handled.

## Site access

The extension asks for as little access to websites as it can:

- **Blocking needs no site access.** During a focus session, a single block rule stops navigation to the sites on your list, matched by domain only. Blocking never reads page content. When a tab is blocked, the extension replaces Chrome's error page with its own focus page.
- **Posting checks need access to one site at a time.** When you turn on Watch for a posting, Chrome asks you to allow that one site, for example `https://jobs.acme.com`. Postings on sites you haven't allowed are flagged in the tracker, not fetched. When no watched posting needs a site anymore, the extension gives that site's access back.
- **No page is web-accessible.** Websites can't load or frame any extension page, so they can't detect that the extension is installed.

## Untrusted input and how it's handled

| Input | Risk | Mitigation |
|---|---|---|
| HTML of watched job postings | A hostile page stalls the background worker (ReDoS) or exhausts its memory | `htmlToLines` is a single linear pass, with no backtracking regex over the document. Responses are read only for HTML or text content types, up to 2 MB, with a 15 s timeout. Tests feed it hostile markup and assert it stays fast. |
| Posting URLs (saved, typed, or imported from CSV or a backup) | Background requests to `localhost`, your router or your LAN (SSRF/CSRF from inside your network) | `isPublicWebUrl` refuses IP literals, single-label and local-only hostnames (`.local`, `.internal`, `.lan`…), and URLs with credentials. A redirect to such an address is followed but its response isn't read. Requests carry no cookies and no referrer, and are only made to sites you allowed. |
| Page titles and URLs of saved tabs | Script injection into extension pages | All UI is built with `textContent`; there is no `innerHTML` anywhere. Links are rendered only for `http(s)` URLs through `safeUrl`. Titles are length-capped before parsing. |
| Imported CSV files | Script injection, oversized files, spreadsheet formula injection on export | Same rendering rules as above. Files over 5 MB are refused, and storage errors leave existing data untouched. Exported cells starting with `= + - @` get a `'` prefix. |
| Backup files (restore) | A hand-edited or foreign file injects bad values, oversized data or prototype keys | `parseBackup` rebuilds every record from type-checked fields and drops unknown keys, including `__proto__`. URLs go through `safeUrl`, domains through `cleanDomain`, and settings are clamped to the options-page limits. Lists and strings are capped, and files over 5 MB are refused. Restore is a single write, so it either applies fully or changes nothing. |
| Emails (Gmail replies, or text pasted into the tracker) | Hostile text stalls the classifier; a crafted sender or subject injects markup or Gmail search operators; email content leaks into storage | Email text is capped at 20 KB and matched with plain alternations of literal phrases (linear), with a ReDoS test. Results are rendered as text. The Gmail search is a fixed list of phrases; nothing from the tracker or an email goes into it. Only a fixed-format one-line update, the company and title of an added position (capped at 100 characters) and the message IDs are stored, never the email itself. Gmail can move a status only forward or to Rejected; a pasted email changes it only when you click. |
| Contact email addresses | A `javascript:` or crafted address becomes a link | `cleanEmail` accepts only plain addresses (letters, digits and `._%+-` before the `@`), so a `mailto:` link can't carry parameters or scripts. Anything else is refused. |
| Block and allow list entries | A malformed domain makes Chrome reject the whole rule, so nothing gets blocked | `cleanDomain` validates entries and converts them to punycode. If Chrome still rejects the rule, a notification says so instead of failing silently. |
| Extension messages | Another context drives the timer or the checks | Only messages from the extension's own pages are accepted (sender ID and URL checked). There are no content scripts. |
| Settings | Absurd values hang the UI | Numeric settings are clamped (goal ≤ 50, focus ≤ 240 min…) on save and on restore. The goal display is capped. |

Extension pages run under `script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`. That means no remote code, no `eval` and no inline scripts.

## Gmail scan

Optional, and only when you click **Scan Gmail**. There's no Google sign-in, OAuth client or token: the extension reads your own Gmail page.

- **Access:** `https://mail.google.com/*` as an *optional* host permission, requested on the click. The tracker's `releaseUnused()` keeps it. `scripting` injects one self-contained function (`readGmailRows`, `src/gmailpage.ts`) into a background tab the extension opened on a Gmail search, and the tab is closed afterwards.
- **What's read:** from the results list only: sender, subject, preview line and date, capped in length and at 500 rows. The background re-checks types and caps before use. Everything after that is the same classifier as pasted emails.
- **Untrusted input:** sender names, subjects and previews are attacker-controlled. They are only matched with the linear phrase rules and rendered as text.
- **Not signed in:** Gmail redirects to Google's sign-in page, which the extension has no access to, so the injection fails and the scan reports it.

## Known residual risks

- **DNS tricks.** A public hostname that resolves to a private IP isn't detected, because extensions can't resolve DNS. The request still carries no cookies, it only goes to a site you allowed, and its response is only scanned for "posting closed" phrases.
- **Other blockers.** Blocked pages are recognized by Chrome's "blocked by client" error. During a focus session, a page another extension blocked (an ad blocker, for example) also shows the focus page.
- **Gmail's page can change.** The page reader depends on Gmail's markup, which has no public contract. If it changes, the scan reports that it couldn't read the page; it never guesses.
- **Email classification is heuristic.** A crafted email could move a tracked position forward or to Rejected, or add a made-up position as Applied. It can't move a status backwards, and every change leaves a visible note on the position, so you can set it back.
- **Data at rest** is not encrypted, like all `chrome.storage` data. Anyone with access to your Chrome profile can read it. Backup files are plain JSON, so store them like any personal document.

## Build and supply chain

- There are no runtime dependencies. The only dev dependencies are `typescript`, `@types/chrome` and `puppeteer-core` (for end-to-end tests only).
- CI runs `npm audit` and installs with `--ignore-scripts`.
- CI uses a read-only token, doesn't persist checkout credentials, and pins every action to a full commit SHA. Dependabot keeps those pins and the npm dev dependencies up to date.

## Reporting a vulnerability

Please report it privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**. Don't open a public issue with exploit details.
