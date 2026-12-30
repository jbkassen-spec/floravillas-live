# Publishing to Afrihost

cPanel deploys straight from `main`. The finished site is committed in `dist/`, and `.cpanel.yml` copies that folder into `public_html`, so the server does not need Node.

First deployed on 30 December 2026. The domain's A records for `floravillas.co.za` and `www` point to the cPanel server, 154.0.163.158.

## First time only

1. Back up `public_html`. Deploying overwrites files with the same names.
2. In cPanel, open Git Version Control and choose Create. Clone `https://github.com/jbkassen-spec/floravillas-website.git` into `repositories/floravillas-website`, never inside `public_html`.
3. Under Manage, Basic Information, check that the checked-out branch is `main`.
4. Check that the domain has a valid SSL certificate, because the site sends every visitor to https.

## Each release

1. Merge the pull request into `main` on GitHub.
2. In cPanel, open the repository under Manage, then Pull or Deploy.
3. Choose Update from Remote, then Deploy HEAD Commit.

If cPanel says it cannot deploy, check that the branch is `main` and that nobody edited files inside the repository folder on the server.

## Unit pages

Each deploy removes `unit-*.html` and `*-unit.html` from `public_html` before copying, so a unit taken out of `src/data/units.json` goes offline. Keep new unit slugs in one of those two forms.
