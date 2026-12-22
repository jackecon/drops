/**
 * READINGS — the single source of all copy for "The Coin That Knows".
 *
 * Consumed blind by app.js. Do not duplicate this text anywhere else.
 * Dependency-free plain JS; no imports, no build step.
 *
 * Shape:
 *   window.READINGS = {
 *     loadedWords: [{ word, weight }],   // emotional-load dictionary; weight = signal strength (higher = stronger)
 *     verdicts:    { a, b, even, loadedA, loadedB },  // arrays of full reading strings
 *     spins:       [string],             // short lines shown while the coin is in the air
 *     eggs:        { fortyTwo, xyzzy }   // deadpan payoff lines for the two easter eggs
 *   }
 *
 * Verdict keys:
 *   a / b       — you wanted the first / second option.
 *   even        — genuinely torn; no {option} placeholder.
 *   loadedA / B — the option carrying a loaded word, in the first / second slot.
 *
 * {option} is substituted with the user's typed text for that option.
 * Every line is written to read naturally with one word ("leave") or several ("quit my job").
 */
window.READINGS = {
  // Words that mark an option as emotionally loaded. The builder adds the
  // weight to whichever option contains the word (case-insensitive).
  // Weight is arbitrary units: 3 = heavy finality/fear, 2 = charged, 1 = mild but decision-flavoured.
  loadedWords: [
    { word: "leave",   weight: 3 },
    { word: "quit",    weight: 3 },
    { word: "end",     weight: 3 },
    { word: "forever", weight: 3 },
    { word: "goodbye", weight: 3 },
    { word: "sorry",   weight: 2 },
    { word: "stay",    weight: 2 },
    { word: "finally", weight: 2 },
    { word: "change",  weight: 2 },
    { word: "risk",    weight: 2 },
    { word: "never",   weight: 2 },
    { word: "go",      weight: 1 },
    { word: "stop",    weight: 1 },
    { word: "move",    weight: 1 }
  ],

  verdicts: {
    // You wanted the first option.
    a: [
      "You wanted {option}. You typed it first and never looked back.",
      "{option}. It came out in one go — the second one you had to talk yourself into.",
      "It's {option}. You paused before the second option, not the first.",
      "{option}. Your fingers were decided before your head caught up.",
      "You'd already picked {option}. The second option was just you being thorough.",
      "{option}. You wrote the first one like you already knew; the second like you were being polite."
    ],

    // You wanted the second option.
    b: [
      "{option}. You typed it slower, like you were afraid to say it out loud.",
      "{option}. The first one was a warm-up. The second was the answer.",
      "You wanted {option}. You only hesitate on the ones that matter — and you hesitated on it.",
      "{option}. You lingered over it, checking it was what you actually meant.",
      "It's {option}. You wrote the first one fast, just to get it out of the way.",
      "{option}. It came second, which is where people hide the thing they really want."
    ],

    // Genuinely torn. No {option} — there's no side to name.
    even: [
      "Genuinely torn. You typed both with the same hesitation — I've got no read here.",
      "Too close to call. Same rhythm, same pauses. You really are 50/50.",
      "I've got nothing. You typed them like you meant both, and neither.",
      "Even split. No tell on either side. This one's actually yours to make.",
      "You're torn, and for once I'm not pretending I can read you."
    ],

    // The first option carries a loaded word.
    loadedA: [
      "{option}. You typed it first — and it's the one carrying all the weight.",
      "It's {option}. That one had the feeling in it; the second was just the alternative.",
      "{option}. You didn't type it so much as brace for it. That's the tell.",
      "{option}. The word you loaded with feeling was the first thing you wrote.",
      "{option}. You flinched a little writing it. The other one cost you nothing."
    ],

    // The second option carries a loaded word.
    loadedB: [
      "{option}. You saved the loaded one for last — you had to work up to it.",
      "{option}. The second one's the one with the feeling in it. It cost you to type.",
      "It's {option}. You put the weight in the second slot, where you could look at it.",
      "{option}. That one landed harder. You felt it the moment you finished it.",
      "{option}. You held the hard word back until you had to. That's your answer."
    ]
  },

  // Shown while the coin is in the air. Short, dry, teasing.
  spins: [
    "I already know.",
    "You're rooting for one of them.",
    "Still reading.",
    "Don't hope too loud.",
    "Almost."
  ],

  // Deadpan payoff lines for the two easter eggs. Never shown during normal use.
  eggs: {
    fortyTwo: "It won't land. That one's already the answer — the coin has nothing to add.",
    xyzzy: "Nothing happened. You were never here."
  }
};
