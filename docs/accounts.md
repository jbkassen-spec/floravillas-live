# Resident accounts

Admins create every login. There is no sign-up. All data is in a MySQL database on Afrihost.

## How it works

1. An admin adds a person, or pastes many rows from a spreadsheet.
2. The site shows a slip for each person with a login name and a temporary password. It is shown once, works once and expires after 30 days.
3. The person signs in, chooses their own password, then confirms their details or says what is wrong.
4. If someone forgets their password, an admin taps New password and hands over a new slip.

## Where things are on the server

| Folder in your home folder | What it holds |
|---|---|
| `public_html` | The website. `api/index.php` only starts the code below. |
| `floravillas-app` | The accounts code. Each deploy replaces it. |
| `floravillas-private` | `config.php` with the database password. You create it by hand. A deploy never touches it. |

## Opening accounts, once

Until these steps are done, the Residents page says that accounts are not open yet.

1. Make sure `https://floravillas.co.za` has a valid certificate. The accounts refuse to work without https.
2. In cPanel, open MultiPHP Manager and check that the domain uses PHP 8.1 or newer.
3. In cPanel, open MySQL Databases. Create a database, create a user with a generated password, and add the user to the database with All Privileges.
4. In File Manager, go to your home folder, not `public_html`. Create a folder named `floravillas-private`.
5. Copy `floravillas-app/config.example.php` into it, rename the copy to `config.php`, and fill in the database name, user and password. For `setup_key`, type a long random text of at least 24 characters.
6. Set the permissions of `config.php` to 0600.
7. Open `https://floravillas.co.za/setup.html`, enter the setup key and create the first admin.
8. Clear the `setup_key` in `config.php`. Setup also refuses to run again once an admin exists.

Never put the real `config.php` in GitHub, in `public_html`, in an email or in a chat.

## Safeguards

- Passwords are stored only as one-way hashes. Nobody can read them, including admins.
- Eight wrong tries for one login, or 40 from one connection, block it for 15 minutes.
- A reset, a switched-off login or a new password signs the person out everywhere.
- Residents and shareholders cannot use any admin request. The server checks this each time.
- The `audit_log` table records who created, changed, reset or switched off a login.

## Before real residents use it

- An independent security review.
- The privacy policy must describe the accounts, because it now says they are not open.
- Regular database backups in cPanel, and someone responsible for them.

## Tests

`npm run test:api` needs PHP and an empty MySQL or MariaDB database whose name contains "test". Set `FV_TEST_DB_HOST`, `FV_TEST_DB_NAME`, `FV_TEST_DB_USER` and `FV_TEST_DB_PASS`. GitHub runs these tests on each pull request.
