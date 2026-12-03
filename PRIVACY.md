# Privacy Policy for Job Hunt Focus

_Last updated: December 2, 2026 (version 0.4)_

Job Hunt Focus does not collect, transmit, sell or share any personal data.

## What the extension stores

Everything the extension saves stays in your browser's local extension storage (`chrome.storage.local`) on your own device:

- your to-do items
- the positions in your application tracker: company, role, status, posting address, dates, notes and your reflections on rejections, whether you saved them from a page, added them by hand or imported them from a CSV file
- saved tab sessions (the addresses of tabs in a window you choose to save)
- interview dates and a contact name and email address for a position, if you add them
- your settings: site lists, timer durations, daily goal, posting-check and follow-up intervals, and whether Gmail checks are on
- if you connect Gmail: the IDs of the emails already looked at, so each is checked only once, and the one-line updates described below
- a count of completed to-dos and applications per day, used for the daily goal and streak

None of this data is sent to the developer or to any other server. The extension contains no analytics or tracking.

## Network requests

The only network requests the extension makes are **posting checks**. For positions where you've turned on "Watch", and only on job sites you've allowed, the extension periodically loads that posting's address directly from your browser, without your cookies. It does this to see whether the posting has been taken down. Only public websites are checked, never addresses on your own network, and no referrer is sent. The page is read only to look for closing phrases (such as "no longer accepting applications"), and nothing from it is stored except the result. You can turn this off for any position.

## Gmail scan (optional, only when you click it)

When you click **Scan Gmail** in the tracker, the extension asks once for access to mail.google.com, then:

- Opens a Gmail search in a background tab of your own browser, in the Gmail account you're already signed in to (or the one you name in Settings). There is no separate Google sign-in, and the extension gets no access to your Google account.
- The search covers the last 30 days (you can change this in Settings) and looks for application confirmations, interview invitations, rejections and offers by common phrases such as "Thank you for applying" or "regret to inform". It doesn't search for the companies in your tracker.
- From the results list it reads only the **sender, subject, preview line and date** of each conversation, never the full message or attachments. Then it closes the tab.
- On your computer, it decides whether each one looks like an interview invitation, a rejection, an offer or an application confirmation. If it's about a position in your tracker, it moves that position forward (or to Rejected) and adds a one-line note, such as "Email from acme.com looks like an interview invitation. Moved to Interview." A status never moves backwards. If it's about an application that isn't in your tracker (a confirmation, or a rejection or invitation that arrived first), it adds that position with the matching status, with the company and job title taken from the email.
- Nothing from your email is stored except that one-line note, the company name and job title of positions it adds, and a short key for each result already checked (Gmail's conversation ID and date). Nothing is sent to the developer or anywhere else.

You can remove the Gmail access at any time from the extension's details page in `chrome://extensions` (Site access).

## Permissions

- **tabs**: reads the title and address of the current tab when you save a job or a tab session.
- **declarativeNetRequest**: blocks the sites on your list during a focus session, matched by domain only, without reading any page.
- **webNavigation**: notices when a tab was blocked, so the extension can show its focus page instead of Chrome's error page.
- **Access to a job site** (optional, one site at a time): asked for when you turn on "Watch" for a posting, so the extension can load that posting. Access to a site is given back when no watched posting needs it.
- **storage**: saves the data listed above on your device.
- **alarms** and **notifications**: run the focus timer, tell you when a session or break ends, and tell you when a watched posting closes.
- **contextMenus**: adds "Save job to tracker" to the right-click menu.
- **scripting**, with optional access to mail.google.com (only if you use Scan Gmail): reads the Gmail search results described above, in a tab the extension opens and closes.

## Deleting your data

Remove items in the extension at any time. Settings has an "Export everything" button that saves all of your data to a file on your own computer; the file is never uploaded anywhere. Uninstalling the extension deletes all of its stored data.

## Contact

Questions about this policy: open an issue on the project's GitHub repository.
