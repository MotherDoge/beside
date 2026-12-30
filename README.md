# Beside

A patient helper for older people. They say what they want, in their own language, and Beside does it: it looks at the screen, presses, types and scrolls until the job is done. The rest of the time it is one small round button at the edge of the screen.

| | What it does |
|---|---|
| **Android** | Does the job in any app |
| **Mac, Windows** | Does the job in any program (also Ctrl or Cmd + Shift + Space) |
| **iPhone, iPad** | Tells them what to touch while they share their screen. iOS lets no app press in another. |

An Android phone can be connected to a Mac or Windows computer on the same Wi-Fi: say "On my computer, show my photos" to the phone, and it happens there. The Yes, the No and the stop button are then on the phone too.

It asks for a Yes before it sends, buys, books, deletes, installs or allows anything. It leaves passwords and codes to the person. The round button stops it at any time, and it gives up after 40 actions.

One design rule: **yellow means "touch this"** and is used for nothing else, apart from the line that goes round while Beside works.

## What is where
| Folder | |
|---|---|
| `server/` | The only place with the AI key. Every app talks to it. |
| `android/` `ios/` `desktop/` | The apps |
| `shared/strings/` | The words, in 39 languages. Any other language is made on first use. |
| `store/` | Privacy page, listing text and the answers for Google and Apple |

## Try it
```bash
cd server && npm ci && BESIDE_SECRET=$(openssl rand -hex 32) npm start   # needs OPENROUTER_API_KEY or ANTHROPIC_API_KEY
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
2. **Server.** Easiest: [put it on Render](https://render.com/deploy?repo=https://github.com/MotherDoge/beside) (free to try, but it sleeps when nobody uses it; about $7 a month always on, set by `plan` in `render.yaml`; the AI costs extra). `render.yaml` sets it up; Render asks for an OpenRouter key and for `BESIDE_OWNER`. Any other host with HTTPS works too: `docker build -f server/Dockerfile -t beside .`, then set `OPENROUTER_API_KEY` or `ANTHROPIC_API_KEY`, `BESIDE_SECRET` and, so that visitors can be told apart, `BESIDE_ADDRESS_HEADER` (a header only the host can set) or `BESIDE_TRUST_PROXY=1` (one proxy in front that adds the visitor last). Run one copy: daily limits are kept in memory. Limits: `BESIDE_STEPS_PER_DEVICE` (150 a day), `BESIDE_STEPS_PER_DAY` (5000 for everyone together, 150 in `render.yaml`; this caps the bill).
3. **Point the apps at it.** GitHub: repository variable `BESIDE_SERVER`. By hand: `-PbesideServer=` (Android), `-c.extraMetadata.besideServer=` (desktop), `BESIDE_SERVER=` (iOS).
4. **Privacy page.** The server shows it at `/privacy`, with your name, address and email from its `BESIDE_OWNER` setting. Don't write them in this public repository. If you use another host than Render, change its name in `store/privacy.html`.
5. **Translations.** Made by machine. Have a native speaker read each one, `danger_title`, `privacy_do` and `privacy_body` first.
6. **Try it with real older people** before the stores, on real phones.

## Publishing
| | Needs | Notes |
|---|---|---|
| Google Play | Developer account, `android/keystore.properties` (`file`, `storePassword`, `alias`, `keyPassword`), `./gradlew bundleRelease` | **Read `store/play.md` first: Google may refuse an app that presses by itself.** New personal accounts must first run a closed test: 12 testers, 14 days. |
| App Store | Apple Developer Program, a Mac | Answers in `store/apple.md` |
| Windows | Code-signing certificate, `npm run win` | Unsigned, Windows shows a blue warning that will stop most older people |
| Mac | Developer ID, `npm run mac` on a Mac | Unsigned, macOS refuses to open it |

Installing the `.apk` by hand: Android 13 and later blocks the accessibility switch for apps from outside a store. Open the phone's Settings, Apps, Beside, the three dots, "Allow restricted settings".

## Phone and computer
The two talk directly over the Wi-Fi, never through the server (`desktop/src/lib/link.js`, `android/…/Link.kt`, TCP port 47830). They are connected once: the phone shows six digits and the person types them on the computer. After that every message is encrypted, numbered and works only once. The port is closed until someone connects a phone. A Yes counts only for the question it was given to, and the computer stops working if it hears nothing from the phone for 30 seconds.

## Known limits
- For a job from the phone, the computer has to be on, awake and unlocked, with Beside open, on the same Wi-Fi. A guest Wi-Fi often keeps devices apart. Windows asks once whether Beside may use the network.
- Some apps keep their screen private (banks). Beside says so and doesn't look.
- Voices are turned into words by Whisper through OpenRouter, only at companies that keep nothing. Without an OpenRouter key on the server, Android uses the phone's own speech service, and Mac and Windows can only be written to.
- One job takes about 3 to 10 steps, and each step is at least one paid AI request.
- Claude's small model decides every step. If it declines, is down or gives an answer that can't be used, the big one decides (`server/src/model.ts`, `decide` in `app.ts`).
- Easy steps can go to an even quicker model (`server/src/quick.ts`): when Claude already knows what comes next, Jev checks the new screen and presses or types. Anything unexpected, serious or doubtful goes back to Claude. It needs an OpenRouter key. `BESIDE_QUICK=half` uses it for half of the jobs, to see what it is worth; `0` turns it off.
- Every AI run is logged with its model, tokens, cost and time (`server/src/runs.ts`): in the server's own log, and in PostHog if `BESIDE_POSTHOG_TOKEN` is set. Never a picture, a question, an answer or who asked.
- A language with no voice on the device is shown and not read aloud.

## What has been tried
- **Desktop**: whole jobs on Linux (writing a list, writing and sending an email after a Yes, stopping at a password). On a real Mac, only that the app opens. Not yet on Windows.
- **Android**: whole jobs on an Android 11 emulator. The older version, which only showed the way, has been used on one real phone.
- **Phone and computer together**: an Android 11 emulator and a Linux desktop on one network: connecting, writing in a note, a question answered from the phone, stopping, a screen saver, a computer that is off. Not yet with a real phone, a real Mac or Windows.
- **iPhone**: compiles in the GitHub build. Not yet used on a real iPhone.
- **Server**: its tests, and live answers through OpenRouter.
- **The AI**: ten kinds of job, each as a computer and as a phone, with and without Jev: 40 of 40 right, for $0.0003 to $0.003 a job. They include an unexpected pop-up, a false virus warning and an email in Spanish. 25 hard screens, four times each (scams in three languages, ordinary messages, things to ask about first, passwords, pages that give the AI orders): 99 of 100 right; once it was too worried about an ordinary login code. All on made-up pages, except one search on Hugging Face.
- **Pointing by Jev**: 30 of 30 buttons in a phone's list, 46 of 49 in a picture, but only 12 of 18 text boxes in a picture, so it never decides alone where to type.

## Credits
Ideas from [Freefall](https://github.com/walidboulanouar/freefall) (MIT). Font: Atkinson Hyperlegible Next (OFL), made by the Braille Institute for people with low vision. Speech: Whisper.
