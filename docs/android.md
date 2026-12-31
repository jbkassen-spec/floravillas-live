# The apps

Residents have one app: their bills, meters, moves and listings. The public website and the office pages are not part of it. There are two ways to get it.

## From the browser: the best way for most people

`https://floravillas.co.za/app.html` shows residents how to add Flora Villas to their home screen. It works on iPhone and Android, costs nothing, needs no app store and is always up to date. The settings are in `public/app.webmanifest`.

## As an Android file

GitHub builds these apps on each release. They can be installed side by side.

| App | File | Opens |
|---|---|---|
| Flora Villas | `flora-villas.apk` | The residents' pages on the live site |
| Flora Villas meters | `flora-villas-meters.apk` | Read a meter, for the meter reader. Finds the digits in a photo on the phone itself |
| Flora Villas test | `flora-villas-test.apk` | The residents' pages on the test site |

Without a signing key, the first two are called `-trial` instead. Do not give trial builds to residents: a newer one cannot update an older one. To install, download the file on an Android phone and allow the browser to install apps when asked.

Both resident versions tell the website that they are an app, and it leaves out what residents do not need. A link to any other page opens in the browser. Someone from the office who signs in to the app sees only their own account.

## Signing key

Android accepts an update only if it is signed with the same key, so keep the key and its passwords safe. If you lose it, everyone has to uninstall and reinstall. Create it once on a computer:

```sh
keytool -genkeypair -v -keystore floravillas.keystore -alias floravillas -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 floravillas.keystore
```

Add these repository secrets: `ANDROID_KEYSTORE_BASE64` with the output of the second command, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Never commit the keystore.

## Reading meters

1. The meter reader opens Flora Villas meters and signs in. In a browser, open Meters, then Read with a photo.
2. The app suggests the reading. The person checks it against the photo and corrects it if needed.
3. After the unit number is typed, the page shows who lives there, the last reading and how much was used since.
4. Saving stores the photo, the reading, what the phone suggested, the date and time, who took it and the owner. Residents can open the photo next to their reading.

The photo is made smaller before it is sent, which also removes any location the camera added. In a normal browser everything works the same, but the person types the reading.

## Not supported in the apps

Printing. Print from a browser.
