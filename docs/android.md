# The Android app

The app shows the website, and adds a meter reader that finds digits in a photo on the phone itself. Photos are not sent to Google or any other service. There are two versions, which can be installed side by side:

- **Flora Villas test** opens the test site.
- **Flora Villas** opens the live site. It is built only when there is a signing key.

## Get the test app

Each release on GitHub gets `flora-villas-test.apk`. Download it on an Android phone and allow the browser to install apps when asked. Without a signing key, uninstall the old test app before installing a new one.

## Signing key

Android accepts an update only if it is signed with the same key, so keep the key and its passwords safe. If you lose it, everyone has to uninstall and reinstall. Create it once on a computer:

```sh
keytool -genkeypair -v -keystore floravillas.keystore -alias floravillas -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 floravillas.keystore
```

Add these repository secrets: `ANDROID_KEYSTORE_BASE64` with the output of the second command, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Never commit the keystore.

## Reading meters

1. An admin opens Meters, then Read with a photo.
2. The app suggests the reading. The person checks it against the photo and corrects it if needed.
3. After the unit number is typed, the page shows who lives there, the last reading and how much was used since.
4. Saving stores the photo, the reading, what the phone suggested, the date and time, who took it and the owner. Residents can open the photo next to their reading.

The photo is made smaller before it is sent, which also removes any location the camera added. In a normal browser everything works the same, but the person types the reading.

## Not supported in the app

Printing. Print login slips and the gate list from a browser.
