# Putting the app in the Play Store

The app's permanent name is `za.co.floravillas.app`. It cannot change after the first upload.

## 1. Make the upload key, once

Open [Google Cloud Shell](https://shell.cloud.google.com), which runs in the browser and is free. Paste this and choose a password when asked:

```sh
keytool -genkeypair -keystore floravillas.keystore -alias floravillas -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Flora Villas"
base64 -w0 floravillas.keystore > key.txt
cloudshell download floravillas.keystore
cloudshell download key.txt
```

Keep `floravillas.keystore` and its password somewhere safe. Never send them to anyone. Delete both files from Cloud Shell afterwards: `rm floravillas.keystore key.txt`.

In the GitHub repository, open Settings, Secrets and variables, Actions, and add:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Everything in `key.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | The password |
| `ANDROID_KEY_ALIAS` | `floravillas` |
| `ANDROID_KEY_PASSWORD` | The same password |

## 2. Build

In GitHub, open Actions, Android app, Run workflow. When it is done, download `flora-villas-app` at the bottom of that page. It holds `flora-villas-play-store.aab`.

## 3. Upload to internal testing

In Play Console: Create app, name `Flora Villas Residents`, type App, Free. Then Testing, Internal testing, Create release, and upload the `.aab`. Accept Play App Signing.

## 4. Connect the website

In Play Console, find the page for Play app signing, and copy the SHA-256 fingerprint of the **app signing key**, not the upload key. Fingerprints are public. If Google shows more than one, copy them all. They go in `public/.well-known/assetlinks.json`:

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "za.co.floravillas.app",
    "sha256_cert_fingerprints": ["AA:BB:..."]
  }
}]
```

Deploy the website, then install the app from the testing link. The address bar must be gone.

## 5. Fill in the store pages

Pictures are in `android/store`. The people and amounts in them are made up. The app icon is `icon-512.png` there, and `feature.png` is the wide picture.

**Short description:** Bills, meter readings and moving forms for residents of Flora Villas.

**Full description:**

> Flora Villas is for people who own or live in an apartment at Flora Villas, 1 Hull Street, Florida, Roodepoort.
>
> See your bills and when they are due, and open the PDF. See your electricity and water readings, with the photo of the meter. Send the moving form before a truck comes, and see when it is approved. Put your apartment up for sale or to rent. Get a notification for a new bill or news from the office.
>
> You need a login from the office. There is no sign-up in the app.

| Question | Answer |
|---|---|
| Category | House & Home |
| Privacy policy | `https://floravillas.co.za/privacy.html` |
| Ads | No |
| Target age | 18 and over |
| Can people create an account in the app? | No, the office creates it |
| Is data encrypted on the way? | Yes |
| Can people ask for their data to be deleted? | Yes, as the privacy policy explains |
| Is data shared with other companies? | No |

**Data collected**, all to make the app work: name, email address, phone number, address (the unit number), user ID (login name), other financial information (bills), photos (listings), and device or other IDs (the address for notifications, only if turned on).

**App access:** Google's reviewers must be able to sign in. In the office pages, add a tenant with made-up details for a unit number that does not exist. Sign in once and choose a password. Leave two-step sign-in off for it. Give the login name and password only in Play Console, under App access, and keep the login working.

## 6. Publish

A personal developer account made after 13 November 2023 must first run a closed test with at least 12 people for 14 days in a row. Residents can be those people. Other accounts can publish straight away after Google's review.

## The meter reader's app

It is for one or two people, so keep it on internal testing, as a separate app in Play Console. It does not need the public store. From 2027, Android will also check apps installed from a file, so avoid sending the APK around.

## Each new version

A change to the website needs no new app. For a change in `android/`, run step 2 again and upload the new `.aab`.
