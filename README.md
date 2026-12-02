# Job Hunt Focus

A Chrome extension that keeps you focused while job hunting. It blocks distracting sites during Pomodoro sessions, tracks every application with CSV import and closed-posting detection, keeps a daily goal and streak, and saves tab sessions.

![Demo: starting a focus session, checking off an application, and the blocked-site page](docs/demo.gif)

## Features

- **Focus sessions.** A Pomodoro timer with a countdown on the toolbar icon and a notification when each phase ends. Sites are blocked only while you're focusing.
- **Two blocking modes.** *Block distractions* blocks a list you choose. *Job sites only* blocks everything except LinkedIn, Indeed, Glassdoor, Gmail, Docs and any other site you add.
- **Application tracker.** A full-page table of every position, with the status pipeline Saved → Applied → Interview → Offer / Rejected / Closed.
  - **Save a job in one click.** Use the popup or the right-click menu on any posting. The tab title is parsed into a role and a company, which you can edit in the table.
  - **Import your existing spreadsheet.** Save it as CSV from Excel or Google Sheets. Columns are matched by name in English or Hebrew (e.g. Company, Job Title, Status, Link, Date). Free-text statuses like "Phone screen" or "נדחה" are recognized. Re-importing updates rows instead of duplicating them. See [docs/sample-positions.csv](docs/sample-positions.csv).
  - **Notes, reflections and linked todos.** Expand any row to:
    - write notes
    - add todos linked to that position. A role's skills prompt suggestions, so a "Python Developer" posting suggests *Learn Python*.
    - write a reflection when a position is rejected, answering "what would I do better next time?". Moving a row to Rejected opens this box for you.
  - **Lessons from rejections.** Every reflection is collected below the table, so you can spot patterns across rejections.
  - **Linked todos in the popup** show which position they belong to and open it in the tracker.
  - **Export to CSV.** Exports are Excel-safe and keep Hebrew text intact.
  - **Replies from email.** Paste a recruiter's email and the tracker recognizes an interview invitation, a rejection, an offer or a confirmation, in English or Hebrew, and finds the position it's about. Optionally, connect Gmail to have replies checked for you; it only ever *suggests* the new status.
  - **Interview reminders.** Add the interview date and the recruiter's contact to a position, and get a notification that morning and an hour before.
  - **Follow-up nudges.** An application with no news for a week (you choose how long) is highlighted, with a one-click follow-up todo.
  - **Progress.** Applications per week, how far they got, how many got an answer, and the typical wait.
  - **Closed-posting detection.** Postings you watch are re-checked in the background (every 3 hours by default). A posting that's taken down is marked Closed and you get a notification. Chrome asks you to allow each job site once, so the extension never has access to sites you didn't choose.
- **Todo list** for everything else on your plate.
- **Daily goal and streak.** Finished to-dos and positions moved to Applied count toward a daily target, and the streak grows on every day you hit it.
- **Tab sessions.** Save a window of tabs under a name and reopen it later.
- **Keyboard shortcuts.** Alt+Shift+F starts or stops a focus session, and Alt+Shift+S saves the current tab as a job. Change them at `chrome://extensions/shortcuts`.
- **A focus page instead of a dead end.** A blocked site shows how much time is left, your progress and your next to-dos.
- **Backup and restore.** Settings can export everything (positions, todos, sessions, streak, settings) to one file and restore it after a reinstall or on another computer.
- **Private.** All data stays in `chrome.storage.local`. There are no accounts, and the only network requests are the posting checks you turn on. See [PRIVACY.md](PRIVACY.md).

![Application tracker](store/screenshots/2-tracker.png)

| | |
|---|---|
| ![Focus session](store/screenshots/1-focus.png) | ![Jobs tab in the popup](store/screenshots/5-jobs.png) |
| ![Blocked site page](store/screenshots/3-blocked.png) | ![Tab sessions](store/screenshots/4-sessions.png) |

## Tech

- Manifest V3 with a module service worker
- `declarativeNetRequest` block rules plus `webNavigation`, so blocking needs no site access and no web-accessible page
- Optional host permissions, requested per site when you watch a posting
- `chrome.identity` with a read-only Gmail scope, for the optional Gmail replies
- `chrome.alarms`, `chrome.storage`, `contextMenus` and `notifications`
- TypeScript compiled by plain `tsc`, with no bundler and no framework
- A dependency-free CSV parser and exporter, and regex-based posting checks that run in the MV3 service worker
- Unit tests with `node:test`, plus end-to-end tests with Puppeteer. The end-to-end tests load the real extension into Chrome for Testing and use a local fake internet to cover:
  - blocking in both modes
  - CSV import, backup restore and posting checks, with and without site access
  - the security guards: no requests to local-network addresses, hostile pages can't stall the worker, websites can't load or frame extension pages
- CI runs both on GitHub Actions and builds a store-ready `.zip`.

Posting checks read the page's HTML without running its JavaScript. Pages that load their content with JavaScript, or block automated requests (LinkedIn often does), show an error in the tracker instead of a wrong status.

## Develop

```sh
npm install
npm run build        # or: npm run watch
npm test             # builds, then runs the unit tests
npm run e2e:setup    # once: downloads Chrome for Testing into .cache/
npm run test:e2e     # loads the real extension in Chrome and tests it end to end (offline)
npm run preview      # UI preview with sample data at http://127.0.0.1:5179/popup.html (?focus, ?break, ?empty)
```

To load the extension:
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. After a rebuild, click the reload icon on the extension card.

### Gmail setup (optional)

The Gmail section in Settings stays hidden until `extension/manifest.json` has a real OAuth client:
1. In Google Cloud Console, create a project, enable the **Gmail API**, and set up the OAuth consent screen with the `gmail.readonly` scope. Add yourself as a test user.
2. Create an OAuth client of type **Chrome extension** with the extension's ID, and put its client ID in `oauth2.client_id` in the manifest.
3. For a stable ID, add the store's public key to the manifest as `"key"`. A public release needs Google's OAuth verification for this restricted scope.

To regenerate the store screenshots, keep `npm run preview` running and run `node tools/screenshots.mjs`. It uses headless Chrome.

## Publishing

The store package is the `extension/` folder, zipped. Every CI run builds it as an artifact, or build it locally:

```powershell
npm run build
Compress-Archive -Path extension\* -DestinationPath job-hunt-focus.zip -Force
```

Store screenshots and the promo tile are in `store/screenshots/`. Regenerate them with `npm run preview` plus `node tools/screenshots.mjs`. The privacy policy is [PRIVACY.md](PRIVACY.md), and the security model is [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
