# Google Play: what to fill in

## AccessibilityService declaration (App content → Sensitive permissions)
- Is it an accessibility tool? **No** (`isAccessibilityTool="false"`).
- Purpose: **App functionality.**
- Text: "Tapalong helps older people use their phone. When the person asks a question, the service reads the visible screen and draws a ring around the next thing to touch. The person makes every touch themselves. The service cannot perform gestures (`canPerformGestures="false"`) and the code performs no actions in other apps."
- Video: show the page "What Tapalong can see", "I agree", turning the service on, one question, the ring, the person touching.
- The in-app disclosure is `privacy_title`/`privacy_body` in MainActivity. It comes before the permission and needs "I agree".

## Data safety
| Data | Collected | Shared | Why | Optional |
|---|---|---|---|---|
| Photos (screenshots) | Yes, processed for the answer, not stored by us | Yes, service provider (Anthropic) | App functionality | No |
| Other user-generated content (question, words on screen) | Yes, same | Yes, same | App functionality | No |
| Device or other IDs (random number made by our server) | Yes | No | Fraud prevention | No |

Encrypted in transit: yes. Deletion: remove the app. Don't tick "processed ephemerally": Anthropic may keep requests for up to 30 days.

## Other answers
Target age 18+. Ads: none. AI-generated content: yes; add a way to report a bad answer (contact email on the listing). Privacy policy: `https://YOUR-SERVER/privacy`.
