# App Store: what to fill in

**Capabilities (both targets):** App Group `group.app.tapalong.helper`.
**App Privacy:** Photos or Videos, Other User Content → App Functionality, not linked to identity, not used for tracking. Device ID → App Functionality, not linked.

**Notes for the reviewer:**
"Tapalong helps older people use their iPhone. To test: open the app, choose a language, agree, touch 'Show my screen' and start the broadcast. Ask 'Make the writing bigger', then open Settings. The next step arrives as a notification whose sound is the spoken instruction. The broadcast extension uploads a still picture only when the person has asked for help and the screen has changed. Nothing is recorded. The red indicator is always visible, and 'Stop showing my screen' ends it. Without sharing, the app answers questions about a screenshot the person picks."

**Likely questions from review**
- Guideline 5.1.2 (sharing data with AI): the page "What Tapalong can see" names Anthropic and asks for agreement first.
- Guideline 2.5.14 (recording): iOS's own indicator, plus the person starts it every time.
- There is no confirmed precedent for an assistant that reads a broadcast. Send a TestFlight build early.

**Mac:** outside the App Store (the sandbox forbids "Do this for me"). Sign with Developer ID and notarize; otherwise macOS refuses to open it.
