# Beside

A patient helper for older people. They say what they want to do, in their own language. Beside looks at the screen, says the next step aloud and shows where to touch. One step at a time.

| | How it shows the way | Presses for them? |
|---|---|---|
| **Android** | Yellow ring and card over any app | No (Google Play's rules) |
| **iPhone, iPad** | Spoken message while they share their screen | No (iOS can't) |
| **Mac, Windows** | Yellow ring and card over any program | One step, only when they press "Do this for me", never on a step that sends, pays or deletes |

One design rule: **yellow means "touch this"** and is used for nothing else.

## What is where
| Folder | |
|---|---|
| `server/` | The only place with the AI key. Every app talks to it. |
| `android/` `ios/` `desktop/` | The apps |
| `shared/strings/` | The words, in 39 languages. Any other language is made on first use. |
| `store/` | Privacy page, listing text and the answers for Google and Apple |

## Try it
```bash
cd server && npm ci && BESIDE_SECRET=$(openssl rand -hex 32) npm start   # needs ANTHROPIC_API_KEY
```
```bash
cd desktop && npm ci && npm start
```
```bash
cd android && ./gradlew installDebug
```
```bash
cd ios && brew install xcodegen && node ../scripts/ios-words.ts && xcodegen && open Beside.xcodeproj
```

Test builds (the debug `.apk`, or a desktop installer made without a server address) ask for the server's address when they first start. Finished builds never do.

## Before anyone else uses it
1. **Name and ID.** `Beside` and `app.beside.helper` are chosen. Other apps are also called Beside, so check the trademark registers and give the store listing a longer name. The ID can never change after the first release.
2. **Server.** `docker build -f server/Dockerfile -t beside .`, on any host with HTTPS. Set `ANTHROPIC_API_KEY`, `BESIDE_SECRET`, and `BESIDE_TRUST_PROXY=1` behind a proxy. Run one copy: daily limits are kept in memory. Limits: `BESIDE_STEPS_PER_DEVICE` (150 a day), `BESIDE_STEPS_PER_DAY` (5000, all devices; this caps the bill).
3. **Point the apps at it.** GitHub: repository variable `BESIDE_SERVER`. By hand: `-PbesideServer=` (Android), `-c.extraMetadata.besideServer=` (desktop), `BESIDE_SERVER=` (iOS).
4. **Privacy page.** Fill in the owner in `store/privacy.html`. The server shows it at `/privacy`.
5. **Translations.** Made by machine. Have a native speaker read each one, `danger_title` and `privacy_body` first.
6. **Try it with real older people** before the stores, on real phones.

## Publishing
| | Needs | Notes |
|---|---|---|
| Google Play | Developer account, `android/keystore.properties` (`file`, `storePassword`, `alias`, `keyPassword`), `./gradlew bundleRelease` | Answers in `store/play.md`. New personal accounts must first run a closed test: 12 testers, 14 days. |
| App Store | Apple Developer Program, a Mac | Answers in `store/apple.md` |
| Windows | Code-signing certificate, `npm run win` | Unsigned, Windows shows a blue warning that will stop most older people |
| Mac | Developer ID, `npm run mac` on a Mac | Unsigned, macOS refuses to open it |

Installing the `.apk` by hand: Android 13 and later blocks the accessibility switch for apps from outside a store. Open the phone's Settings, Apps, Beside, the three dots, "Allow restricted settings".

## Known limits
- Some apps keep their screen private (banks). Beside says so and doesn't look.
- Voice on Mac and Windows runs on the computer (one 375 MB download). Large languages work well; Hindi and others less so. Writing always works.
- A language with no voice on the device is shown and not read aloud.

## What has been tried
- **Desktop**: whole tasks on Linux, including the packaged app. Not yet on a real Mac or Windows computer.
- **Android**: setup, a whole task, writing, Hindi and a scam message on an Android 11 emulator. Not yet: voice in and out, newer Android versions, real phones. `PhoneTest` passes in the GitHub build.
- **iPhone**: compiles in the GitHub build. Not yet used on a real iPhone.
- **Server**: its tests, and live answers through the `claude` command. The path with an API key has only met a pretend API.

## Credits
Ideas from [Freefall](https://github.com/walidboulanouar/freefall) (MIT). Font: Atkinson Hyperlegible Next (OFL), made by the Braille Institute for people with low vision. Speech: Whisper through sherpa-onnx.
