# Google and search

## The Google Maps entry

Flora Villas is already on Google Maps: [open the entry](https://www.google.com/maps/place/?q=place_id:ChIJGSg7YAChlR4RrTB8VowqwkE). Use that one. A second entry splits the reviews and can be removed as a duplicate.

Google does not allow a Business Profile for property that is for sale or to let. An office where staff meet people during set hours is allowed. So:

- **If the complex has a staffed office:** open the entry, choose **Claim this business** and follow the steps. Google may verify by phone, video or post.
- **If it does not:** open the entry, choose **Suggest an edit** and add the website. Do not claim it as an office that does not exist.

Use the same details as the website:

| Field | Value |
|---|---|
| Name | Flora Villas |
| Category | Apartment complex |
| Address | 1 Hull Street, Florida, Roodepoort, 1710 |
| Phone | 011 214 5200 |
| Website | https://floravillas.co.za/ |

Description: "Flora Villas is a secure complex of 132 apartments near Florida Lake in Florida, Roodepoort. Residents share a garden with a swimming pool, playground, thatched lapa and braai area, with guards on duty day and night."

Ask real residents for honest reviews, and answer every review. Never pay for reviews or write them yourself.

## Google Search Console

1. Open https://search.google.com/search-console and add a **Domain** property for `floravillas.co.za`.
2. Google shows a TXT record. Add it in the Afrihost DNS settings, next to the existing records, and choose **Verify**.
3. Under **Sitemaps**, submit `https://floravillas.co.za/sitemap.xml`.
4. Under **URL inspection**, enter the home page, `units.html`, `florida-roodepoort.html` and `buying-an-apartment.html`, and choose **Request indexing** for each.

Bing Webmaster Tools can import all of this from Search Console.

## Keeping it fresh

- When a unit changes, edit `src/data/units.json`, then `pricesChecked` and `updated.units` in `src/data/site.js`.
- When a guide or the home page changes, change its date in `updated`. The sitemap shows these dates, so only change one when the facts changed.
- Transfer duty is on the home page and in the buying guide. Check it against SARS after each Budget.
- Google stopped showing FAQ results in May 2026, so the questions on the home page carry no FAQ markup on purpose.

## Telling Bing about changes

The GitHub action **Tell search engines** runs every Tuesday and sends Bing the pages whose date changed in the last week. To send them sooner, deploy the site, then open Actions, Tell search engines, Run workflow.
