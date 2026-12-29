# Google Play: what to fill in

## Read this first: Google may refuse it
Beside presses and types in other apps by itself. Google Play's [accessibility policy](https://support.google.com/googleplay/android-developer/answer/10964491) does not let apps use this permission to plan and carry out actions on their own, except tools whose main purpose is to help people with disabilities. Ask Google before you spend money on a launch. The ways out:
1. Show Google that Beside is such a tool, and only then declare `isAccessibilityTool="true"`.
2. Give out the `.apk` outside Google Play.
3. Make a Play version that only shows the way: the server still has the mode for it (`"mode": "show"`), the app would need its ring for every step again and `canPerformGestures="false"`.

## AccessibilityService declaration (App content → Sensitive permissions)
- Is it an accessibility tool? **No**, until Google agrees (`isAccessibilityTool="false"`).
- Text: "Beside helps older people use their phone. When the person says what they want, the service reads the visible screen, and presses, types and scrolls in other apps to do it. It works only from the moment the person asks until the job is done or they press stop. It asks for a Yes before it sends, buys or deletes anything, or gives a permission. It does not write in password fields."
- Video: show the page "What Beside can see", "I agree", turning the service on, one request, Beside doing it, the question before sending, and stop.
- The in-app disclosure is `privacy_title`/`privacy_do` in MainActivity. It comes before the permission and needs "I agree".

## Data safety
| Data | Collected | Shared | Why | Optional |
|---|---|---|---|---|
| Photos (screenshots) | Yes, processed for the answer, not stored by us | Yes, service provider (Anthropic) | App functionality | No |
| Other user-generated content (question, words on screen) | Yes, same | Yes, same | App functionality | No |
| Voice recordings | Yes, processed for the words, not stored by us | Yes, service provider (a speech company through OpenRouter, none kept) | App functionality | Yes, writing works too |
| Device or other IDs (random number made by our server) | Yes | No | Fraud prevention | No |

Encrypted in transit: yes. Deletion: remove the app. Don't tick "processed ephemerally": Anthropic may keep requests for up to 30 days.

## Other answers
Target age 18+. Ads: none. AI-generated content: yes; add a way to report a bad answer (contact email on the listing). Privacy policy: `https://YOUR-SERVER/privacy`.
