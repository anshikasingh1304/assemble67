# Assemble — student skill exchange MVP

A student-only skill exchange MVP built with Node.js, Express 5, SQLite, vanilla HTML/CSS/JS.

## MVP features
- College selection + college-domain email verification
- Demo OTP verification (shown in UI; replace with real email provider for production)
- Student profiles: name, bio, teach skills, learning skills, rating, successful swaps, SkillCredits, availability
- Campus Mode: discover only verified students from your college
- Open Mode: cross-campus discovery behind 18+ acknowledgement
- Match score using skill compatibility, availability overlap and reputation
- Assemble requests and accept/reject
- Session confirmation requires BOTH users
- 1 SkillCredit awarded to each user when a swap becomes mutually confirmed
- Ratings only after successful swaps
- Safety Center + reporting endpoint
- Persistent SQLite data for local MVP demos

## Run locally
Node.js 20+ recommended.

```bash
npm.cmd install
npm.cmd start
```
Open http://localhost:3000

If PowerShell blocks npm.ps1, use `npm.cmd` as above.

## Demo verification
This MVP displays the OTP after clicking "Send verification code". The server also prints it in the terminal. A production version should send it through a real email provider and should never expose the OTP in the browser.

## Production next steps
- Real email/OTP provider and college-domain registry
- PostgreSQL instead of local SQLite for deployment
- Secure random OTP storage, rate limiting, HTTPS, secure cookies, CSRF/security headers
- Stronger age/identity verification for Open Mode
- Admin moderation dashboard, block/report enforcement
- Password reset/email change flows


### Reliability fixes in this build
- Demo verification code is shown only on Step 2 (password + verification code), never on the college email screen.
- Match scoring checks reciprocal teach/learn skills and actual time overlap. A reciprocal exchange with overlapping availability is treated as a 100% match, independent of either user's rating.
- Incoming Assemble requests now update the Swaps badge automatically and trigger an in-app notification toast while the user is logged in. The app polls for new requests every 4 seconds.


## Latest fixes
- Verification OTP is retrieved/displayed only after the UI has moved to Step 2, beside the verification-code field. The Step 1 email screen never receives or displays the OTP.
- Assemble requests create persistent in-app notifications for the receiver, with a notification bell/badge and 2-second polling while logged in.
- Added Report and Block actions to student profiles. Blocked users are removed from discovery and cannot send new Assemble requests.
- Added Forgot password on the login screen using a demo reset code flow; in production, replace demo codes with a real email provider.
- Match scoring treats reciprocal skills + any real availability overlap as a 100% perfect match.

## Notification behavior
- A new request creates a persistent notification for the receiver and a confirmation notification for the sender.
- The receiver's bell badge and Swaps badge update automatically while logged in.
- The receiver also gets an in-app toast and is taken to Swaps when a new request arrives.
- Notifications are in-app for this MVP; production push/email notifications require a real notification/email provider.


## v4 additions
- **Private admin moderation dashboard:** only the email configured in `ADMIN_EMAIL` can access `/api/admin/*` and the Admin UI. Set it before starting the server, e.g. PowerShell: `$env:ADMIN_EMAIL="your-admin-college-email@domain.edu"`.
- Admin can review reports and dismiss, warn, suspend, ban, or restore users. The reporter's identity is not shown to the reported user.
- **Private phone contact:** users can add a phone number in their profile. It is never returned in Discover. After a Assemble request is accepted, both participants can see each other's phone number and college email.
- **Light/dark mode:** use the moon/sun button in the top bar. The preference is saved in the browser.
