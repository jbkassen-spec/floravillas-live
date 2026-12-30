# Publishing to Afrihost

The release script and the copy step are tested locally, but not yet on the real Afrihost account.

## First time only

1. Back up `public_html` in cPanel. Deploying overwrites files with the same names.
2. In GitHub, open Actions, choose Publish, then Run workflow. This builds the site and writes the finished files to the `production` branch.
3. In cPanel, open Git Version Control and choose Create. Keep "Clone a Repository" on, and use `https://github.com/jbkassen-spec/floravillas-website.git`. Set the path to `repositories/floravillas-website`, never inside `public_html`.
4. Open the repository under Manage. On Basic Information, set the checked-out branch to `production` and save.
5. On Pull or Deploy, choose Deploy HEAD Commit.
6. In cPanel, check that the domain has a valid SSL certificate, because the site sends every visitor to https.

## Each release

1. In GitHub, run the Publish workflow.
2. In cPanel, open the repository, then Pull or Deploy. Choose Update from Remote, then Deploy HEAD Commit.

## Unit pages

Each deploy removes `unit-*.html` and `*-unit.html` from `public_html` before copying, so a unit taken out of `src/data/units.json` goes offline. Keep new unit slugs in one of those two forms.
