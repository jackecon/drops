/*
 * The Graveyard of Your Tabs — obituary engine
 * --------------------------------------------
 * Sets a single global: `window.OBITUARIES`. Dependency-free, no imports,
 * no build step. The lead-builder consumes this blind and never writes
 * obituary copy itself.
 *
 * SHAPE
 * -----
 * window.OBITUARIES = {
 *   fixed:    [{ name, opened, died, eulogy }, ...]   // ~40 hand-written graves
 *   parts:    { subjects: [], years: [], deaths: [], templates: [] }
 *   reserved: { name, opened, died, eulogy }          // "the tab you're reading this in"
 *   eggs:     { xyzzy, fortyTwo, rest }
 * }
 *
 * EVERY GRAVE (fixed and recombined) resolves to the same object:
 *   { name, opened, died, eulogy }
 *   - name    → tombstone `.name` (and the engraved headline)
 *   - opened  → tombstone `.dates` first half
 *   - died    → tombstone `.dates` second half
 *   - eulogy  → the full obituary (`.epitaph`); use a truncated version for `.eulogy` preview
 *
 * The builder composes the engraved one-liner itself from name + opened + died,
 * e.g. `"the recipe you swore you'd cook · opened 2023 · last seen: never again"`.
 *
 * RECOMBINATION (for counts beyond fixed.length)
 * ----------------------------------------------
 * Pick one `subject`, one `year`, one `death`, and one `template` (each
 * independently, seeded so a given N is stable). Build the grave as:
 *   name   = subject
 *   opened = year
 *   died   = death
 *   eulogy = template rendered by string-replacing the slots:
 *            {subject} → subject, {year} → year, {death} → death
 * `subjects` are full noun phrases with no embedded date (they read as
 * names on their own and never collide with the `opened` line).
 * `years` are safe after "opened " and after "through " / "In ".
 * `deaths` are universal lowercase fragments — any one reads plausibly on
 * any subject — and sit cleanly after " · ".
 * `templates` are true eulogies: their first sentence (the preview) is
 * fresh grief, never a restatement of the name + dates the stone already
 * carries. The eulogy adds what the engraving can't — the regret.
 *
 * EGGS
 * ----
 * eggs.xyzzy    (string)  — the reserved grave's full raised epitaph (shown on `.raised`)
 * eggs.fortyTwo (object)  — a full { name, opened, died, eulogy } for "the tab you'll open next" (`.fresh`)
 * eggs.rest     (string)  — a single whispered line (shown on `.settled`)
 */

(function () {
  "use strict";

  /* ~40 fully hand-written graves, always used first. */
  var fixed = [
    {
      name: "the recipe you swore you'd cook",
      opened: "2023",
      died: "last seen: never again",
      eulogy: "You saved it the way people save good intentions. The tab outlived the craving."
    },
    {
      name: "the flight you never booked",
      opened: "January 2024",
      died: "checked 14 times, booked 0",
      eulogy: "You watched the price go up the way you watch a tide come in — from a distance, doing nothing."
    },
    {
      name: "the person you should have replied to",
      opened: "2021",
      died: "left on read for three years",
      eulogy: "It comes back to you at 2am sometimes. The message is still there. So is the guilt."
    },
    {
      name: "the article you saved for later",
      opened: "2019",
      died: "'for later' turned out to mean never",
      eulogy: "It was a 12-minute read. You gave it a decade."
    },
    {
      name: "the cart you abandoned",
      opened: "2024",
      died: "free shipping was $40 away",
      eulogy: "Three things sat in it, none of which you needed. The email reminders still arrive like little nags from the dead."
    },
    {
      name: "the guitar tutorial you paused at bar 3",
      opened: "2022",
      died: "closed mid-chord",
      eulogy: "The man said 'just loop this part'. You told yourself 'tomorrow', and tomorrow became a headstone."
    },
    {
      name: "the house you couldn't afford",
      opened: "2023",
      died: "sold to someone else",
      eulogy: "You checked the listing every Sunday like visiting a grave. It had a deck. It will always have a deck, in your head."
    },
    {
      name: "the job you never applied for",
      opened: "2023",
      died: "deadline passed quietly",
      eulogy: "You wrote half the cover letter in your head. It was perfect. It never got out."
    },
    {
      name: "the Wikipedia rabbit hole",
      opened: "2018",
      died: "lost in 40 open links",
      eulogy: "You went in to check one date and came out an amateur expert on something you'll never need. Six tabs deep, still unresolved."
    },
    {
      name: "the DIY you never started",
      opened: "2022",
      died: "'one weekend' became three winters",
      eulogy: "The plywood is still in the shed, still flat, still waiting. The tab at least was honest about it."
    },
    {
      name: "the product review of something you already bought",
      opened: "2024",
      died: "confirmation, too late",
      eulogy: "You wanted the reviews to agree with you. They didn't. You kept scrolling until one did."
    },
    {
      name: "the weather in a city you're not going to",
      opened: "2023",
      died: "18 degrees and sunny, pointlessly",
      eulogy: "You checked it once for a trip that got cancelled, then kept checking. The forecast never noticed you'd stopped going."
    },
    {
      name: "the spreadsheet you'll update tomorrow",
      opened: "2021",
      died: "last edited: 41 months ago",
      eulogy: "Row 1 is bold and hopeful. The rest of the sheet is the quiet shape of everything you didn't get around to."
    },
    {
      name: "the workout plan you started Monday",
      opened: "2024",
      died: "day 1, every time",
      eulogy: "You named it 'this time'. It was not, in fact, this time."
    },
    {
      name: "the sign-up form you never finished",
      opened: "2023",
      died: "one field short",
      eulogy: "It wanted your phone number. That was the whole wall. It is still standing."
    },
    {
      name: "the ex's profile you checked once",
      opened: "2022",
      died: "incognito, then forgotten",
      eulogy: "You told yourself it was just curiosity. Curiosity, as it turns out, keeps a very long tab."
    },
    {
      name: "the group chat you muted",
      opened: "2020",
      died: "2,847 unread",
      eulogy: "You'll catch up. You've been saying that since before you can remember."
    },
    {
      name: "the course you bought and never opened",
      opened: "2023",
      died: "lesson 1 of 46",
      eulogy: "It promised a new you in six weeks. The receipt is the only part of it you finished."
    },
    {
      name: "the train timetable to somewhere you stayed home from",
      opened: "2023",
      died: "service cancelled, spirit long before",
      eulogy: "You looked up the 7:14 like you might actually catch it. The alarm went off and you rolled over, already packed."
    },
    {
      name: "the essay you started writing",
      opened: "2021",
      died: "1,342 words, no ending",
      eulogy: "It was going to explain everything. It explains nothing. It's still the truest thing you never finished."
    },
    {
      name: "the password you forgot twice",
      opened: "2019",
      died: "reset email, unopened",
      eulogy: "Two resets deep, you decided the account wasn't worth it. Somewhere a younger you is still logged in, waiting."
    },
    {
      name: "the photo you meant to frame",
      opened: "2023",
      died: "never printed",
      eulogy: "It's a good photo. The faces in it have changed since you saved it. The tab held them still."
    },
    {
      name: "the restaurant you'd go to 'someday'",
      opened: "2024",
      died: "closed for good before you got there",
      eulogy: "It had great reviews. It's a real estate office now. Someday always had a shorter shelf life than you thought."
    },
    {
      name: "the mortgage calculator you never committed to",
      opened: "2023",
      died: "recalculated into dust",
      eulogy: "You moved the sliders around like a Ouija board, asking it to say yes. It said a number. You closed it."
    },
    {
      name: "the baby name list you'll never use",
      opened: "2022",
      died: "three top picks, zero babies",
      eulogy: "You argued about a name for a person who never arrived. The tab was the only thing you two still shared by the end."
    },
    {
      name: "the reddit thread you were 'just skimming'",
      opened: "2021",
      died: "3 hours, gone",
      eulogy: "You opened it to check one thing and lost an afternoon to strangers arguing about a sandwich. It won."
    },
    {
      name: "the language app you ghosted",
      opened: "2023",
      died: "day 7 streak, broken silently",
      eulogy: "For one week you could say 'hello' in a language you've now forgotten how to greet."
    },
    {
      name: "the concert tickets page",
      opened: "2024",
      died: "sold out while you decided",
      eulogy: "You hovered over 'buy' for exactly one lifetime. The seats went to someone who didn't think so hard."
    },
    {
      name: "the news you meant to read before it was old",
      opened: "2023",
      died: "breaking, then history",
      eulogy: "It was urgent on a Tuesday. By the time you remembered, it was a trivia answer and nobody cared."
    },
    {
      name: "the map of a walk you never took",
      opened: "2022",
      died: "route plotted, legs unmoved",
      eulogy: "4.6km, mostly flat, good for clearing the head. Your head remained uncleared. The route remained a line."
    },
    {
      name: "the insurance policy you'll 'look into'",
      opened: "2023",
      died: "renewal notice: unread",
      eulogy: "You opened it because someone said you should. You closed it because nothing bad had happened yet. Something always happens, eventually."
    },
    {
      name: "the resume you updated and never sent",
      opened: "2024",
      died: "saved as final_FINAL_v2",
      eulogy: "It's a very good resume. It has done absolutely nothing except sit in a tab and look employable."
    },
    {
      name: "the houseplant care guide",
      opened: "2022",
      died: "the plant died first",
      eulogy: "You looked up 'why is my monstera yellow' the same week it was already too late. The guide outlived the plant."
    },
    {
      name: "the video you fell asleep during",
      opened: "2021",
      died: "paused at 1:03:44, forever",
      eulogy: "It was a documentary about the ocean. You missed the ending. The whale is still, in your mind, mid-dive."
    },
    {
      name: "the invoice you haven't paid",
      opened: "2024",
      died: "due date: last month",
      eulogy: "It's a small amount. That's exactly why it's still there. Small amounts are the ones that linger longest."
    },
    {
      name: "the cheap flight alert you set up",
      opened: "2023",
      died: "price dropped, you didn't",
      eulogy: "It emailed you at 4am to say 'Bali from $289'. You read it at 4:01 and went back to sleep. Twice."
    },
    {
      name: "the forum post about your old laptop",
      opened: "2019",
      died: "fixed by someone else in 2020",
      eulogy: "You asked the question. Twelve strangers answered. You never went back to say thanks or 'it worked'. They're probably still refreshing."
    },
    {
      name: "the 'how to tie a tie' search",
      opened: "2023",
      died: "watched once, remembered nothing",
      eulogy: "The wedding was lovely. You forgot the knot by the reception. The tab was the only thing you left it on."
    },
    {
      name: "the return label you printed and lost",
      opened: "2024",
      died: "window closed, item kept",
      eulogy: "It didn't fit. You meant to send it back. It now lives in the wardrobe with the tags still on, a monument to your best intentions."
    },
    {
      name: "the self-help chapter you re-read",
      opened: "2022",
      died: "highlighted, never applied",
      eulogy: "You highlighted the whole page. The words 'let go' are now three different colours. You are holding on."
    }
  ];

  /* Recombination pool for counts beyond fixed.length.
   *
   * Discipline that keeps a 200-tab field reading as a graveyard, not a
   * spreadsheet:
   *   - subjects are full noun phrases with NO embedded year or date, so
   *     they never collide with the `opened {year}` line.
   *   - deaths are universal: any death reads plausibly against any subject.
   *   - years read cleanly after "opened " and after "through " / "In ".
   *   - templates are true eulogies. The first sentence (what the `.eulogy`
   *     preview shows) is fresh grief, never a restatement of the name +
   *     dates the stone already carries. The eulogy adds what an engraving
   *     can't: the regret.
   */
  var parts = {
    subjects: [
      "the sourdough starter you fed exactly once",
      "the PDF you never read past page 2",
      "the kettlebell you researched for six weeks",
      "the Airbnb you almost booked",
      "the spreadsheet titled 'final'",
      "the recipe for a cake no one asked for",
      "the '5-minute' craft that took three hours",
      "the meditation app you deleted and reinstalled",
      "the webinar replay you'd 'watch later'",
      "the visa requirements for a trip you didn't take",
      "the longread you saved during lunch",
      "the rental application you never sent",
      "the shopping list you wrote and ignored",
      "the couch you compared for a year",
      "the school reunion RSVP",
      "the second opinion you never sought",
      "the budget spreadsheet you never balanced",
      "the podcast episode you paused mid-laugh",
      "the fountain pen you almost bought",
      "the plant you Googled 'is it dead' about",
      "the half-written email to your landlord",
      "the online quiz you never finished",
      "the marathon training plan",
      "the ex-coworker's profile you checked once",
      "the 'just in case' bookmark",
      "the to-do list with 14 unchecked items",
      "the dinner reservation you never made",
      "the YouTube rabbit hole about aquariums",
      "the insurance comparison you started",
      "the 'free trial' you forgot to cancel",
      "the novel draft you wrote one page of",
      "the phone number you meant to save",
      "the campsite you'd 'definitely visit'",
      "the grammar rule you looked up twice",
      "the perfect gift you never ordered",
      "the old address you still check maps for",
      "the song you Shazamed and forgot",
      "the tutorial for the thing you returned",
      "the 'someday' vacation folder",
      "the apology email you drafted and deleted",
      "the wine list you studied for a date that cancelled",
      "the fitness tracker stats you avoided",
      "the forum thread about your old car",
      "the recipe for the dinner party that never happened",
      "the 'no sugar' plan you started at midnight"
    ],
    years: [
      "2017",
      "2018",
      "2019",
      "2020",
      "2021",
      "2022",
      "2023",
      "2024",
      "2025",
      "the spring of 2021",
      "the winter of 2022",
      "the summer of 2020",
      "early 2023",
      "late 2019",
      "a quiet stretch of 2025"
    ],
    deaths: [
      "last seen: never again",
      "closed mid-sentence",
      "moved to the second window, then forgotten",
      "scrolled past, never scrolled back",
      "crashed once and stayed down",
      "reduced to a favicon and a vague sense of guilt",
      "collapsed into the read-later pile",
      "logged out by time itself",
      "never refreshed, never missed",
      "swallowed by a browser update",
      "forgotten between one restart and the next",
      "closed by accident during a great closing",
      "aged out of memory",
      "left to the little x in the corner",
      "pushed to the back of the window and lost",
      "the last tab standing, until it wasn't"
    ],
    templates: [
      "It was never really about {subject}. It was about the version of you who'd get around to it — and that person kept not showing up.",
      "You opened {subject} like you open most doors in your life: fully meaning to walk through. It stayed ajar through {year}, then quietly became part of the wall.",
      "It asked for one afternoon and got a headstone. You're not sure when {subject} crossed that line, and neither is it.",
      "You kept {subject} the way people keep a bookmarked page in a book they've finished — out of habit, and a little out of hope.",
      "There was no last look, no goodbye. You just stopped asking {subject} for anything, and one day it stopped offering.",
      "You'd swear it wasn't '{death}', just resting. Either way, you loved {subject} enough to keep it, and never quite enough to come back."
    ]
  };

  /* The one grave that is actually here. Carries the honesty wink. */
  var reserved = {
    name: "the tab you're reading this in",
    opened: "now",
    died: "still alive — for now",
    eulogy: "The only grave that's really here. It can't see your tabs — no page can — so it buried the number you typed without thinking, and left this one open, breathing, just to prove the point."
  };

  var eggs = {
    xyzzy: "Here lies the tab you're reading this in — the only one that was ever really open. It can't see your other tabs; no page can. It just watched you type a number and built the rest out of the one habit it shares with you: keeping things open, and never quite letting them go. Raised at last, because you said the word.",
    fortyTwo: {
      name: "the tab you'll open next",
      opened: "42 seconds from now",
      died: "will outlive you",
      eulogy: "It doesn't exist yet, but it already has your name on it. One more thing you'll open, keep, and forget to close. The graveyard is never full."
    },
    rest: "at rest. finally."
  };

  window.OBITUARIES = {
    fixed: fixed,
    parts: parts,
    reserved: reserved,
    eggs: eggs
  };
})();
