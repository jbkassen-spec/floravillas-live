# Flora Villas website

Public site for the Flora Villas complex, 1 Hull Street, Florida, Roodepoort. Built with Astro into plain HTML, CSS and images, so the host does not need Node. Resident accounts use a small PHP service in `server/`, with the data in one private SQLite file; see `docs/accounts.md`.

```sh
npm ci
npm run dev      # local preview
npm run build    # writes dist/, which is committed and deployed
npm test         # checks dist/, so build first
npm run test:api # checks accounts, needs PHP and a test database
npm run test:staging # the same tests on the Cloudflare version
```

## Change a unit or a price

Edit `src/data/units.json`. Each unit needs a `slug`, `price`, `status` (`For sale` or `Under offer`), advert `url` and photos. Photos live in `public/img` as `<id>-640.webp` and `<id>-1400.webp`. Update `pricesChecked` in `src/data/site.js` at the same time.

## Design rules

All colours, sizes and spacing are tokens at the top of `public/style.css`. One typeface (Hanken Grotesk, self-hosted), one blue, light and dark. The logo in `src/data/logo.json` was traced from the sign on the entrance wall.

## Branches and releases

`main` is the live version, and cPanel deploys from it. Make each change on its own branch, run `npm run build`, commit the source and `dist/` together, and open a pull request. Delete the branch after merging. See `docs/afrihost.md` for the deploy steps.

## Test site and app

Creating a release puts it on the test site at `floravilla.otgr.co.za` and adds the Android test app to the release. See `docs/staging.md` and `docs/android.md`.

Google Maps, Search Console and keeping pages fresh: [docs/seo.md](docs/seo.md).
