# The test site

`https://floravilla.otgr.co.za` is for trying things out before they reach residents. Use made-up people and amounts only.

## How the two sites relate

| | Test site | Live site |
|---|---|---|
| Address | floravilla.otgr.co.za | floravillas.co.za |
| Runs on | Cloudflare, with a D1 database | Afrihost, with MySQL |
| Accounts code | `worker/index.js` | `server/*.php` |
| Updated by | Creating a release on GitHub | Update from Remote and Deploy HEAD Commit in cPanel |
| Data | Its own, never copied from the live site | Residents' real data |

Both come from `main`. There is no staging branch. The pages are the same files. Cloudflare cannot run PHP or MySQL, so the accounts code exists twice. The same tests in `tests/api/api.test.js` must pass on both, and GitHub checks this on each pull request. When you change one, change the other.

## Once: add three secrets on GitHub

Open Settings, Secrets and variables, Actions, then New repository secret.

| Name | What it is |
|---|---|
| `CLOUDFLARE_API_TOKEN` | A token from the Cloudflare dashboard, under My Profile, API Tokens. Start from the "Edit Cloudflare Workers" template, add D1 Edit for the account, and limit the zone to otgr.co.za. |
| `CLOUDFLARE_ACCOUNT_ID` | Shown in the Cloudflare dashboard, under Workers. |
| `STAGING_SETUP_KEY` | A long random text of at least 24 characters that you make up. You need it once, to create the first admin. |

## Put a version on the test site

1. On GitHub, open Releases, choose Draft a new release, and create a tag such as `v0.1.0` on `main`.
2. Choose Publish release. The Staging workflow tests the code, updates the database and deploys. It takes a few minutes.
3. The first time, open `https://floravilla.otgr.co.za/setup.html` and enter the setup key to create the first admin.

If a release worked well on the test site, deploy `main` in cPanel. Check first that nothing new was merged since the release.

## Differences to know about

- PDFs can be up to 1.9 MB on the test site, and 5 MB on the live site.
- Passwords are protected less strongly than on the live site, because Cloudflare's free plan limits computing. Do not use a password you use elsewhere.
- Search engines are told to stay away, but anyone with the address can open the public pages.
