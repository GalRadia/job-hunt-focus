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

## Gmail (optional, off by default)

If you choose **Connect Gmail** in Settings, you sign in with Google and grant read-only access to your Gmail. Then, periodically:

- The extension searches your recent mail for messages from the companies in your tracker (by company name and the company's email domain).
- For each matching message it reads only the **sender, subject and Gmail's short preview snippet**, never the full message or attachments.
- On your computer, it decides whether the message looks like an interview invitation, a rejection, an offer or an application confirmation, and adds a one-line suggested update to that position, such as "Email from acme.com looks like an interview invitation". Your status only changes if you click to apply it.
- Nothing from your email is stored except that one-line update and the message IDs already checked. Nothing is sent to the developer or any server other than Google's Gmail API, which the request goes to directly from your browser.

**Disconnect** in Settings stops the checks and withdraws the access from Google. You can also remove it at any time at https://myaccount.google.com/permissions.

Job Hunt Focus's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Gmail data is used only to suggest status updates for your own applications. It is not used for advertising, not sold, not transferred to anyone, and not read by any person.

## Permissions

- **tabs**: reads the title and address of the current tab when you save a job or a tab session.
- **declarativeNetRequest**: blocks the sites on your list during a focus session, matched by domain only, without reading any page.
- **webNavigation**: notices when a tab was blocked, so the extension can show its focus page instead of Chrome's error page.
- **Access to a job site** (optional, one site at a time): asked for when you turn on "Watch" for a posting, so the extension can load that posting. Access to a site is given back when no watched posting needs it.
- **storage**: saves the data listed above on your device.
- **alarms** and **notifications**: run the focus timer, tell you when a session or break ends, and tell you when a watched posting closes.
- **contextMenus**: adds "Save job to tracker" to the right-click menu.
- **identity** (only if you connect Gmail): signs you in with Google to get the read-only Gmail access described above.

## Deleting your data

Remove items in the extension at any time. Settings has an "Export everything" button that saves all of your data to a file on your own computer; the file is never uploaded anywhere. Uninstalling the extension deletes all of its stored data.

## Contact

Questions about this policy: open an issue on the project's GitHub repository.
