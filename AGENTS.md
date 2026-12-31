# Working on this repository

These rules are for everyone who changes the code, people and agents.

## Branches

One branch and one pull request for each change, so that each can be found and rolled back by itself. Start every branch from the latest `main`. Never push to `main`.

| Branch | For |
|---|---|
| `feat/name-of-feature` | Something new |
| `fix/name-of-bug` | Something that was broken |
| `refactor/name-of-refactor` | The same behaviour, with better code |
| `docs/name-of-docs-update` | Only documentation |
| `chore/name-of-chore` | Packages, build and other upkeep |

Use a few plain words, such as `feat/unit-enquiries`. Do not reuse a branch after it is merged.

## Before a pull request

1. `npm run build`, and commit `dist/`. cPanel publishes what is in it.
2. `npm test` and `npm run test:api`. For a change to the server, change `server/` and `worker/` together, and run `npm run test:staging` too.
3. Never commit passwords, keys or residents' details.

## Rolling back

1. On GitHub, open the merged pull request and choose **Revert**. Merge the pull request that this makes.
2. In cPanel, choose **Update from Remote**, then **Deploy HEAD Commit**.
3. Run `npm run smoke -- https://floravillas.co.za`.

If a later change touched the same files, GitHub may not offer Revert. Then make a `fix/` branch by hand. A rollback changes only code: the database keeps its data, and new tables stay without harm. Files that a change added also stay on the server, because deploying only copies.

## More

- [Accounts and security](docs/accounts.md)
- [Afrihost and deploying](docs/afrihost.md)
- [The apps](docs/android.md) and [the Play Store](docs/play-store.md)
- [Google and search](docs/seo.md)
