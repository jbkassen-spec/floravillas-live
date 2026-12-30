# Publishing to Afrihost

Not yet tested against the real Afrihost account.

1. In GitHub, open Actions, choose Publish, and enter the live address. This builds the site and writes the finished files to the `production` branch.
2. First time only: back up `public_html` in cPanel, because deploying overwrites files with the same names.
3. First time only: in cPanel, open Git Version Control and create a repository from this one's clone address. Clone it outside `public_html`, and check out the `production` branch.
4. For each release: open the repository under Manage, choose Pull or Deploy, then Update from Remote, then Deploy HEAD Commit.

The publish step replaces the history of `production` each time. If cPanel reports that it cannot fast-forward, remove the repository entry in cPanel and add it again.

If the plan has no Git Version Control, upload the contents of `dist/` to `public_html` with File Manager. The result is the same.
