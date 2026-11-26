# GoWorkora mobile (iOS + Android)

Native GoWorkora apps for **freelancers and clients**, built with React Native,
Expo (SDK 58) and TypeScript. The apps talk to the **same Supabase project,
tables, RPCs, RLS policies, storage, realtime and edge functions as the
website**, so every rule, approval and permission behaves identically. Nothing
here uses a service-role key; every request runs as the signed-in member.

Administrators keep using the website. An admin who signs in to the app sees a
"Use the GoWorkora website for the Control Centre" screen.

## Stack and versions

| Piece | Version |
|---|---|
| Expo SDK / expo-router | 58.0.26 / 58.0.32 |
| React Native / React | 0.88.1 / 19.3.0 |
| TypeScript | 6.0.3 (strict, `noUncheckedIndexedAccess`) |
| @supabase/supabase-js | 2.119.2 (+ react-native-url-polyfill 4.0.0) |
| @tanstack/react-query | 5.108.4 |
| Session storage | expo-secure-store 58.0.3 (chunked) |
| Fonts | Geist + Geist Mono via @expo-google-fonts (OFL, bundled) |
| Icons | expo-symbols (SF Symbols on iOS, Material Symbols on Android) |
| Tests / lint | jest-expo 58.0.15 + jest 30, eslint-config-expo 58.0.4 |

All dependency versions are pinned exactly in `package.json`. Upgrade with
`npx expo install --fix` and re-pin.

## Setup

```bash
cd mobile
npm install
npm run check          # typecheck + lint + unit tests
npm start              # Metro dev server (Expo dev client)
```

Node 22.13+ is required (same as the website).

### Environment

Expo inlines `EXPO_PUBLIC_*` variables at bundle time.

| File | Used by | Committed |
|---|---|---|
| `.env.development` | `expo start`, debug builds — the **local demo stack** (`http://127.0.0.1:57421`) | yes (local public dev key only) |
| `.env.production.example` | template for release builds (`https://zjkoravrmiieclneepiy.supabase.co`) | yes (placeholder key) |
| `.env.production`, `.env*.local` | your real values / per-machine overrides | **no** (git-ignored) |

Variables: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`EXPO_PUBLIC_WEBSITE_URL`. For EAS builds set them as EAS environment variables
instead of files. A build without them shows a "missing server settings" notice
instead of crashing.

**Android emulator:** in development builds, a loopback URL (`127.0.0.1` /
`localhost`) is rewritten to `10.0.2.2` automatically
(`src/config/env.ts`), so the same `.env.development` works on the emulator and
the iOS simulator. On a physical phone, put your Mac's LAN IP in
`.env.development.local`.

The local stack must be running (`supabase start` in the repo root). Demo
accounts (local only): `demo.freelancer@goworkora.test`,
`demo.client@goworkora.test`, password `GoWorkoraDemo-2026!`. Codes sent to new
emails arrive in the local Inbucket/Mailpit inbox.

## Running

### Android emulator

```bash
export ANDROID_HOME=~/Library/Android/sdk
export JAVA_HOME=$(ls -d ~/Library/Java/jdk-17*/Contents/Home | head -1)
$ANDROID_HOME/emulator/emulator -avd GoWorkora_Pixel &
npm run android          # prebuild + Gradle debug build + install + Metro
```

`expo run:android` generates `android/` (git-ignored; Continuous Native
Generation — never edit it by hand, change `app.config.ts` or a config plugin).

**Reusing a built debug APK with Metro on another port.** The app is a plain
debug build (no `expo-dev-client`), so it always asks for its JavaScript at
`localhost:8081` (`10.0.2.2:8081` on the emulator). If Metro runs elsewhere
(`npx expo start --port 8084`), either:

```bash
# a) forward the device's 8081 to your Metro port
adb -s emulator-5560 reverse tcp:8081 tcp:8084

# b) or set the dev server host preference once (survives app restarts)
cat > /tmp/prefs.xml <<'EOF'
<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map><string name="debug_http_host">10.0.2.2:8084</string></map>
EOF
adb -s emulator-5560 push /tmp/prefs.xml /data/local/tmp/prefs.xml
adb -s emulator-5560 shell run-as com.goworkora.app mkdir -p shared_prefs
adb -s emulator-5560 shell run-as com.goworkora.app cp /data/local/tmp/prefs.xml shared_prefs/com.goworkora.app_preferences.xml
adb -s emulator-5560 shell am force-stop com.goworkora.app
```

(`localhost:<port>` also works for b) when combined with `adb reverse
tcp:<port> tcp:<port>`.) Rebuild the APK only when native modules or
`app.config.ts` plugins change; JavaScript changes only need Metro.

### iOS simulator (macOS + Xcode)

```bash
npm run ios              # prebuild + CocoaPods + Xcode debug build
```

### Bundle-only check (no device)

```bash
npm run export:android
npm run export:ios
```

## Project structure

```
mobile/
  app.config.ts            app name, ids (com.goworkora.app), scheme, icons, splash, deep links
  assets/images/           icon, adaptive icon layers, splash, wordmarks (generated)
  scripts/generate-brand-assets.mjs   regenerates assets from public/goworkora/assets/brand
  src/
    app/                   expo-router routes (file-based)
      _layout.tsx          providers + the post-sign-in gate redirect
      (auth)/sign-in.tsx   Continue with email / password sign-in
      (auth)/verify.tsx    6-digit code entry
      role-choice.tsx      Freelancer or Client + company invitation Join/Decline
      restricted.tsx       suspended / deactivated / locked / not active / recovery
      finish-profile.tsx   native onboarding (freelancer 5 steps / client 4 steps, save & resume)
      admin-notice.tsx     admins: use the website
      freelancer/          tabs: Home, Find work, Proposals, Messages, More
      client/              tabs: Home, Jobs, Talent, Messages, More
      (shared)/            screens both roles open above their tabs (gate: workspace only):
                           messages/[id], notifications, profile (view/edit), settings/*, support/*
    api/                   typed Supabase calls per domain + errors + query keys
    config/env.ts          EXPO_PUBLIC_* + emulator host rewrite
    features/
      auth/                flow.ts (port of web flow.js), otpSecurity.ts, AuthProvider, useSignOut
      gate/                gate.ts (pure routing decision), restricted copy
      profile/             onboarding/profile wizard, regions, review states + ReviewBanner
      messaging/           inbox, conversation, attachments, report sheet, realtime hooks
      notifications/       notificationRoute(), Expo push registration + tap handling
      settings/, support/  settings panels, re-verification, support threads
      live/                member live updates (port of shared/member-live.js)
      member/              MemberServices: push + live updates for a signed-in workspace
      workspace/           tab shell, header actions, unread badges (realtime), GoSparks
    lib/                   supabase client, secure storage, query client, platform, website links
    theme/                 Nocturne tokens (ported from styles/nocturne.css), fonts, ThemeProvider
    ui/                    shared UI kit (import from "@/ui")
    utils/format.ts        money, counts, dates, relative time, initials
```

## How the app decides what to show (the gate)

`src/features/gate/gate.ts` mirrors the website's `loadProfileForUser`,
`profileHasVerifiedActiveAccess` and `signedInDestination`:

1. No session → sign in.
2. Session, profile loading → loading screen. Network failure → retry screen.
3. No profile row and a confirmed email → role choice (`choose_account_role`).
4. Profile with an untrusted role, or no row without a confirmed email → restricted (profile recovery).
5. Not `active`, not email-verified (profile or identity), or locked by
   `my_account_access()` → restricted (suspended / deactivated / locked / not active).
6. Admin → website notice.
7. `onboarding_completed = false` → "Finish your profile".
8. Otherwise → the role's tab navigator.

The shared screens live in the `(shared)` route group; `needsRedirect` lets a
member stay there only while the gate decision is `workspace` (see
`SHARED_SEGMENT`). The role navigators are singular in the root stack, so
opening a role route (for example a notification for
`/freelancer/proposals/<id>`) from a shared screen reuses the mounted
workspace.

The root layout redirects whenever the current route's top segment is not the
one the gate allows, so a member can never stay on a screen their account state
does not permit. The database still enforces every rule on every request.

## Conventions for feature phases

**Data**

- Add typed functions in `src/api/<domain>.ts` that call **the same RPCs and
  queries as the website's matching `features/<domain>/workflow.js`**. Never
  invent a new endpoint or bypass an RPC the web uses; if the web reads a table
  directly, read the same columns.
- Use `unwrap()` / `ApiError` so every thrown error carries a member-safe
  message. Copy any domain-specific rules from the web's `safeMarketplaceError`
  into `src/api/errors.ts` (keep the order: approval → restriction → domain →
  permission → network → fallback).
- Screens use React Query (`useQuery` / `useMutation`) with keys from
  `src/api/queryKeys.ts` (`[domain, userId, ...params]`). Invalidate those keys
  after mutations. Refetch on app foreground is automatic.
- Realtime: subscribe inside a hook, clean up with `supabase.removeChannel`,
  and invalidate queries rather than patching caches by hand. Unread badges and
  GoSparks already live in `WorkspaceProvider` — read them with `useWorkspace()`,
  call `announceUnreadChange()` after marking things read, and use
  `useInvalidateGoSparks()` after spending GoSparks.
- Money is stored in minor units: always display with `formatMoney`.
  Dates with `formatDate` / `formatDateTime` / `formatRelative`.

**Wording and rules**

- Member-facing copy that exists on the website must be identical (port it,
  and when a web helper is pure, add a parity test that imports the web file
  — see `src/features/auth/flow.test.ts`).
- **GoSparks purchases are hidden on iOS** (owner decision). Gate every buy
  button, price list and checkout link with `canPurchaseDigitalCredits()` from
  `src/lib/platform.ts`. Android keeps the Stripe checkout used by the website.
- Approval locks come from the database; show `profileApprovalErrorMessage`
  text as-is and use `profileReviewState` for badges.

**UI**

- Import components from `@/ui` and colours/spacing from `useTheme()`; never
  hard-code hex values. Dark is the default; light follows the system.
- Every screen uses `<Screen>` (safe area + optional pull-to-refresh). Tab
  screens pass `edges={["left", "right"]}` because the tab header handles the
  top inset.
- Loading: `LoadingState` or skeletons. Empty: `EmptyState`. Errors:
  `ErrorState` with `onRetry`. Confirmations: `useConfirm()` (bottom sheet,
  replaces the web's `confirmDialog`). Feedback: `useToast()`.
- Add icons to the map in `src/ui/Icon.tsx` (SF Symbol + Material name).
- Replace a tab's `PlaceholderScreen` in place; keep the route file name,
  title and icon. Nested screens go in a folder with its own `_layout.tsx`
  (stack) under the role folder, e.g. `src/app/freelancer/jobs/[slug].tsx`.
  - A tab that becomes a folder (list → detail) sets `headerShown: false` in
    its `TabDefinition` and renders `<TabStackHeader>` itself; its layout
    exports `unstable_settings = { anchor: "index" }`.
  - Folders without a tab button are passed to `RoleTabs` as `hidden` (they
    stay linkable; never use `href: null`, which drops the route from linking
    and sends `router.push` to +not-found).
  - Push a detail from another tab with `router.push(href, { withAnchor: true })`
    so Back returns to that folder's list.
  - Freelancer screens live in `src/features/freelancer/` (pure rules with web
    parity tests in `jobs.ts`, `contracts.ts`, `money.ts`; screens in `screens/`).
  - Client screens live in `src/features/client/` (pure rules with web parity
    tests in `rules.test.ts`: `access.ts` company roles, `jobs/jobRules.ts`,
    `talent/talentRules.ts`, `contracts/contractRules.ts` (milestone budget
    guard), `payments/paymentRules.ts`, `report.ts`). Routes: `client/jobs/`
    (My jobs, new/edit, proposals), `client/talent/` (search, profile) and the
    hidden `client/manage/` stack (contracts, payments, company + members).
    Data calls are in `src/api/{clientJobs,talent,company,clientContracts,payments}.ts`.
  - Dates are picked with `@react-native-community/datetimepicker` and kept as
    a local `YYYY-MM-DDTHH:mm` string (web `toLocalDateTimeInput`) until saved,
    so the time the member picks is the time stored. Logos use
    `expo-image-picker` (photo library only; no camera permission).

**Quality gate (run before every commit)**

```bash
npm run check                         # tsc --noEmit, expo lint, jest
npm run export:android && npm run export:ios
```

Then from the repo root the web gate must still pass (`npm run static:check`,
`npx eslint .`, `npm run typecheck`, `npm run build`, `node --test tests/*.test.mjs`).
`mobile/**` is excluded from the root ESLint and TypeScript configs.

## Deep links

- Custom scheme: `goworkora://` (e.g. `goworkora://freelancer/proposals`).
- Universal links (iOS) for `https://www.goworkora.com/app/*` and
  `https://goworkora.com/app/*` via `ios.associatedDomains`.
- App links (Android) via an `autoVerify` intent filter for the same hosts and
  `/app` path prefix.

Paths map onto routes in a later phase (a `+native-intent.tsx` that translates
website paths such as `/app/proposals/<id>` to app routes).

**What the website must serve (not changed by this phase):**

1. `https://www.goworkora.com/.well-known/apple-app-site-association`
   (and on `goworkora.com`), served as `application/json`, no redirect:

   ```json
   {
     "applinks": {
       "details": [
         { "appIDs": ["<APPLE_TEAM_ID>.com.goworkora.app"], "components": [{ "/": "/app/*" }] }
       ]
     }
   }
   ```

2. `https://www.goworkora.com/.well-known/assetlinks.json` (and on `goworkora.com`):

   ```json
   [
     {
       "relation": ["delegate_permission/common.handle_all_urls"],
       "target": {
         "namespace": "android_app",
         "package_name": "com.goworkora.app",
         "sha256_cert_fingerprints": ["<PLAY_APP_SIGNING_SHA256>"]
       }
     }
   ]
   ```

   Use the **Play App Signing** certificate fingerprint from Play Console
   (plus the upload key's, if you test release builds outside Play).

GitHub Pages serves `.well-known/` only if the folder is published (it is
ignored by Jekyll unless `.nojekyll` exists or the path is listed in
`include:`). Check this when adding the files.

## Notifications and push

- In-app: `src/app/(shared)/notifications.tsx` (same query, filters and wording
  as the website). Every link goes through `notificationRoute()` in
  `src/features/notifications/route.ts`: a native route when a screen exists,
  otherwise the website path (port of `pathFromLegacyHash`). Adding a native
  screen is one line in `NATIVE_ROUTES`.
- Other screens open a thread with `/<role>/messages?conversation=<id>`.
- Phone push: after sign-in `usePushNotifications` asks for permission, gets an
  Expo push token and calls `register_mobile_push_token` (table
  `mobile_push_tokens`, migration `20261127100000_mobile_push_tokens.sql`).
  Sign-out calls `unregister_mobile_push_token`. A tap opens
  `notificationRoute(...)`. Settings → Notifications shows this phone's
  status, a "Push notifications on my phones" switch
  (`notification_preferences.push_enabled`) and "Send a test notification"
  (a local notification, works without FCM).
- Delivery: a trigger on `notifications` queues rows in
  `notification_mobile_push_queue`; the existing `notification-push-worker`
  (cron, every minute) drains it through the Expo push API (`mobile.ts`),
  disabling tokens that return `DeviceNotRegistered`.
- Development builds without an EAS project id or FCM config show
  "Push notifications are not set up for this build yet" and keep working.

**Release steps for push (not done yet; needs approval):**

1. Apply `supabase/migrations/20261127100000_mobile_push_tokens.sql` to
   production (`supabase db push`).
2. Deploy the worker: `supabase functions deploy notification-push-worker`
   (keep `verify_jwt = false` as in `config.toml`; the existing cron job calls it).
3. Optional: `supabase secrets set EXPO_ACCESS_TOKEN=<token>` if Expo
   "enhanced push security" is on.
4. `eas init` so `extra.eas.projectId` exists (the token request needs it).
5. Android: Firebase project + Android app `com.goworkora.app`; add
   `google-services.json` (`android.googleServicesFile`, or an EAS file
   variable) and upload the FCM V1 service-account key with
   `eas credentials` → Android → Push Notifications.
6. iOS: create an APNs key (.p8) and upload it with `eas credentials` → iOS →
   Push Notifications (the `aps-environment` entitlement comes from the
   expo-notifications plugin).
7. Build with EAS and confirm a real phone appears in `mobile_push_tokens` and
   receives a notification.

## Supabase Auth settings for the app

No redirect URLs are needed for email-code sign-in (codes are typed in). If a
later phase adds magic links or OAuth, add `goworkora://**` to Auth → URL
Configuration → Redirect URLs.

## Release notes (outline)

Accounts needed:

- **Apple Developer Program** (organisation, USD 99/year) — App Store Connect app
  record for `com.goworkora.app`, Team ID for the AASA file.
- **Google Play Console** (one-time USD 25, organisation account, D-U-N-S
  number) — app for `com.goworkora.app`, Play App Signing.
- **Expo account** (free tier is enough to start) for EAS Build/Submit; set
  `EXPO_OWNER` and run `eas init` to add the EAS project id.

Build and submit with EAS:

```bash
npm i -g eas-cli
eas login
eas init                                  # adds extra.eas.projectId
eas build:configure                       # creates eas.json (development / preview / production profiles)
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value https://zjkoravrmiieclneepiy.supabase.co
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value <publishable key>
eas build --platform all --profile production
eas submit --platform ios                 # App Store Connect / TestFlight
eas submit --platform android             # Play internal testing track first
```

Store review checklist (summary): privacy policy URL
(`/privacy`), account deletion path (in-app: Settings → Account → request
deletion review, with re-verification), App Privacy / Data safety
forms (email, name, profile content, messages, payments via Stripe on Android),
demo reviewer account, and no GoSparks purchase UI on iOS.

## Running on the iOS simulator (Xcode 27 notes)

Tested on Xcode 27.2 with the iOS 27.2 simulator (iPhone 18 Pro).

- CocoaPods needs a modern Ruby; the macOS system Ruby (2.6) is too old. A user-level portable Ruby works without admin rights:
  `GEM_HOME=~/Library/Ruby/gems PATH=~/Library/Ruby/portable-ruby/<version>/bin:~/Library/Ruby/gems/bin:$PATH gem install cocoapods`.
- If `pod install` stalls downloading React Native's prebuilt artifacts, download the Hermes tarball yourself
  (with `curl -C -` to resume) and set `HERMES_ENGINE_TARBALL_PATH=/path/to/hermes-ios-<version>-hermes-ios-debug.tar.gz`.
- `npx expo run:ios` may mistake an Xcode 27 simulator for a physical device and ask for signing certificates.
  Build with Xcode directly instead (ad-hoc signing is required, otherwise SecureStore fails with
  "A required entitlement is not present" and the app stays on the splash screen):

  ```
  cd ios
  xcodebuild -workspace GoWorkora.xcworkspace -scheme GoWorkora -configuration Debug -sdk iphonesimulator \
    -destination "platform=iOS Simulator,id=<simulator-udid>" -derivedDataPath build \
    CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=
  xcrun simctl install <simulator-udid> build/Build/Products/Debug-iphonesimulator/GoWorkora.app
  xcrun simctl launch <simulator-udid> com.goworkora.app
  ```

  Start Metro first (`npx expo start --port 8081`). In Xcode 27 the simulator window is the **DeviceHub** app
  (`/Applications/Xcode.app/Contents/Applications/DeviceHub.app`).
