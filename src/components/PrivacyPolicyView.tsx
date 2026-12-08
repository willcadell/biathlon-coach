const UPDATED = 'September 27, 2026'

export function PrivacyPolicyView() {
  return (
    <div className="app">
      <main className="main">
        <div className="main-inner" style={{ paddingBottom: 48 }}>
        <a href="/" className="link" style={{ display: 'inline-block', marginBottom: 16 }}>← 545 Coach</a>
        <h1>Privacy Policy</h1>
        <p className="meta">Last updated {UPDATED}.</p>

        <p>
          545 Coach ("the app") is a shooting-analysis tool for biathletes and their coaches. This
          page explains what information the app collects, why, and who can see it. It's written in
          plain language rather than dense legal text — if anything here is unclear, get in touch
          using the contact details at the bottom.
        </p>

        <h2>What we collect</h2>
        <div className="card">
          <p style={{ marginTop: 0 }}>
            <strong>Account info.</strong> When you sign in with Google, we receive your email address
            and the display name Google gives us. That's the only way to sign in — there's no separate
            password to store.
          </p>
          <p>
            <strong>Training data.</strong> Anything you log yourself: scored precision bouts (the
            target photo itself stays on your device), metal-target hit/miss records, wind and zero-click notes, workout names and
            free-text notes, and (if you choose to enter it) heart rate.
          </p>
          <p>
            <strong>Use and faults.</strong> So that problems can be found and fixed, the app records when it is
            opened and when something goes wrong: the kind of fault, a status code, the part of the service
            involved and the time, linked to your account. It holds none of your training data, notes or photos.
            The people who run 545 Coach see it, along with a list of who has signed up (name, date, club and how
            recently the account was used). Fault records are deleted after 90 days.
          </p>
          <p>
            <strong>Club and coaching relationships.</strong> If you join a club or program, or coach
            one, we store that membership — which club, which program, and whether you're an admin
            coach — so the right people can see the right rosters.
          </p>
          <p>
            <strong>Personal coaches.</strong> If you invite a personal coach, we store a short-lived
            invite code and, when someone uses it, a pending request with their name until you approve or
            decline it. Once you approve, we store a link between you and that person, so they can see your
            training. If you're a personal coach, we store the link to each athlete you follow.
          </p>
          <p>
            <strong>Coach notes.</strong> If a coach leaves a note on your workout, that note is stored
            and shared with every coach linked to you on that club, not just the one who wrote it.
          </p>
          <p>
            <strong>Goals.</strong> A goal you set is stored with its target, end date and, once met, the
            date and result. It is private to you unless you tick Share with my coaches, and then it is
            visible only to the coaches who already see your training. If you choose to post an achieved
            goal to your club's feed, everyone in that club sees the goal and your result, with your name.
          </p>
          <p>
            <strong>Program goals.</strong> A coach can set a goal for a whole program, such as total
            dry-fire minutes or total sessions. The program's total is worked out from its athletes' logged
            training and shown to the program's coaches, and to its athletes once at least three athletes
            have contributed, so no one person's effort can be picked out.
          </p>
          <p>
            <strong>Club feed posts.</strong> If you choose to post a target or a workout to your
            club's feed, we store a copy of what you shared, with your name. For a target that's the shot
            positions, score, position and date; for a workout it's the name, date, type and headline
            results such as hits and best score. Your notes, coach notes, zero-click log, heart rate and
            target photos are never part of a post.
          </p>
          <p>
            <strong>Cowbells.</strong> When someone rings a cowbell for a post we record who did, so a
            person can only ring once and can take it back. Other people see only the count.
          </p>
          <p>
            <strong>Announcements.</strong> If you're a coach and post an announcement to a club, we
            store its text and your name.
          </p>
          <p style={{ marginBottom: 0 }}>
            <strong>Anonymous target contributions.</strong> If you choose to contribute, we store a
            smaller copy of each target's photo and your confirmed hole positions, with nothing that
            says whose it is. We also store your yes-or-no choice, and when you said yes, visible only
            to you. See "Contributing targets anonymously" below.
          </p>
        </div>

        <h2>Who can see it</h2>
        <div className="card">
          <p style={{ marginTop: 0 }}>
            Your training data is private to you by default. A coach can only see it once you
            explicitly join their club or program with a code they give you — joining shows a
            confirmation naming exactly what you're agreeing to share before it happens. Leaving a
            club stops that coach from seeing anything new; it doesn't retroactively delete what they
            already saw. A club admin can also remove you from their club, which does the same as
            leaving it.
          </p>
          <p>
            <strong>Personal coaches.</strong> You can also invite one individual — a parent, or a coach
            outside your club — to follow you, regardless of any club. Only you can start this: you make
            an invite code and give it to them. When they use it, you get a request and nothing is shared until
            you approve it. The code works once and expires after seven days. A personal coach can see your sessions, analysis and posts, and announcements made by
            the coaches of your club, but not the rest of the club's feed and never your target photos.
            You can revoke their access at any time, and they can step away themselves.
          </p>
          <p>
            What a club coach sees depends on how they're assigned. A coach assigned to one program sees only
            that program's athletes; a coach who oversees the whole club, and its admins, see every
            athlete in it.
          </p>
          <p>
            <strong>545 Coach's own team.</strong> The people who run 545 Coach can open any club, and an
            athlete's training, read-only, to give support and keep people safe. They aren't on a club's
            coach list. They can't change anything, can't see your private goals, and can't write notes or
            post. They must agree to the same coach responsibilities as any coach. Every time they open
            your training it's recorded with the date, and you can see those records in your Profile.
          </p>
          <p style={{ marginBottom: 0 }}>
            We don't sell your data, and we don't share it with advertisers. Nobody outside the app
            sees your training data except the specific coaches you've chosen to share it with, 545 Coach's
            own team as described above, anything you choose to post to your club's feed (see below), and
            the infrastructure providers below who store it on our behalf.
          </p>
        </div>

        <h2>The club feed</h2>
        <div className="card">
          <p style={{ marginTop: 0 }}>
            <strong>Nothing is posted automatically.</strong> Posting is a separate, deliberate step
            from the Share button, and the sheet says who will see it before you tap.
          </p>
          <p>
            <strong>Who sees a post.</strong> Everyone in that club — its athletes and its coaches —
            sees it, with your name. Athletes in your club can therefore see your targets and workouts
            in a way they otherwise couldn't; that is different from sharing with your coaches, so it's
            its own choice each time.
          </p>
          <p>
            <strong>Announcements.</strong> Coaches can post text announcements to their club's feed.
            Everyone in the club can see them and ring a cowbell for them. An announcement belongs to
            the club rather than to the coach who wrote it, so it stays if that coach leaves, until a
            coach at the club removes it.
          </p>
          <p>
            <strong>Taking a post down.</strong> You can remove your own posts from the feed at any
            time, and that deletes the copy we hold. Deleting the target or workout it came from also
            deletes its post, and leaving a club deletes everything you posted to it. Leaving only a
            program keeps your posts, because you're still in the club. Any coach at a club can remove
            any post in it, including yours, to keep the feed appropriate.
          </p>
          <p style={{ marginBottom: 0 }}>
            Removing a post stops anyone seeing it from then on, but can't undo what someone has
            already seen, screenshotted or shared from their own device. Think about that before you
            post.
          </p>
        </div>

        <h2>Automatic shot scoring</h2>
        <div className="card" style={{ marginBottom: 0 }}>
          <p style={{ marginTop: 0, marginBottom: 0 }}>
            If you turn on automatic reading of target photos, the cropped photo is sent to
            Anthropic's Claude API using an API key you provide yourself. That key is stored only in
            your own browser and the photo is sent directly from your device to Anthropic — it never
            passes through our own servers, because we don't operate one for this. You can turn this
            off entirely and mark shots by hand instead; everything else in the app still works.
          </p>
        </div>

        <h2>Contributing targets anonymously</h2>
        <div className="card">
          <p style={{ marginTop: 0 }}>
            You can help improve the app's automatic hole detection by contributing the targets you
            score. It's entirely optional. You're asked once, the first time you sign in as an athlete
            (and once if you were already using the app), with no answer preselected, and you can change
            your mind at any time in Settings. Until you say yes, nothing is contributed. If you say yes,
            each target you score from then on is contributed automatically in the background. Targets
            logged in test mode are never accepted.
          </p>
          <p>
            <strong>What we receive:</strong> a smaller copy of the target photo, re-encoded on your
            device so the camera and location details (such as where and when it was taken) are removed;
            the hole positions you confirmed, including where the aiming circle and the holes sit in the
            photo; the target type, bullet size and the calibration figures needed to place the holes on
            the photo; and the month it was submitted.
          </p>
          <p>
            <strong>What we don't receive:</strong> your name, email, account, club, program, coaches,
            workout, notes, or the exact date and time. A contribution isn't linked to your account in
            our database, and nothing in it identifies you. Your yes-or-no choice is stored against your
            account, separately, and can't be seen by coaches, clubs or other athletes.
          </p>
          <p>
            <strong>Because it's anonymous, we can't find it again.</strong> We can't tell which
            contribution is yours, so we can't remove or withdraw one later. Turning contributing off
            stops any further ones; it can't recall those already sent. Your own copy of each target
            stays private and you can still delete it, as usual. Because targets are sent automatically
            once you opt in, please make sure your target photos show nothing you wouldn't want kept: no
            names written on the target, and no people or other identifying detail in the picture.
          </p>
          <p>
            <strong>Who can see it:</strong> only the person who runs the app. Not coaches, clubs, other
            athletes or personal coaches. Like any request made over the internet, a submission passes
            through our hosting provider, whose routine technical logs may record that your account
            made a request. We don't use them to connect a contribution to a person, and the
            contribution itself carries no account information.
          </p>
          <p style={{ marginBottom: 0 }}>
            <strong>What it's used for:</strong> testing, and improving the way the app finds holes in
            target photos, including training detection models that then run on people's devices. We
            don't sell contributions or share them with clubs or coaches. If you're under 18, please
            check with a parent or guardian before saying yes.
          </p>
        </div>

        <h2>Where it's stored</h2>
        <p>
          Account data and training records are stored with Supabase (Postgres database and file
          storage), including anonymous contributions, which are kept in a separate table that no
          coach, club or athlete can read. Your target photos are not uploaded: they stay on the phone
          or computer you took them on, so they don't appear on your other devices and are lost if the
          app's data there is cleared. The one exception is a copy you choose to contribute (above).
          Photos saved before this changed, in December 2026, remain in our file storage, visible only
          to you, until you delete them. Some settings — like your calibration values and whether
          automatic scoring is on — are kept only in your browser's local storage and aren't sent to
          us at all.
        </p>

        <h2>Minors</h2>
        <p>
          Biathlon rosters commonly include junior athletes. If you're a coach adding a minor to your
          club, or a parent helping a young athlete sign in, treat that as a real data-sharing
          decision, not a formality — the app shows a consent screen before any club membership takes
          effect for exactly this reason. If you're under the age where you can consent to this kind
          of data sharing on your own in your country, a parent or guardian should review this policy
          and set up the account with you.
        </p>
        <p>
          A young athlete's parent can follow their training as a personal coach. The athlete starts it by
          giving the parent an invite code and then approving the parent's request, so it stays their decision, and it can be ended at any time.
        </p>
        <p>
          The club feed is worth a specific mention for young athletes: a post shows a name, scores and
          a target to everyone in the club, including other athletes. Posting is always the athlete's own
          choice and can be taken back, but a parent or guardian may want to talk it through first.
        </p>

        <h2>Your choices</h2>
        <div className="card" style={{ marginBottom: 0 }}>
          <p style={{ marginTop: 0 }}>You can, at any time:</p>
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, color: 'var(--text-secondary)' }}>
            <li style={{ marginBottom: 5 }}>Delete individual bouts (metal or precision) or whole workouts from History.</li>
            <li style={{ marginBottom: 5 }}>Delete every stored photo while keeping your scored results, from Settings.</li>
            <li style={{ marginBottom: 5 }}>Export everything you've logged as a JSON file, from Settings.</li>
            <li style={{ marginBottom: 5 }}>Invite a personal coach, cancel an unused invite, or remove a personal coach at any time, from Profile.</li>
            <li style={{ marginBottom: 5 }}>Remove anything you've posted to a club's feed, at any time, from the feed itself.</li>
            <li style={{ marginBottom: 5 }}>Turn contributing your targets anonymously on or off in Settings. Turning it off stops further contributions, but it can't recall ones already sent, because they aren't linked to you.</li>
            <li style={{ marginBottom: 5 }}>Leave just a program while staying in the club, or leave the club altogether, from Profile. Leaving a club stops any new sharing with its coaches and removes what you posted to its feed.</li>
            <li style={{ marginBottom: 5 }}>Sign out, which ends your session without deleting your data.</li>
            <li>Delete your account, from Profile. See below.</li>
          </ul>
        </div>

        <h2>Deleting your account</h2>
        <p>
          Profile → Account → Delete account removes your sign-in, your training records, notes, goals,
          club posts and stored photos, and anything you wrote as a coach. It happens straight away and
          can't be undone. If you're the only coach of a club, the club closes too. Two things remain:
          targets you contributed anonymously, which aren't linked to you and so can't be picked out, and
          copies in our backups, which we delete within three months.
        </p>

        <h2>Contact</h2>
        <p style={{ marginBottom: 0 }}>
          Questions about this policy or your data can be sent to{' '}
          <a href="mailto:545coach@proton.me">545coach@proton.me</a>.
        </p>
        </div>
      </main>
    </div>
  )
}
