Blockworked ("we", "us") makes Blockwork, an open-source app for building
keyboard and mouse macros out of blocks, and Blockloom, an app for building
games out of blocks, and runs the websites around them.
Blockworked is not a company: it is a project run by Ethan Stokes, an
individual in Arkansas, United States, who is responsible for the personal
information described here. The websites are:

- **blockworked.com**, the main site;
- **community.blockworked.com**, the community block library;
- **support.blockworked.com** and the support@blockworked.com mailbox, the helpdesk;
- **translate.blockworked.com**, where people translate Blockwork and these sites.

This policy says what each of them collects, why, who else handles it, how
long it is kept and what you can ask us to do with it. The short version: the
apps and the browser extension keep everything on your device, except crash
reports you choose to send from Blockloom. The websites
only collect what you give them when you sign in, post, translate or ask for
help, plus what is needed to keep them running and free of spam. We don't
sell personal information, show ads, or use analytics or tracking cookies.

## The Blockwork app

Blockwork runs on your device. It has no telemetry, analytics or advertising,
and it does not send your macros, recordings, keystrokes, mouse activity or
usage anywhere.

- **Input.** Blockwork listens to keyboard and mouse input system-wide so it
  can trigger macros with hotkeys and record new ones. Input becomes part of a
  macro only while you are recording. Macros, variables and settings are files
  on your device; delete the app's configuration folder to remove them.
- **Update check.** The GitHub download asks GitHub's public releases API
  whether a newer version exists. The Microsoft Store version doesn't; the
  Store delivers its updates.
- **Block library.** My Blocks > Browse library downloads the pack list, and
  any pack you add, from community.blockworked.com and from any other library
  address you add in Settings.
- **Community sign-in.** If you sign in to the community library from the app
  (to publish packs, comment, or report a pack or comment), the app keeps a
  sign-in token in your system keyring, or in a file in the app's
  configuration folder where there is no keyring. Signing out removes it.
  What you send that way is handled as described under the community library
  below.
- **Blocks you use.** Blocks that reach the network, such as HTTP requests,
  contact only the addresses you put in them, when your macro runs.
- **Local connections.** The webhook server (off unless you turn it on in
  Settings) and the browser extension's connection listen only on your own
  computer (127.0.0.1). Other devices can't reach them.

## The browser extension

The Blockwork browser extension (Chrome, Edge and Firefox) lets your macros
click, type and read on web pages. It talks only to the Blockwork app on your
own computer, over a loopback connection paired with a key you copy from
Blockwork's Settings.

- **What it reads.** It reads or changes a page only when one of your macros
  asks it to, or when you use its popup, element picker or right-click menu
  item. It sends what a macro asks for (an element's text, the page's address
  and title, a script's result) only to that local app. It also tells the app
  which browser it is in, and when that browser gains or loses focus, so
  macros use the browser you used last.
- **What it keeps.** Your pairing key and port, the last selector you picked
  (not from private windows) and, in Firefox, the scripts you allowed are kept
  in the browser's extension storage. A selector can include words from the
  page, such as a button's name. You can remove allowed scripts from the popup.

Firefox lists browsing activity and website content as data the extension
needs, because it counts what goes to the app on your computer. None of it
reaches us. The extension has no servers, accounts, analytics or advertising,
and we don't sell or share your browsing data.

## Blockloom crash reports

Blockloom runs on your device and has no telemetry, analytics or advertising.
When the Blockloom editor, or the game runtime it starts, crashes, it saves a
crash report on your device. It sends that report to
community.blockworked.com only if you say so: after a crash Blockloom asks
first, unless you turned on "Send crash reports to Blockworked without
asking" in App settings (off by default). Don't send deletes the report.

A report holds the error message, where in Blockloom it happened (a source
file, line and stack trace), the thread, your Blockloom version, operating
system and processor type, the time of the crash, and up to 200 recent
problem lines from the run log (errors and warnings, never what a game says
with blocks). Blockloom replaces your home folder's path with `~` before
saving. Reports aren't tied to an account and we don't keep your IP address
with them; a keyed hash of it only limits how many reports one network can
send in an hour. Error messages and log lines can still name a project, an
actor or a file you made, so read the report on your device first if that
matters to you. Crash reports are read by Blockworked staff to fix bugs and
are deleted after 90 days.

Games you build with Blockloom never send crash reports.

## The websites

### Visiting

Our sites are served through GitHub Pages (blockworked.com) and Cloudflare
(everything else, and blockworked.com's domain). Like any web host, they see
your IP address, browser and the pages you request, and may keep that in
short-lived logs for security and operations. We don't run analytics on top
of that. The Download page asks GitHub's API for the latest release straight
from your browser, so GitHub sees that request too.

### Accounts

You need an account to submit packs, comment, report, file tickets on the
site, request a language or translate. Browsing and downloading packs, and
emailing support, need none. You can sign in with:

- **an email address and password.** We keep the address and a salted scrypt
  hash of the password, never the password itself. New passwords are checked
  against the Have I Been Pwned breach list; only the first five characters of
  the password's SHA-1 hash leave our servers.
- **GitHub or Google.** We keep the provider's account id, and the display
  name and profile picture address it gives us. We don't keep the provider's
  access tokens or ask for access to anything else.
- **passkeys and authenticator apps,** as extra protection. We keep a
  passkey's public key (its private key never leaves your device) and the
  authenticator app's secret, encrypted. Backup codes are stored only as
  hashes.

Your profile (display name, optional username and picture) is public on your
author page and next to what you post. We also keep a record of security
events on your account (sign-ins added or removed, password and email
changes, and support staff recovery actions) so we can protect it, and we
email you about them.

### Packs and comments

Packs you upload are reviewed before they are listed. Once listed, a pack,
its files and your public profile are visible to everyone and can be
downloaded by anyone. Comments are public under the pack. Reports you make
are seen only by moderators.

### Support

When you file a ticket or email support@blockworked.com, we keep your
messages, any images you attach, your name and the email address we reply
to. Tickets filed while signed in follow changes to your verified address
and require sign-in to read online. For tickets filed by email, a single-use
link expires after an hour. Staff read and answer tickets. Staff notifications
include a ticket number and staff link. We send them by email, by push
notification through ntfy and in a private staff channel on Discord. Mail to and from the @blockworked.com
mailboxes is handled by Cloudflare Email Routing and our own mail server,
and replies are sent through SMTP2GO.

### Translations

translate.blockworked.com uses your Blockworked account. When you save a
translation, suggestion, vote or comment, it goes to our Weblate server
under a contributor account made for you, named after your account's
internal id and showing your public display name. Weblate never gets your
real email address. Saved translations are contributed under the project's
licence (see the Terms), become part of the public translation history, and
are committed to our public GitHub repositories with your display name as the
author. Language requests and the people supporting them are kept so
administrators can act on them.

### Emails we send

Account emails (verification, password reset, security notices) and support
replies are sent through SMTP2GO. We don't send
newsletters or marketing.

### Keeping the sites free of spam

To stop spam and abuse we:

- show a Cloudflare Turnstile challenge on sign-up, password reset, new
  tickets, uploads from the website, and comments from new accounts.
  Turnstile looks at signals from your browser and device to tell people from
  bots; Cloudflare handles those under its own privacy policy, and they are
  not used for advertising;
- store a keyed hash of the IP address you post from (never the address
  itself) with comments, uploads, tickets and language requests, and on your
  account. We drop these hashes after 90 days, except where a network has
  been blocked for abuse, which stays until we lift the block. Rate limits on
  sign-in and email sending may count your IP address itself for up to an
  hour;
- limit how much new accounts and single networks can post, and may hold
  some posts for review;
- let moderators remove posts, roll back an account's recent activity, ban an
  account, or limit it so only it can see its posts. Moderation actions are
  logged so they can be reviewed and undone;
- check support email against the sender's SPF, DKIM and DMARC results, and
  block senders that send spam.

### Cookies

We use only cookies needed to run the sites, not tracking or advertising
cookies:

| Cookie | What it does | How long |
| --- | --- | --- |
| `__Host-session` | Keeps you signed in on Community | 30 days |
| `__Host-service` | Signs you in on one connected site | Up to 1 day |
| `__Host-ticket-…` | Opens one email support ticket | 1 hour |
| `__Host-…` | Protects one sign-in, passkey, authenticator setup or settings step | Minutes, at most an hour |
| `bw-theme` | Remembers light or dark theme | 1 year |
| `bw-lang` | Remembers the language you picked | 1 year |
| `bw-xsite` | Fades between our sites when you follow a link | 10 seconds |

The theme is also kept in your browser's local storage. Cloudflare may set
its own strictly necessary security cookies; Turnstile doesn't use cookies
for tracking.

## Who else handles data

We use these services to run Blockworked's sites. Each gets only what it needs:

- **Cloudflare** hosts the community, support and translation sites, their
  database and file storage, routes email, runs Turnstile, and connects our
  own servers to the internet. It also stores our encrypted backups.
- **GitHub** hosts blockworked.com, the source code, releases and the
  translation repositories, and provides GitHub sign-in.
- **Google** provides Google sign-in.
- **SMTP2GO** sends our emails.
- **ntfy** and **Discord** carry support notifications to staff (ticket numbers
  and staff links), and the first line of
  each new kind of Blockloom crash.
- **Have I Been Pwned** answers the password breach check described above.
- **Our own server** runs the Blockworked mailboxes and Weblate.

Some of them are in the United States, so your information may be processed
there and in other countries where they operate.

We share information otherwise only if the law requires it, to protect people
or our services from harm, or as part of handing the project to someone else,
who would be bound by this policy.

## How long we keep it

- Accounts and what you post stay until you delete them or we remove them.
- Community browser sessions last up to 30 days. Connected sites sign you
  out when that session ends. The Blockwork app renews 15-minute access
  tokens for up to 30 days. Older versions sign in for up to one day.
  You can revoke devices in account settings. We remove expired sessions,
  links and codes automatically.
- We keep staff account recovery requests and their outcomes for one year.
- Support tickets are kept so we can help you again later, until you ask us
  to delete them or delete your account.
- IP hashes are dropped after 90 days, as described above.
- Blockloom crash reports are deleted after 90 days.
- Encrypted backups are kept for up to a year, then deleted.

## Your choices and rights

- **See and change** your profile, email, password and sign-in methods under
  Account settings.
- **Deactivate** your account to hide your profile, packs and comments until
  you sign in again.
- **Delete** your account under Account settings > Security. Deletion
  removes your sign-in methods, profile, email address and comment text,
  unlists your packs, and redacts your support tickets and their images. We
  keep a minimal record that the account existed so its old packs can't be
  claimed by someone else, and a short security and moderation history. Pack
  files people already downloaded, translations already merged into the
  public projects, and backups (until they expire) aren't recalled.
- **Ask us** for a copy of your information, a correction, or deletion of
  something the settings don't cover, such as a ticket you sent by email, by
  writing to support@blockworked.com. Depending on where you live (for
  example the EU, UK or California) you may have more rights over your
  information, including to object to how we use it, and to complain to your
  local data protection authority. We'll answer within a month.

We use your information to run the services you asked for (your account,
posts, translations and support), to keep them secure and free of abuse
(which is in our and our users' legitimate interests), and where the law
requires it.

## Children

Blockwork's websites aren't meant for children under 13, and you must be 13
or older (or older, if your country requires it) to create an account. If you
believe a child has given us personal information, contact us and we will
delete it.

## Changes

When this policy changes we'll update the date at the top of this page, and
for significant changes we'll say so on the sites. Earlier versions are in the
history of the blockworked.com repository on GitHub.

## Contact

Questions or requests: support@blockworked.com, or
https://support.blockworked.com. Blockworked is run by Ethan Stokes,
Arkansas, United States.
