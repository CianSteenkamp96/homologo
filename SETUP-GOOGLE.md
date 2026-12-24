# Setting up Google Drive sync

This is done once, by the owner of the app, and it is free. It takes about 15 minutes, on a computer. Afterwards anyone with a Google account can turn on sync in the app.

Google moves buttons around from time to time. The names below match its documentation as of December 2026.

**Use your personal Google account, not a work account.** Whoever creates the project owns it.

## 1. Create the project

1. Go to <https://console.cloud.google.com/projectcreate>. Accept the terms if Google asks. You don't need a billing account or a free trial; skip those offers.
2. **Project name:** `HomoLogo`. If there is a **Location** or **Organization**, leave it at "No organization". Click **Create**.
3. In the project picker at the top of the page, make sure **HomoLogo** is selected. Check this again on every page below.

## 2. Turn on the Drive API

4. Go to <https://console.cloud.google.com/apis/library/drive.googleapis.com> and click **Enable**.

## 3. Describe the app

5. Go to <https://console.cloud.google.com/auth/overview> and click **Get started**.
6. **App name:** `HomoLogo`. **User support email:** your own address. Next.
7. **Audience:** choose **External**. Next.

   > Don't choose **Personal**. It works only for your own account, and it can never be changed.

8. **Contact information:** your own address. Next. Agree to the policy, then **Create**.
9. Open **Branding** in the left menu and fill in:
   - **Application home page:** `https://ciansteenkamp96.github.io/homologo/`
   - **Application privacy policy link:** `https://ciansteenkamp96.github.io/homologo/privacy.html`
   - **Authorized domains:** `ciansteenkamp96.github.io`
   - Leave the **logo** empty. A logo makes Google ask for verification.

   Click **Save**.

## 4. Choose the one permission

10. Open **Data access** → **Add or remove scopes**.
11. Under **Manually add scopes**, paste this, then click **Add to table**, **Update** and **Save**:

    ```
    https://www.googleapis.com/auth/drive.appdata
    ```

    It should appear under **non-sensitive** scopes. It covers only the app's own hidden folder.

## 5. Publish

12. Open **Audience** and click **Publish app** → **Confirm**. The status should now be **In production**.

    Without this, only people you list by hand can sign in, and Google makes them approve again every seven days.

## 6. Create the two clients

**For the Android app**

13. Open **Clients** → **Create client**. **Application type:** Android. **Name:** `HomoLogo Android`.
14. **Package name:**

    ```
    io.github.ciansteenkamp96.homologo
    ```

15. **SHA-1 certificate fingerprint:**

    ```
    42:FA:1F:93:94:E1:C6:1C:0E:82:0A:7C:3A:3F:2C:69:FE:D5:1F:00
    ```

16. Click **Create**. You don't need to copy anything. Skip "Verify ownership"; that is only for Play Store apps.

**For the browser version**

17. **Create client** again. **Application type:** Web application. **Name:** `HomoLogo web`.
18. Under **Authorized JavaScript origins**, add exactly this, with no slash at the end:

    ```
    https://ciansteenkamp96.github.io
    ```

    Leave **Authorized redirect URIs** empty.
19. Click **Create** and copy the **Client ID**. It ends in `.apps.googleusercontent.com`.

## 7. Put the client ID in the app

20. Paste it between the quotes of `GOOGLE_CLIENT_ID` in `www/js/config.js` and release a new version (see the README). Sync then appears under Settings.

The client ID is not a secret; every web page that uses Google sign-in shows one. If Google also shows a **client secret**, the app doesn't use it. Don't share it or put it in the repo.

## Good to know

- **Google may show the web address instead of the name HomoLogo** when someone signs in. Showing the name needs Google's brand verification, which is optional.
- New clients can take from five minutes to a few hours to start working.
- **"origin_mismatch"** in the browser: step 18 isn't exactly right.
- **Error 10** in the Android app: the package name or fingerprint in steps 14 and 15 isn't exactly right, or the app wasn't installed from the GitHub release.
- **"access_denied"**: step 12 was missed.
- Google deletes clients that nobody has used for six months, and sends an email first.
