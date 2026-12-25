# Real phone checklist (15 minutes)

Board #746 (PLAN-27, L4), for #305 and P2 F7. Headless browsers have no push service and no home screen, so these
checks need a person with a phone. Run them on dev with a **test member** (an `e2e-…@example.com` login or one of
the dev test users), never with a real person's account, before the first real studio invites its members, and
again after any change to sign-in, push or the service worker.

Write the results as a comment on the current board: the phone, the OS version, the browser, and each line as
passed, failed (with what was seen) or not run.

## The phones

| # | Phone | Browser | Why |
|---|---|---|---|
| 1 | iPhone, iOS 16.4 or later | Safari, then the app **added to the home screen** | iOS gives push only to an installed web app |
| 2 | Android | Chrome, then the app installed | Most members |
| 3 | Samsung phone | Samsung Internet | Its own engine for install and push |

An old or small phone (an iPhone SE, or Android with a 360px screen) for line 1 or 2 is worth more than a new one.

## The lines (each phone)

1. **Join:** open the studio's join link from a WhatsApp message. The join page loads in under 5 seconds on mobile
   data, in Hebrew, right to left.
2. **Sign up and terms:** sign up, the verification code arrives (note how long), the terms screen shows, accepting
   it opens the app. The name question ("איך קוראים לך?") appears.
3. **Install:** add to the home screen (iPhone: Share, Add to Home Screen; Android: the install prompt or menu).
   The icon and the name are right; the app opens full screen, without the browser bar.
4. **Health declaration:** sign it from the installed app. The full notice is above the questions, the keyboard
   does not hide the field being typed in, the signature is saved.
5. **Book:** book a class, see "נרשמת", cancel it, book again. Add to calendar opens the phone's calendar.
6. **Push:** allow notifications when asked. From the console (a computer), send an announcement to the studio.
   The phone shows it **with the app closed** within a minute. Tapping it opens the inbox.
7. **Reminder:** book a class that starts in about 70 minutes; the reminder arrives at the set time.
8. **Back after a day:** open the installed app the next day. It is still signed in and shows today's classes.
9. **Turn the phone:** rotate in the middle of the health form; nothing is lost.
10. **Offline:** turn on airplane mode and open the app. It shows a clear message, not a white screen.

## Owner, on a phone (one phone is enough)

11. Sign in to the console with two-step sign-in. The today screen fits the screen; mark attendance for the test
    member.
12. Give the test member a punch card from their person card.
