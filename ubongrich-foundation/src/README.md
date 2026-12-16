# Where to find and edit each part of the website

The code is grouped into folders, one for each page, section and feature.
**Edit the files in `src/`. Do not edit `public/index.html` or `public/admin/index.html` by hand.**
Those two files are built automatically from the files here every time the site is deployed.

## How it works (in plain English)

- `src/website/index.html` is the **page map** for the website. It lists every section in order, for example
  `<!-- @include pages/about/about.html -->` means "put the About page here".
- `src/admin/index.html` is the page map for the admin portal.
- When you save a change on GitHub, Cloudflare runs `node build.mjs`. It joins the files back into
  `public/index.html` and `public/admin/index.html`, then puts the site live, as before.
- If someone edits `public/index.html` (or `public/admin/index.html`) directly, the build **stops** and the
  live site stays as it was. Nothing is lost: copy the change into the matching file here and save again.

## Editing on GitHub

1. Open the folder for the part you want (see the lists below), click the file, then click the pencil (Edit).
2. Make the change and click **Commit changes**.
3. Cloudflare deploys it in a minute or two.

Each file holds one kind of code: `.html` is the text and layout, `.css` is the look (colours, sizes,
spacing), `.js` is what it does (buttons, forms, loading). Always keep a file's code inside that file:
the build only joins the files, it does not check or change them.

**Releasing an update for app users:** also raise the number in `public/version.json` and the
`<meta name="ub-build">` line in `website/head/meta-and-fonts.html` (website) or in `admin/index.html`
(admin), and write one or two short notes. The tests fail if they do not match.

## Website (`src/website/`)

| Folder | What is in it |
|---|---|
| `head/` | Page title, description for Google and sharing, fonts, app icons (`meta-and-fonts.html`), and tiny scripts that must run first (`early-scripts.html`) |
| `styles/` | Site-wide look: brand colours and fonts (`base.css`), big-screen and layout fixes, shared section styles |
| `layout/header/` | Top bar: logo, menu, Donate button, Dark/Light button |
| `layout/footer/` | Footer: links, contact details, copyright |
| `layout/opening-splash/` | The animated welcome screen shown when the app opens |
| `pages/home/hero/` | The top banner of the home page: big title, tagline, buttons, picture |
| `pages/home/stories-slider/` | The photo story slideshow under the banner |
| `pages/home/intro/`, `explore/`, `forgotten-and-donate/`, `books-and-partners/` | The other home page sections, in order |
| `pages/about/`, `mission/`, `focus/`, `initiatives/`, `founder/` | The About pages |
| `pages/impact/`, `stories/`, `get-involved/`, `outreach/` | Impact, Stories and Updates, Get Involved, Our Next Outreach |
| `pages/donate/` | Donate page: layout, form steps, sending to Paystack, the return from Paystack, the Thank you page |
| `pages/contact/` | Contact page and contact form |
| `pages/transparency/`, `safeguarding/` | Transparency and Safeguarding pages |
| `pages/faq-and-legal/` | FAQ, Privacy Policy, Terms and Conditions, Cookie Policy |
| `features/book-shop/` | Book shop page, book cards, the book window (order form), delivery fees, picture gallery |
| `features/book-tracking/` | The "Track your book" page |
| `features/live-chat/` | The chat button and chat window, chat colours |
| `features/currency-picker/` | The branded currency menu |
| `features/dark-light-mode/` | Dark / Light display switch |
| `features/notifications/` | Pop-up alerts on phones (order updates, chat replies) |
| `features/app-install/` | Cookie notice, "Get our app" card, "Stay in the loop" notifications card |
| `features/app-updates/` | The "Update ready" card for app users |
| `features/announcement-bar/`, `popups/`, `giving-figures/`, `scriptures/`, `video-showroom/`, `page-blocks/` | Things the admin switches on from the portal |
| `features/style-studio/`, `effects-studio/`, `motion/`, `site-engine/` | Colours, moving effects, animations and the engine that places admin content on pages |
| `features/back-to-top/`, `internet-signal/`, `visit-stats/` | Back-to-top button, offline / slow-connection notice, privacy-friendly visitor counts |
| `core/` | The engine everything depends on: settings, menu, loading content from Cloudflare and Firebase, page switching, the on-page editor (`?admin`). Change with care. |

## Admin portal (`src/admin/`)

| Folder | What is in it |
|---|---|
| `styles/` | The admin look and its animations |
| `layout/` | The welcome screen, the page frame, the side menu and the list of admin pages |
| `sign-in/` | Sign-in screen and sign-in safety (two-step codes, pauses after wrong passwords) |
| `dashboard/` | The dashboard |
| `donations/` | Donations, supporters, item offers and corporate enquiries, donation settings |
| `finance/` | Account history and public giving figures |
| `messages/` | Contact form messages |
| `live-chat/` | Live chat and chat look |
| `book-shop/` | Books and orders, delivery desk and tracking |
| `website/` | Everything under Website in the menu: pages and layout, pop-ups, announcement bar, scriptures, style studio, video showroom, stories, partners, outreach and more |
| `notifications/` | Alerts, the notification bell, phone push alerts, App notifications |
| `analytics/` | Website analytics |
| `team/` | Team and roles, audit log |
| `system-check/` | System check (what is connected) |
| `core/` | Firebase set-up, shared helpers, data loading, install-as-app, app updates. Change with care. |

## Not in this folder

- `worker/src/index.js`: the server (payments, orders, admin actions). It is deployed separately by Cloudflare.
- `public/`: pictures (`public/img/`), app icons, `version.json` and the built pages.
- `firestore.rules`: database security rules (pasted into the Firebase console).

## Checking your work (for developers)

```bash
node build.mjs           # build public/ from src/
node build.mjs --check   # only check that public/ matches src/
node worker/test.mjs     # all tests, including "public matches src"
```
