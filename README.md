# HomoLogo

*Homologeō: to speak the same thing.* Write down what God has said, in your own words, then say it out loud each day.

<img src="site/qr.svg" width="180" alt="QR code for the download page">

**Get it:** scan the code, or open <https://ciansteenkamp96.github.io/homologo/>. There is an Android app, and a browser version for everything else (without reminders). It's free, with no account and no ads.

## How it works

- You start with an empty list and write your own **confessions**, each with an optional reference in any form you like.
- **Today** holds the few you are focusing on (three to begin with). They stay from day to day until you swap one for a random one, choose another, or dismiss it.
- Say one out loud and tap **Spoken**. The words fill in and the sun comes up.
- **Reminders** are off until you add them: any times, any weekdays, with your own text. Each one starts a fresh round, and so does midnight.
- The **Library** keeps all of them, with how often and when you last spoke each one.

## Your data

Confessions are stored on your device. Settings → Export makes a copy you can keep or import elsewhere. Or sign in with Google to keep your devices the same, through a hidden folder in your own Google Drive that only this app can see. That is optional, and there is no server in between. Once a day the Android app asks GitHub whether there is a newer version; nothing about you is sent.

## For developers

Plain HTML, CSS and JavaScript in `www/`, with no build step. [Capacitor](https://capacitorjs.com) wraps it as an Android app (`android/`).

| | |
|---|---|
| `www/js/model.js` | all the rules, as pure functions |
| `www/js/native.js` | everything that only exists on Android |
| `www/js/drive.js` | sync through Google Drive |
| `site/` | the welcome page |
| `npm run serve` | the app on <http://localhost:8000> |
| `npm test` | the rules |
| `npm run test:ui` | a click-through in a browser (`npx playwright install chromium` first) |

Each push builds the app and waits for a real reminder on an Android emulator.

**Google sign-in** was set up once, as described in [SETUP-GOOGLE.md](SETUP-GOOGLE.md).

The app updates itself: Settings offers the newest GitHub release and Android installs it over the old one (`Updater.java`).

**To release:** set the version in `package.json` and `www/js/config.js`, and get that onto `main`. Then open [Actions → Android](https://github.com/CianSteenkamp96/homologo/actions/workflows/android.yml) and tap **Run workflow**. (Pushing a tag does the same: `git tag v1.2.3 && git push origin v1.2.3`.) GitHub signs the APK with the key in the repo secrets `KEYSTORE_BASE64` and `KEYSTORE_PASSWORD`. Android only accepts updates signed with that same key.

Fonts: Spectral and Figtree, under the SIL Open Font License (see `www/fonts`).
