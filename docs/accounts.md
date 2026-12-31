# Resident accounts

Admins create every login. There is no sign-up. All data is on Afrihost, in one private SQLite file. The hosting plan has no MySQL, but the code can also use it.

## How it works

1. An admin adds a person, or pastes many rows from a spreadsheet.
2. The site shows a slip for each person with a login name and a temporary password. It is shown once, works once and expires after 30 days.
3. The person signs in, chooses their own password, then confirms their details or says what is wrong.
4. If someone forgets their password, an admin taps New password and hands over a new slip.

## Who can do what

| Access | Sees | Can change |
|---|---|---|
| Resident | Their own bills, meters, moves and details | Their own password, details check and moving form |
| Shareholder | Every portfolio, bill, meter, move and report. No phone numbers, emails or login names | Nothing |
| Meter reader | Meters only, without names | Adds readings with a photo |
| Agency | Its own listings | Its own listings |
| Admin or trustee | Everything | Everything |

Owning a unit does not give shareholder access by itself. An admin chooses it for each person, because it shows what every household owes.

## The month, step by step

1. **Around the 22nd:** the meter reader signs in, opens Read a meter, and photographs each meter. The Meters page shows which units are left.
2. **When all are read:** an admin opens Meter report, looks at the units marked to check, and taps Download for Trafalgar. The file opens in Excel. The site does not email it.
3. **When Trafalgar raises the statements:** an admin adds them on the Bills page, with a PDF for each unit.

Readings from the 15th to the 14th of the next month count for that month, so a late reading still lands in the right report. The report shows how much was used. It does not work out charges.

## Bills

On the Bills page, choose the kind of bill, the month and the due date. Then paste one line per bill: unit number or login name, and the amount.

- A bill goes to a person, not a unit. If a unit has more than one login, use the login name.
- PDFs are optional. Name each file after the unit or login name, such as `130.pdf`. They can also be added later.
- Nothing is sent if any line is wrong, or if the person already has that bill for that month.
- Mark bills as paid by hand. The site does not take payments or connect to a bank.
- To correct a bill, withdraw it and send it again.
- The site does not email residents about new bills yet.

## Meters

On the Meters page, choose electricity or water and the date, then paste unit number, reading and meter number.

- Tick the box for new meters the first time, and whenever a meter is replaced.
- A reading must fit between the earlier and later ones. Remove a wrong last reading and add it again.
- A new household sees readings from the last one before they arrived. They never see the earlier household's use.

Readings can also be taken with a photo. See `docs/android.md`.

## Moves

Residents use the moving form to move in, move out or move furniture. It follows the body corporate's movement control form.

- The form needs 48 hours' notice, a start time between 8am and 6pm, and confirmation of the 4 ton and 3 metre limits and the rules.
- The unit, and whether someone is an owner or a tenant, come from the office's records.
- An admin approves or declines on the Moves page. For a tenant, the admin first confirms that the owner agrees.
- Print for the gate makes a list of approved moves, with space for the truck registration and the guard's signature.
- The site does not email Trafalgar or the security guard. Until they agree to work from this page, keep sending them the form as before.

## Listings

Owners and agencies add apartments for sale or to rent, with their own photos, on `listings.html`. Owners get there from their account page.

- An owner can only list their own unit. Tenants cannot list. An agency can list any unit, and sees nothing about residents.
- Nothing is public until an admin approves it on the Listings page. A change to an approved listing takes it off until it is approved again. What an admin adds goes on at once.
- A listing comes off after 60 days unless it is renewed, when it is removed, or when the login of the person who added it is switched off.
- For an agency login, open Residents, choose Add a person, set Access to Agency and leave the unit empty.
- The apartments that came from adverts are still in `src/data/units.json`. Replace each one with a listing from its owner or agency, and then take it out of that file.

## Updating the database

The app updates its own tables after a deploy. Every statement in `server/schema.sqlite.sql` and `server/schema.sql` must be safe to run again. Change both together. A test compares them.

## Where things are on the server

| Folder in your home folder | What it holds |
|---|---|
| `public_html` | The website. `api/index.php` only starts the code below. |
| `floravillas-app` | The accounts code. Each deploy replaces it. |
| `floravillas-private` | `config.php`, `portal.sqlite` with all the data, and `files` with the PDF bills and meter photos. The first deploy makes it, and later ones never change it. |

## Opening accounts, once

Until these steps are done, the Residents page says that accounts are not open yet.

1. Make sure `https://floravillas.co.za` has a valid certificate. The accounts refuse to work without https.
2. In cPanel, open MultiPHP Manager and check that the domain uses PHP 8.1 or newer.
3. Deploy. The first deploy makes the `floravillas-private` folder with `config.php` and a random one-time code in `setup-code.txt`. Later deploys leave the folder alone.
4. In File Manager, open `floravillas-private` in your home folder and copy the code from `setup-code.txt`. You may replace it with your own, of at least 24 letters and numbers.
5. Open `https://floravillas.co.za/setup.html`, enter the code and create the first admin. This also creates the database file, and removes `setup-code.txt`.

Never delete `config.php` or `portal.sqlite`. The first holds the settings and the second holds all the data.

To use MySQL instead, remove the `sqlite` line in `config.php` and fill in the database name, user and password. This starts empty: data does not move over by itself.

Never put the real `config.php` in GitHub, in `public_html`, in an email or in a chat.

## Backups

Everything is in the `floravillas-private` folder: the data, the PDFs, the meter photos and the settings.

- **To back up:** in File Manager, compress `floravillas-private` and download the zip. Do it at a quiet time, so that nobody is saving, at least monthly after the statements are loaded. Then delete the zip from the server and keep your copy somewhere private.
- **To restore:** put the folder back in your home folder, next to `public_html`.

## Safeguards

- Passwords are stored only as one-way hashes. Nobody can read them, including admins.
- Eight wrong tries for one login, or 40 from one connection, block it for 15 minutes.
- A reset, a switched-off login or a new password signs the person out everywhere.
- Residents and shareholders cannot use any admin request. The server checks this each time.
- The `audit_log` table records who created, changed, reset or switched off a login.

## Before real residents use it

- An independent security review.
- A lawyer should read the privacy policy, cookie policy and terms. They describe the accounts, including that shareholders can see what each unit owes.
- Register the body corporate's Information Officer with the Information Regulator.
- Regular backups of the database and the `floravillas-private/files` folder, and someone responsible for them.

## Tests

`npm run test:api` needs PHP and uses a SQLite file. To test MySQL or MariaDB, make an empty database whose name contains "test", and set `FV_TEST_DB_HOST`, `FV_TEST_DB_NAME`, `FV_TEST_DB_USER` and `FV_TEST_DB_PASS`. GitHub runs all three on each pull request.

## Signing in and staying signed in

| Account | Signed out after no activity for | At most |
|---|---|---|
| Admin or trustee | 30 minutes | 12 hours |
| Shareholder | 1 hour | 12 hours |
| Agency | 1 hour | 12 hours |
| Meter reader | 2 hours | 12 hours |
| Resident | 2 days | 7 days |

The times are in `STAY`, in `server/signin.php` and `worker/index.js`. Change both.

Two-step sign-in is optional for most people. An admin must turn it on before anything else opens. It uses any authenticator app and needs no outside account. A person who loses their phone uses a recovery code. If those are lost too, an admin taps **Lost phone** on the Residents page, after making sure who is asking. An admin cannot do that for their own login, so keep two admins.

If the only admin is locked out: in cPanel, open File Manager, go to `floravillas-private`, and make a file named `reset-two-step.txt` with only the login name in it. Then sign in with the password. The file works once and deletes itself, all admins get a notice, and the admin sets up two-step sign-in again. So protect the hosting account with its own two-step sign-in.

## Notifications

A notice is saved for a new bill, an answer about a move or a listing, and a message from the office. Admins get one for a new move, listing or correction. People who turned notifications on also get a tap on their phone. The tap carries no text: the phone fetches it from our server. The key for the taps is made by the server, in `floravillas-private/push-key.pem`. If it is lost, everyone must turn notifications off and on again.

On an iPhone, notifications work only in the app on the home screen. They do not work in the Android APK, only in the app installed from Chrome.

## Security checks

- `npm run smoke -- https://floravillas.co.za` checks the live site from the outside and changes nothing. Run it after each deploy.
- `npm run test:api` attacks a copy of the server: database injection, other people's data, forged requests, double taps, floods and guessing.
- Pages allow only our own scripts, by a content policy in each page. A new inline script will not run unless its fingerprint is added in `src/layouts/Page.astro`.
- A person can always change the pages in their own browser. That gives them nothing, because the server checks every request again.
- The Activity page, linked from Residents, shows sign-ins, failed tries, who looked at what and who changed what. Sign-ins and views are kept for one year.
- After 8 wrong tries a login waits 15 minutes. After 30 in a day it waits until tomorrow, or until the office gives a new password.
- Server errors are in `floravillas-private/errors.log`, without personal details from the database.
- GitHub checks the packages for known weaknesses on each pull request and every Monday, and offers updates each week. PHP uses no packages.
