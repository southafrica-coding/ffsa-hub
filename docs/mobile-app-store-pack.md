# FFSA Hub — public App Store listing pack (login required)

Ready-to-paste copy for a **public** App Store listing. Anyone can download the app; every screen after launch needs an FFSA Hub account. Nothing in this file is submitted automatically. The TestFlight workflow is manual (`workflow_dispatch`) and is not run by this pack.

Bundle ID (pre-approved default): `com.ffsouthafrica.hub`  
App name on the device: **FFSA Hub**

---

## Listing copy

### App Name (30 characters max)

```
FFSA Hub
```

### Subtitle (30 characters max)

```
Schools, prayer, tickets
```

### Promotional Text (170 characters max)

```
Sign in with your FFSA Hub account to see what needs you, your tickets, prayer sets, bookings, and outreach finance — on your iPhone.
```

### Description

```
FFSA Hub is the iPhone app for Fire and Fragrance South Africa. Sign in with the same email and password you use on the website.

What you can do
• Home shows what needs you, with a shortcut to Departments when this Hub has them
• My Tickets: your event QR codes, ready at the door
• Prayer Room: the week, your sets, and practice
• Bookings: request a space or a vehicle, and follow the answer
• My Finance: outreach budgets, expenses, and receipt photos
• Me: your profile, documents, notification settings, and Face ID lock

Who it is for
Staff, students, and volunteers who already have an FFSA Hub account. There is no public sign-up in the app. If you have been accepted onto a school or invited as staff, use the email from that invite.

Privacy
The app uses the camera to scan ticket QR codes, photograph receipts, and photograph a vehicle or identity document when you choose to. Face ID is optional and stays on this phone. See the privacy policy for how FFSA looks after your details.

Support
If you cannot sign in, use Forgot password on the sign-in screen, or contact the FFSA office.
```

### Keywords (100 characters max, comma-separated, no spaces after commas)

```
FFSA,Fire and Fragrance,prayer,tickets,bookings,school,outreach,ministry,South Africa
```

### Support URL

```
https://www.fireandfragrance.com
```

Public Fire and Fragrance South Africa site. Office support email: `info@fireandfragrance.com`.

### Privacy Policy URL

```
https://www.ffsahub.com/legal/consent?kind=privacy
```

### Marketing URL (optional)

```
https://www.ffsahub.com
```

---

## App Privacy (Nutrition Label)

Answer these in App Store Connect → App Privacy. The app does **not** track people across other companies' apps or websites.

| Data type | Collected | Linked to identity | Used for tracking | Purpose |
|---|---|---|---|---|
| Email Address | Yes | Yes | No | App Functionality (sign-in) |
| Name | Yes | Yes | No | App Functionality (profile) |
| Phone Number | Yes | Yes | No | App Functionality (profile, bookings) |
| Photos or Videos | Yes | Yes | No | App Functionality (receipts, vehicle checks, licence / passport photos the person chooses to upload) |
| Other User Content | Yes | Yes | No | App Functionality (bookings, expenses, documents) |
| User ID | Yes | Yes | No | App Functionality (account) |
| Device ID | Yes | Yes | No | App Functionality (push token, only if the person turns push on) |
| Product Interaction | No | — | — | — |
| Precise Location | No | — | — | — |
| Coarse Location | No | — | — | — |
| Contacts | No | — | — | — |
| Browsing History | No | — | — | — |
| Search History | No | — | — | — |
| Crash Data | No | — | — | No third-party crash SDK in this build |
| Performance Data | No | — | — | — |
| Advertising Data | No | — | — | — |

Face ID / Touch ID: used only on the device to unlock the app when the person turns the lock on. Biometric data is not collected or sent to FFSA.

Payment info: not collected in the app. Tickets and fees are handled on the website.

---

## Age Rating

Suggested answers for Apple's questionnaire (confirm in App Store Connect):

- Cartoon or Fantasy Violence: None
- Realistic Violence: None
- Sexual Content or Nudity: None
- Profanity or Crude Humour: None
- Horror / Fear: None
- Medical / Treatment Information: None (health insurance documents are private files, not medical advice)
- Alcohol, Tobacco, or Drug Use: None
- Simulated Gambling: None
- Unrestricted Web Access: No (in-app browser opens FFSA Hub pages the person already uses)
- Gambling and Contests: No

Expected rating: **4+**

Made for Kids: **No**

---

## Apple App Review Notes

Paste into App Store Connect → App Review Information → Notes.

```
FFSA Hub is the iPhone app for Fire and Fragrance South Africa. The listing is public. After launch, every screen requires an existing FFSA Hub account (staff, student, or volunteer). There is no public registration in the app.

Demo account (placeholder — replace the password in App Store Connect before submit; do not commit it to git):
  Email: appreview@ffsouthafrica.com
  Password: [set in App Store Connect only]
This account is for review only. It is not a real staff admin. Please do not change its password.

Sign in
Use the demo email and password on the Sign in screen. iOS Password AutoFill is supported.

Face ID
Face ID is optional. After sign-in, Me › Settings › Lock with Face ID. The system prompt says: "FFSA Hub uses Face ID to unlock the app when you turn on Lock with Face ID." The phone passcode is the fallback. Review can skip Face ID and still use the whole app.

Camera and photos
The camera is used only when the person chooses:
• Tickets › door check-in: scan a ticket QR code
• My Finance: photograph a receipt
• Bookings: photograph a vehicle at collect / return
• Me › Documents: photograph a driver's licence or passport page
The photo library is used only when the person picks an existing photo for those same jobs. The app does not record audio.

Account deletion
Me › Delete account files a request. The public page is https://www.ffsahub.com/legal/delete-account

Login is required
If a reviewer opens the app without the demo account, they will only see Sign in. That is expected.
```

---

## TestFlight CI

Workflow: `.github/workflows/mobile-ios-testflight.yml`  
Trigger: **Run workflow** in GitHub Actions (`workflow_dispatch`). It does not run on push.

### GitHub secrets

| Secret | What to put there |
|---|---|
| `EXPO_TOKEN` | Expo access token for the FFSA Expo account |
| `ASC_API_KEY_ID` | App Store Connect API key ID |
| `ASC_API_ISSUER_ID` | App Store Connect issuer ID |
| `ASC_API_KEY_P8` | Full contents of the `.p8` private key |

### Before the first run (Jack)

1. Create the Expo organisation and project; set `EXPO_PUBLIC_EAS_PROJECT_ID`.
2. Register bundle ID `com.ffsouthafrica.hub`.
3. Create the App Store Connect app record and put its Apple ID in `eas.json` `submit.production.ios.ascAppId` when you have it.
4. Add the four GitHub secrets above.
5. Put the public `EXPO_PUBLIC_*` values in the EAS production environment.
6. Create `appreview@ffsouthafrica.com` on production only when you are ready for review. Do not put the password in the repo.

The workflow builds with EAS (`production` profile). Submit stays off unless you turn it on; then it sends the latest build to TestFlight. It does not submit the app for public App Review.
