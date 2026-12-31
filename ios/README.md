# 545 Coach for iPhone

The web app carried inside a small native app, plus Bluetooth for the camera trainer and Google sign-in.

1. `npm run build` in the repository root (the app carries the `dist` folder as it was last built).
2. Open `ios/Coach545.xcodeproj` in Xcode.
3. On the Coach545 target, under Signing & Capabilities, choose your team (a free Apple ID works; the app then runs
   for 7 days before it needs installing again).
4. Choose your iPhone and press Run.

**Sign-in needs one setting first:** in Supabase, Authentication, URL Configuration, add `coach545://auth` to the
redirect URLs.

The camera trainer works by Bluetooth only here: an iPhone app cannot read the USB cable.
