# Design system

Multiscale is opened many times a day for a two-second glance, mostly in dark mode on a desktop, and on an iPhone in
between. This page is the design every screen draws from: the principles, the tokens in
[`tokens.css`](../frontend/src/ui/styles/tokens.css), the calendar block's states, the icons, the shared components and the words.
Tokens and components change here first, in the same pull request as the code.

## Principles

1. **Now, then next, then the rest.** The strongest contrast on a screen goes to what's happening now and the one
   thing to do next. The past recedes, and detail waits behind a tap.
2. **One loud thing per view.** A surface has at most one filled button. Secondary actions are outlined at 3:1 so they
   still read as buttons; tertiary actions are text, underlined, or beside an icon in the mark's colour. Two filled buttons never
   compete in one card or sheet. On a computer the sidebar's Capture is filled as well, but while planning, whose step has
   the one filled button; and on phone, Continue is outlined while Schedule has a block to place.
3. **Colour says what kind; shape, icon and word say what state.** Hue is kept for the kind of work: a hue each
   for projects, practices and one offs, and ink for the block being placed; and for tags, inside their pills. Done, Partly, Not done, gone by and in progress are carried by fill, outline, strike, icon and a word, so they survive
   colour blindness, dark mode and greyscale.
4. **The same thing looks the same everywhere.** A component has one design, changed per layout only where the
   platform needs it: a bottom sheet on phone and a dialog on desktop, 44pt targets on phone, hover on desktop.
5. **Calm by subtraction.** Few greys, few sizes, few lines. Hairlines and space separate things before boxes do, and
   nothing moves unless it explains a change.

## Colour

Twenty-nine roles, with the same names in light and dark. A role is a job, not a shade: pick by what the thing is,
never by how it looks, and never add a colour for one screen. They come in three **sets**, picked in Settings ›
Appearance and kept on the device: Brown, the default, whose values are below, Orange and Blue.

| Role | Light | Dark | For |
| --- | --- | --- | --- |
| `--ground` | `#efece8` | `#16130f` | The page. Page titles and section labels sit on it. |
| `--card` | `#fffdf9` | `#252320` | Section cards and list groups. |
| `--raised` | `#fffdf9` | `#35322d` | Dialogs, sheets, popovers and the tab bar. In dark, a step above the card. |
| `--ink` | `#262220` | `#f1e9dc` | Main text, and the toast's surface. |
| `--ink-2` | `#48433d` | `#cec6bc` | Secondary text and icons. |
| `--ink-3` | `#665c50` | `#b7ac9f` | Meta text, hour labels and chevrons. |
| `--line` | `#837362` | `#86796a` | Control boundaries at 3:1: fields, checkboxes, check circles, outlined buttons, the slider's track. |
| `--accent` | `#b05f25` | `#c26f37` | The one filled button, and what else is filled: a day picked, a count. |
| `--on-accent` | `#fffdf9` | `#16130f` | Text and icons on the accent. |
| `--accent-text` | `#954d18` | `#efa46c` | Selected labels, and words that lead somewhere from a line of others. |
| `--accent-mark` | `#c26f37` | `#c26f37` | The accent where nothing is written on it, the orange of the app's icon: switches, sliders, ticked boxes, rings, progress, the line at now, a quiet button's icon and the line under a link. |
| `--link` | `#262220` | `#f1e9dc` | A link's and a quiet button's words. |
| `--accent-tint` | `#fbe7d8` | `#51321e` | A value picked, and nothing else (States, below). |
| `--focus` | `#954d18` | `#efa46c` | The focus ring, and the edge of the row the keys or the pointer lit in a menu or a list. |
| `--project`, `--practice`, `--oneoff` | `#314c6b` `#5f8871` `#756179` | `#7898bd` `#9dcab1` `#b29cb6` | A kind's edge, dot and solid fill. |
| `--project-tint`, `--practice-tint`, `--oneoff-tint` | `#e0e8f1` `#ddeade` `#efe3ec` | `#2d3c4d` `#293f33` `#433546` | A kind's block fill. |
| `--project-ink`, `--practice-ink`, `--oneoff-ink` | `#1d3f63` `#0b492f` `#4e2f55` | `#c4dcf7` `#c1e3cf` `#e7d0ec` | Text on a kind's tint. |
| `--placing` | `#262220` | `#f1e9dc` | The block being placed, whatever its kind. |
| `--on-placing` | `#fffdf9` | `#16130f` | Text on it. Nothing is written on a kind's own colour. |
| `--danger` | `#ac0c2d` | `#f8959d` | Overdue, Past end date, Delete. |
| `--warn` | `#5a500f` | `#d5c66f` | Behind, No tasks. Never Not done. |
| `--ok` | `#2e663c` | `#82c795` | On track; the tick of the clear check. |
| `--ink-action` | `#f6be8e` | `#974b21` | Undo, and the focus ring, on the toast. |

**Orange and Blue** share Brown's surfaces, text, lines and tags. Orange has clearer hues for the kinds of work. Blue has
blue for the accent, the mark and links too, orange for practices, and a red and a yellow that stay apart from it. In
light, then dark:

| | Orange | Blue |
| --- | --- | --- |
| `--accent` | as Brown | `#2a597f` `#679bc6` |
| `--accent-text` | as Brown | `#2a597f` `#8dbbe2` |
| `--accent-mark` | as Brown | `#2a597f` `#679bc6` |
| `--link` | as Brown | `#2a597f` `#8dbbe2` |
| `--focus` | as Brown | `#2a597f` `#8dbbe2` |
| `--project` | `#1a4e75` `#6498c3` | `#2a597f` `#679bc6` |
| `--practice` | `#607b4a` `#95b37e` | `#c26f37` `#c26f37` |
| `--oneoff` | `#79547b` `#b78fb8` | `#90607e` `#b688a4` |
| `--danger` | as Brown | `#b51e23` `#f99690` |
| `--warn` | as Brown | `#775801` `#d7bc66` |

`tokens.css` holds what differs under `[data-colors]`, tints and inks too, so a set never has a role of its own, and
`tokens.test.ts` holds each to every rule here. What's drawn outside the stylesheet follows the choice too, in copies the
tests keep the same: the Mac's quick capture and the iPhone's duration wheel are told it with Light or Dark, at launch
and on each change, and the iPhone's widgets find it in the snapshot the app writes them. The Mac's window, the iPhone's
launch screen and the bars of a phone's browser take the ground, which all three share. The site is Brown.

**Tag colours** are eight more pairs of roles, an ink and the fill under it, for TagPill and nothing else: a tag's
colour is only ever inside its pill, so it never stands in for a kind or a state. A tag takes one from its name
(`tagColour`), or the one picked in Settings › Tags (`colourOf`). The pill's edge is its ink at 30%, mixed in
`tags.css`, which is the only stylesheet that reads these (`designRules.test.ts` checks). Every name passes 6.5:1 on
its fill, and the focus ring 3:1.

| Colour | `--tag-<colour>` light | `-fill` light | Dark | `-fill` dark |
| --- | --- | --- | --- | --- |
| Red | `#652b2b` | `#f9d7d1` | `#fcccc9` | `#553231` |
| Orange | `#62310d` | `#f6d9c6` | `#f8d0b8` | `#523524` |
| Yellow | `#4f3d01` | `#ebdfc1` | `#e7d8b0` | `#473c1c` |
| Green | `#1e4b21` | `#d4e6cd` | `#c3e3c3` | `#2c442d` |
| Teal | `#004a4a` | `#c7e8e3` | `#afe5e4` | `#164545` |
| Blue | `#16426b` | `#d0e2f3` | `#beddfd` | `#283f57` |
| Purple | `#463466` | `#e4dbf1` | `#ddd2fa` | `#403754` |
| Pink | `#602b46` | `#f5d6df` | `#f7cbde` | `#513241` |

**Derived colours** are made from the roles and never chosen on their own; `tokens.test.ts` checks each against its
recipe. Most are a colour at a strength, written as eight hex digits, so they read the same on any surface.

| Token | Recipe | For |
| --- | --- | --- |
| `--hairline` | ink at 11% | Dividers, card outlines, grid lines. |
| `--wash` | ink at 7% | Quiet fills and hover; done blocks; tracks; where you are; what a drag would drop on. |
| `--pressed` | ink at 13% | A pressed control; the second stripe of another calendar's event. |
| `--accent-hover` | the accent with 18% ink | A hovered primary. |
| `--danger-tint`, `--warn-tint`, `--ok-tint` | the tone at 14% | Status pills. |
| `--placing-tint` | placing at 16% | The block being placed. |
| `--veil` | the ground at 70% | A calendar block outside the tag filter, over its fill and edge. |

**Contrast** is computed from the tokens in both themes by `tokens.test.ts`: text at 4.5:1 on what it sits on, and
icons that carry meaning, focus rings, control boundaries, kind edges, bars and meters at 3:1. A new pairing goes into
its list in the same change.

## States

One look each, on every screen, and never by colour alone.

| State | Looks like | Such as |
| --- | --- | --- |
| Chosen, a value being picked | `--accent-tint` with a 2px `--accent-text` edge, its words strong in `--accent-text` | A chip, a segment, a week pill, a day of the week, the goal an item goes to, a time picked in planning |
| Where you are | `--wash`, its words strong in `--ink`; the others regular, and under the pointer only their words darken | A tab, a place in the sidebar, a planning step, the task Schedule is placing |
| Now | A plain card, first on Today; on a list, the title strong | The Now card |

- **The tint means one thing: you picked this.** The Now card, a card to plan, a drop target, the row the arrow keys are
  on and a form opened in place have none.
- **A row ticked in a list** needs no edge, since its box is ticked: the tint alone, or in the Inbox the box alone.
- **A kind's colour marks only work:** a block, a row's edge, a bar, a project's mark. A page's title, a heading, a row
  in Settings and a frame, such as Capture's, have none.
- **Days** on the phone's strip: the day shown is where you are, and today's number is on a disc of `--ink` whichever day
  is shown. A clock beside a day's count of tasks marks work waiting for a time on that day alone. A day picked in the
  one-row calendar is filled.

## Type

One family, Instrument Sans, self-hosted. Seven text styles at two weights, 400 (`--fw-regular`) and 600
(`--fw-strong`). Each style is a size and a line height: `--fs-<style>` and `--lh-<style>`.

| Style | Desktop | Phone | Apple text style | For |
| --- | --- | --- | --- | --- |
| Display | 40 / 44 | 40 / 44 | Scales with the others | The clock and free-time totals, with tabular numerals. |
| Title | 24 / 30 | 28 / 34 | Title 1 | Page titles. |
| Heading | 17 / 24 | 17 / 24 | Headline | Card titles, the Now card's title. |
| Body | 15 / 22 | 17 / 24 | Body | Rows and descriptions. |
| Label | 14 / 20 | 16 / 22 | Callout | Buttons, chips and fields. |
| Meta | 13 / 18 | 15 / 20 | Subheadline | Times, estimates and meta lines. |
| Caption | 12 / 16 | 12 / 16 | Caption 1 | Eyebrows, hour labels and keycaps. Nothing is smaller. |

Phone sizes are set under `[data-layout='phone']`. In the iPhone app they're in points that follow the phone's text-size
setting: the root takes Body's size from the phone (`font: -apple-system-body`, 17pt at the default setting) and every
style keeps its ratio to it, so at the default each matches its Apple text style. Layouts must survive text at 200%.
Bars of fixed columns, the tab bar, the phone's week strip with its head and foot, and the months, weeks or hours along
a chart, a day or a slider, take Caption only as far as its size at 23pt Body, the largest of the usual sizes, as iOS's
own bars do, and less on a phone narrower than 385pt; past it their words would run into each other. Each of their
controls' names says its words in full.

Past 23pt, at the accessibility sizes, the root says `data-text="large"`, and the shared parts give way there once for
every screen (the end of `styles/shell.css`): the second of two on a line goes under the first, at the line's end, once
it doesn't fit beside the first's longest word; a button is never wider than its line, its words wrapping inside it; and
a word wider than its line breaks, a page's title with a hyphen, once it's a fifth of the screen's width. A field grows
with its words, in a sheet too.
`e2e/large-text-screens.spec.ts` looks at every page at the largest and at the usual size, on a 390pt and a 320pt phone,
and at every sheet and popup on the narrower.
A heading in a sheet never breaks inside a word there: one whose longest word doesn't fit beside the × is drawn just
small enough that it does (`wholeWords.ts`), down to half its size.

A computer has a **Text size** of its own in Settings: Default, Large (Body 19) and Larger (Body 23), kept on the device
and marked on the root as `data-textsize` before the first paint. `--text` is how many times the usual size words then
are, 1 at Default, and what holds words in px is multiplied by it: a column, a popup's width, a line's height. An hour on
a calendar is too, by `useApp().text` in code, so a block holds the same words. A window with larger text has the room of
one that many times narrower, so it takes that one's layout: `data-room` is `wide` from 1200px and `narrow` up to 880px,
or as many times those, in place of a media query on the width. A narrow window has room for one column: Today's list is
over the Now card, and a practice's weeks in Analytics are under its name. With larger text in a window as small as the
Mac app's smallest, it's laid out with `data-text="large"` as well, though its titles and buttons wrap as a computer's do;
and a browser's window narrower than that takes the phone's layout. The sidebar widens with the text up to
24% of the window, and drops a shortcut that doesn't fit beside its button's word.
What hangs from a control moves in from a side that would cut it off (`keepIn.ts`), and a message goes above the prompt
in the corner where it would reach it. `e2e/screen-sizes.spec.ts` looks at every page at both sizes in three windows, and
at the usual size in two narrower, and opens each menu, popup and note at both sizes in two.

## Space, shape and depth

- **Spacing:** eight steps on a 4px grid, named by their multiple of 4: `--space-1` (4px), `-2` (8), `-3` (12), `-4`
  (16), `-6` (24), `-8` (32), `-12` (48), `-16` (64). A hairline nudge of 1px is the only raw value allowed.
- **Radii by role:** `--radius-block` (6px: blocks and chips), `--radius-control` (8px: buttons and fields),
  `--radius-card` (12px desktop, 14px phone), `--radius-sheet` (16px), `--radius-pill`, `--radius-circle`.
- **Borders:** `--border-hairline` (1px), `--border-emphasis` (2px: a selected or in-progress frame) and `--edge`
  (4px: a block's kind edge).
- **Elevation:** `--shadow-1` for cards, `--shadow-2` for popovers, corner cards, floating buttons and the tab bar,
  `--shadow-3` for dialogs and sheets, and `--scrim` behind them. A ring drawn as a shadow (`0 0 0 2px var(--focus)`)
  or an inset edge (`inset 3px 0 0 var(--oneoff)`) is a border, not a shadow, and takes a colour token.
- **Sizes:** `--tap` (44px, every phone target and desktop primary), `--tap-compact` (36px, desktop only), icons at
  `--icon-sm` (16px), `--icon-md` (20px) and `--icon-lg` (24px) on one stroke, `--icon-stroke` (1.75), and `--mark`
  (64pt, growing with the text up to 96px: the clear check).
- **Layers, lowest first:** `--z-raised` (a lift within a component), `--z-sticky`, `--z-nav`, `--z-overlay` (scrims
  and sheets), `--z-dialog`, `--z-toast`.
- **Time that has passed** (`PastTime`, beside `NowLine`): on Week and a day's timeline, the ground at 45% over the card,
  behind the closed hours and every block, down to the line at now, and all of a day gone by. Blocks don't change, since
  one with no answer yet has to stand out.
- **Round the phone's tab bar:** the bar and Search's circle are solid, and the page blurs as it goes under them:
  three blurs of 1, 2.5 and 5px, each starting lower than the last, then the ground over them at 50% (`.tabblur`,
  `styles/shell.css`). It starts at the bar's top, so the page is sharp right up to there. From the bar's top down,
  nothing behind it takes a tap. With less transparency asked for, or in a browser with no blur, the ground is solid
  there instead. Nowhere else blurs what's behind it.
- **Motion:** `--dur-fast` (120ms: hover and press), `--dur-medium` (200ms: things that appear), `--dur-slow` (250ms:
  sheets and pages), on one curve, `--ease`, a fast start that settles. Every slide's distance is multiplied by
  `--motion-distance`, 1, and 0 with `prefers-reduced-motion`. With `prefers-reduced-motion`, layers fade only, and
  sections and screens change at once (below). Code that needs a duration takes it from `ms()` in `app/motion.ts`,
  which reads the unit with the number: a build writes `200ms` as `.2s`. The exceptions follow a finger:
  swiping from day to day settles by a spring from the finger's speed, with the values in `swipePhysics.ts`, and with
  `prefers-reduced-motion` the day changes as the finger lifts. A swipe that carries the day into the week beside slides
  the phone's week strip there in `--dur-slow` as the day passes halfway; with `prefers-reduced-motion` it switches.
  Every phone sheet has a grabber, and is dragged down by its top, the grabber's strip and its heading's row. It follows
  the finger, and the scrim lightens as it goes, each on a layer of its own so a move paints nothing. Let go past 80px,
  or flicked down from 16px, it carries on out of sight and closes; let go short of that, or while pushing it back up, it
  springs back. Both go on the day swipe's spring from the finger's speed. Changes not saved ask first, and it springs
  back. With `prefers-reduced-motion` it closes or settles as the finger lifts (`dragToClose.ts`). `Sheet` does all of
  this; one that draws its own top, such as Capture's, says so with `ownTop`.
- **Sections and screens:** one way each, in `styles/motion.css`, for every screen.
  - A section that opens in place (`Fold`, below) eases its height open from nothing and back in `--dur-slow`, the
    duration of larger surfaces, its content fading in `--dur-medium`, both on `--ease`. The content keeps its own
    height and is revealed, never squeezed. Its time starts once its first frame is drawn, so a slow phone still shows
    all of it. A section taller than the window opens and closes at once, since most of what moved would be out of
    sight. Closed from inside, as by a Cancel in it, focus goes to the button that turns it.
  - Done tasks that Show N done brings among the others fade in where they go, in that list only; Hide done takes them
    away at once.
  - As the screen changes it slides, in `--dur-slow` on `--ease`, the way the navigation went, which `nav.tsx` works
    out from the change itself: a page pushed, back, or a tab's place in the tab bar or the sidebar. Only the page area
    moves; the tab bar, the sidebar and the header stay put, and nothing shows outside the page area or scrolls
    sideways.
    - Into a page, as a project's from its goal, or one opened from Search, the new page pushes in from the right edge
      over the page left, with `--shadow-2` at its edge. The page left moves 30% of the way left and dims a little under
      it. Back reverses this: the page leaving slides off to the right over the page shown again, which comes back from
      30% left, brightening.
    - Between tabs, the new page comes in from the side its tab is on: from the right for a tab further right in the tab
      bar, Search's circle at its end the furthest, or further down the sidebar, and from the left for one the other
      way. It pushes the page left out the other side, edge to edge, so the pages read as sitting side by side in the
      tabs' order. Neither dims, so a tab change never looks like going into a page.
    - The new page is the live page from its first frame, so it takes a tap straight away. Focus, the scroll and what a
      screen reader hears change with the screen, never after the motion.
    - A press on a page still sliding, or on a popup or sheet still coming up, holds it where it is until the press is
      done (`components/holdStill.ts`), so the tap lands on what it began on. Then it goes on in.
    - The page left stays drawn until the new one has come in, on its own layer, with what it floats, such as Inbox's
      Process button, moving with it. It's out of reach and read by nothing; a page that back takes away stays as a
      still copy.
    - On phone, a page that pushed in also goes back with a swipe from the left edge of the screen, starting within 24px
      of it (`app/swipeBack.ts`). The finger moves Back's own motion on both pages, held at how far it has gone, so the
      page leaving stays under it. Let go past halfway or with speed, by the day swipe's rule, it goes back; let go short
      of that, pushed back, or with the finger taken away, it springs back, both on the day swipe's spring from the
      finger's speed. The scroll and focus come back as with a tap on Back, once it's there. Changes not saved ask first,
      by the swipe and by Back, and the page stays. With `prefers-reduced-motion` nothing follows the finger, and the
      page changes as it lifts. Tabs don't swipe. A slider, a row scrolled sideways, the field being typed in and what
      drags by hand (`touch-action: none`) keep their own drags; the day's swipe starts further in.
    - A page whose code or data is still loading, which draws nothing, comes in once it has drawn something, the page
      left holding still meanwhile. If that takes longer than `--dur-medium`, the page is just there.
    - A change made while pages still move, such as a second tap, carries each page on from where it has got to: a tab
      gone back to turns around, and a page still leaving keeps leaving with the next change.
  - With `prefers-reduced-motion` a section opens and closes at once, rows show at once, and the screen changes at
    once.
- **Process's cards:** one swipe from item to item, whatever was chosen, in `styles/motion.css` (`process/swipe.ts`).
  - The card swipes off to the right, whole, until all of it is out of the window: the whole dialog on desktop, and on
    phone the item's card, with the progress above it and the bar below it staying put. The next card is already in its
    place under it, as in a deck, and takes input from the first frame, so quick choices never wait. Each card opens at
    its top, its title in sight. The last card goes over the Inbox clear check. Undo brings a card back the way it went,
    over the one that was showing; a key or a press puts it in its place at once.
  - It takes `--dur-medium` and twice `--dur-fast`, 440ms. Coming back it settles on `--ease`. Going off it keeps one
    speed: `--ease` covers four fifths of the way in the first quarter of the time, which is right for what comes to
    rest in sight, but a card that leaves would be gone before anyone saw it go. It's the only thing that does. Its
    time starts once the next card is drawn, so a slow phone still shows all of it.
  - `--shadow-3` and a 1px `--line` lift it off the card under it, which is the same colour.
  - Under its title the card says where its item went: the place's name in its kind's look (a project's solid edge, One
    offs' dotted one, a backlog with the goal icon, a note with the note icon), the kind it became, or its state:
    Skipped, with the Inbox's dashed edge and icon, Deleted, or Done, with the badge and the title struck through.
  - A card whose item stays on it, as when a goal is made and the item kept to file next, doesn't move.
  - With `prefers-reduced-motion` nothing travels: the item stays put for as long, with where it went on it, the rest of
    the card already the next one's, then goes at once, or sooner on a key or a press. Undo changes the card at once.
- **Toasts** fade in over `--dur-medium` and, however they go, out over the same, where they were (`styles/shell.css`). The
  toast itself goes at once: Undo can be pressed until then, and what fades is a still copy (`fadeAway` in `motion.ts`)
  that nothing presses, focuses or reads, over whatever took its place. One that takes another's place is there at once,
  as the old one fades off it. With `prefers-reduced-motion` a toast is there and gone at once.
- **The ring of time spent** (`SpentRing`, `screens/today/NowCard.tsx`) is Pause and Resume for the block under way, on the
  Now card and the phone's raised block: one arc on a thin track, filling toward the block's end, the sign of what a press
  does in the middle, and its word under it. Paused, the arc is `--ink-3`. Its name goes on to the time spent and the share
  of the block. On a block not raised, the same arc is small and silent beside the words (`MiniRing`).
- **The week-fit ring as you add in planning** (`FitRing`, `FitPop`): the small ring beside Does it fit? sweeps to every
  change. When the person here adds to the week planned, a larger one, 1.5 times `--mark` across on a `--raised` disc
  with `--shadow-2`, also grows out of it in `--dur-fast`, sweeps in `--dur-slow` once it has had `--dur-medium` to be
  noticed, and shrinks back in `--dur-medium` as it fades: 650ms in all.
  - What was there before is drawn paler, then, after a gap, the part added, thicker and never shorter than a twentieth
    of the circle, since half an hour is about half a percent of a week: too short, it reaches back rather than on, so it
    ends where the small ring does. Past full, it's on the line inside for how far over. In the middle is only what was
    added, as "+30m". Its colours are the small ring's.
  - Another add while it shows carries on from what's drawn and starts its time again, sweeping at once. Several added
    together show once. Any other change puts it away.
  - It's under a toast and over everything else, keeps off the row just added and, on phone, Process's next card, and
    takes no taps or focus. Screen readers skip it: the message for the add, or Does it fit's words, say the same. With
    the small ring out of sight, it grows and shrinks in its own place.
  - It never shows for a sync, an Undo, time taken out or a change of week, nor with `prefers-reduced-motion`.

## Focus

One 2px ring in `--focus` at a 2px offset on everything focusable, at 3:1 against both the control and what's behind
it. On ink surfaces such as the toast it's `--ink-action`; inside a container that clips, it's inset (`outline-offset:
-2px`).

## Calendar blocks

One block for every calendar, phone and desktop. The kind sets the colour; the state sets the shape, the icon and the
word. Answer badges are round, in ink rather than the kind's colour: 16px on Today and Week, 12px on a 15-minute block.

| State | Looks like |
| --- | --- |
| Planned | The kind's tint, with its edge on the leading side: solid for a project, double for a practice, dotted for a one off. So wherever a kind is told by its edge, as in planning's Schedule list and Analytics. |
| In progress | A 2px ink frame, a live dot and the word Now, on every kind. Never the project blue. |
| Done | The fill drops to the card with a hairline, the title is struck through, and a filled tick badge. |
| Partly | Half filled with the kind's tint, showing how much got done, a half-circle badge and the word Partly. |
| Not done | The card with a hairline, a cross-in-a-ring badge and the words Not done. Never struck, never amber. |
| Gone by, no answer yet | A dashed outline and a dashed-ring badge. |
| Being placed | The placing tint with a 2px placing frame, lifted with `--shadow-2`. While a new task is drafted in planning's Schedule step, the block waiting there takes a suggestion's dashed outline, in `--placing`, and its suggested times go, so the draft stands alone. |
| Can change, in planning's Schedule step or moved by hand | Its state's look, with the `drag` grip before its title and a bar in its bottom right corner, in the block's ink, shown rather than explained. On phone the bar is the 44pt handle in that corner. On desktop × sits in the top corner and takes a press 24px across; with a pointer that hovers, × and the bar show while it's on the block, and the grip always. Under two lines tall, or too narrow for the grip and a word of its title, it drops the grip, and on desktop the bar. A press darkens it with `--pressed` over the 400ms hold, then it lifts. Once the first of them is in full view as editing starts, it lifts and settles once: the first three times on a device, and never after a block has been held. With reduced motion nothing moves and "Hold and drag" is said instead. A block gone by shows none of this. |
| Drop target | A 2px dashed outline in `--line` over the wash. |
| Suggested | No fill, a dashed outline in the kind's colour. |
| Planning | A wash with an ink-3 edge. |
| Inbox, not yet sorted | Planning's wash with a dashed ink-3 edge, the inbox icon and the word Inbox. Once Process files it, it takes its kind's look. |
| Time range (`RangeRail`) | Not a block, since it holds no time: a rail along the lane's trailing edge across its hours, in the kind's colour and edge style (solid, dotted or dashed), and at its top, with no box, the check circle, the name, the clock and the hours. Blocks across it keep clear of the rail; where a block shares the row's time, the row keeps to the rail's side. Missed, the rail takes the line colour and the row shows the dashed-ring badge and the red Overdue pill. On Week's narrow columns the row is the circle and as much of the name as fits, the full name on hover and focus. |
| Another calendar's event | Grey stripes with a line-coloured edge. |
| Another calendar's event that has ended, in the phone's list | The card, keeping its line-coloured edge, since no current-time line passes it there. |
| Information only | No fill, a dashed line-coloured outline. |
| Free time, in the phone's list | Information only's dashed outline, with a plus at the end: a tap adds a task in that time. |
| Now, in the phone's list, with nothing under way | The current-time line, with its dot, along the top of its row and the word Now in bold ink; free time from now in free time's look, which adds a task from the next quarter hour. During an event, no outline, and the words Busy until. |
| Outside the tag filter | Its state's look (tint, edge shape, answer badge, strike, an event's stripes) under `--veil`, laid over the fill, with the same mix over the edge; the title and its pills' names in ink-3 above it, the pills' fills under it. The block under way is never veiled. A Planning or Inbox block outside the filter is veiled too, so a veiled block never looks like one that matches. |
| Selected, on the phone's Today | Its state's look, raised out of its lane as a card: over both lane edges and its own hour labels, a little taller each way, on the card's radius with `--shadow-3`, and what it can do now on it. It grows from the lane in `--dur-medium` on `--ease`, at once with reduced motion. |

Only Done is ever struck through. The current-time line passes behind blocks, with only its dot in front.

### What a day came to

One line says it on Today, Week's day headings, a day gone by on phone, More and Done: "4 done · 4h 30m worked", from
`doneWords` in `core/done.ts`. Done counts what Done lists as finished, so a block answered Done whose task isn't finished
only adds its time. Each part shows only when there is some, and with neither there's no line.

### Esc on a page

Esc closes what's open, then answers what the page is asking, then goes back a page (`app/goBack.ts`). A panel in the
page that has no focus of its own, such as a block being placed or a question about one just moved, marks its Cancel,
Close or No with `data-esc`, and Esc presses that button. On the web the browser's Back closes what's open too, one
popup or menu at a time: whatever opens over the page calls `useOver`, as `useDialogFocus` and `Menu` do for theirs, and
`components/over.test.ts` finds one that doesn't. A list under a field in a page closes first; in a popup, Capture and
Process included, it goes with the popup. Process closes as its Exit does, but from Later's choices or the backlogs,
which go back to the card. In setup Back goes back a page of setup.

### Hours and zoom on desktop

Today opens at 48px an hour. Week rests at 32px and edits at 40px, as planning's Schedule step does. Both keep the zoom
chosen on the device. Its two buttons are quiet icons: at the end of Today's calendar heading, and in the corner over
Week's hours, beside the days' headings.

### Short blocks close together

- **A press counts for the block it's on.** A block is drawn at least 13px tall, 24px where it's dragged on phone, but
  never over the block after it. On phone it's pressed from 44pt round it, but never past halfway to the next block; so
  is the button on the line of the block Today selects, such as Start early (`components/crowd/press.ts`).
- **The cards** (`Lift`, `components/crowd`), on Today, Week and planning's Schedule step. A press within 12px of a second
  block on phone, or 6px on a computer, where one of them is smaller than a target, could have meant either. Those blocks
  rise as cards: the ones within a fingertip and the short ones that run on from them, five at most, round the press.
  - A card has its block's look on the card's colour, with its whole name and its time, and is at least 44px tall. The
    nearest lands under the press, so a second press in the same place picks it, unless the screen's edge is in the way.
    The day stays in sight under the ground at 45%, and the places they left are faint.
  - The one picked opens as its block does, and the others go back. Cancel, a press outside, Escape or scrolling puts them
    all back. Holding a card moves its block, which comes to the pointer.
  - They rise in `--dur-slow` and go back in `--dur-medium`, on `--ease`. With `prefers-reduced-motion` they're there and
    gone at once.
  - A press anywhere else opens its block at once. So does one from the keys or a screen reader, which are on one block
    already.
  - They're over the page, so the reference page doesn't hold them; `e2e/short-blocks.spec.ts` does.

## Icons

One SVG set on a 24px grid, stroked in `currentColor` at `--icon-stroke` with round caps and joins, drawn at 16, 20 or
24px in a fixed slot so icons line up with each other and with text. Filled only where a state needs it: the selected
tab, the live dot, the Done badge. No text glyph is ever an icon: not ›, ‹, ▾, ▸, ✓, ×, ✕, • or ★, and not a + typed before a button's words. An icon-only button is
named in full for screen readers.

A project's mark is the filled `--project` dot Process picks a project by: `<span className="projmark" aria-hidden="true" />`
inline before the name, wherever a project's own row sits among tasks and milestones, as in planning. Where practices and
One offs sit among projects, as in planning's Planned and Review's Aims, theirs is the same mark in their own colour,
`projmark pr` and `projmark oo` (`KindMark`), and a goal's is the goal icon. In a row of its own beside projects', on a
goal's card, and on Analytics, a practice's is the round arrow, the `practice` icon in `--practice`, so its shape alone
tells it from a project.

**The app's icon** is a tick over three patches, in Brown's near-white, ink, orange and `--line`, whichever set is
picked. `site/logo.svg` is it, with its corners. It has two simpler drawings, with a heavier tick and smaller patches,
for 29 to 40pt and for 16 and 20pt, so the iPhone's catalog and the Mac's `icon.icns` hold every size rather than one to
scale down. The iPhone has dark and tinted ones too. The Mac's menu bar has it in one colour, without the smallest
patch.

## Components

The shared components live in `frontend/src/ui/components/ds`. Use them rather than building the same thing again.

- **`Icon`**: `<Icon name="chevron-right" size={16} />`, at 16, 20 (the default) or 24. The set: the answers (`done`,
  `partly`, `not-done`, `no-answer`), `chevron-left`, `chevron-right`, `chevron-down`, `chevron-up`, `pen`, `plus`,
  `minus`, `close`, `bin`, `link`, `photo`, `file` and its kinds (`file-text`, `file-pdf`, `file-sheet`, `file-slides`), `calendar`, `warning`, `search`, `info`, `notes`, `practice`, `tag`, `zoom-in`,
  `zoom-out`, `star`, `clock`, `undo`, `drag`, `return`, `bold`, `italic`, `list`, the tabs (`today`, `week`, `inbox`, `goals`,
  `more`) and `live`.
  Hidden from screen readers; the control around it carries the name.
- **`Button`**: `<Button variant="primary">Save</Button>`. Variants: `primary` (the one filled button in a view),
  `secondary` (the default, outlined at 3:1), `quiet` (text, flush with the text above it at every size, its
  hover and focus ring reaching as far before its words as after), `destructive` (red, for Drop, Delete and erasing a device alone: outlined, or
  `filled` when it's the confirming choice), `icon` (only an icon, named in full by `label`, with no outline) and `link` (an underlined action inside a
  line of text).
  `size="compact"` is 36px on desktop and changes nothing on phone, where every button is 44pt. `icon` and
  `iconEnd` put an icon before or after the label. Without a `type` it behaves as a plain `<button>`, so one in a form
  submits it. `pills` is a quiet button that holds pills, outlined at 3:1 to show they're chosen, as the tag filter's
  is when on: the look only, so it says nothing to a screen reader. A list row's equal choices on phone, as on Pick and
  Plan today, take Meta text with sides at `--space-2`, so three fit to a line.
  - A button that acts is outlined, or filled when it's the view's one primary. One that opens something to choose from
    first is quiet, such as Choose a time and Schedule….
  - A page's own buttons, such as Week's Shift days, are outlined and sit together at the end of the title's row.
- **The calendar block**: `blockClass(kind, state, { short })` gives a block its look and `<BlockMarks state short look />`
  draws its answer badge, or the live dot and Now, after the inbox icon on an Inbox item's block; `blockState()` reads the state from a block's answer and time. Each
  calendar keeps its own element and geometry. Wrap the title in `.blktitle`, which is what Done strikes through.
- **`AnswerBadge`**: `<AnswerBadge answer="done" small />`, the round badge on its own, for anywhere else an answer
  shows.
- **`DoneCheck`**: the clear check, a ring and a tick at `--mark`, larger than the icon sizes. Green on the Inbox clear
  card; `<DoneCheck quiet />`, with the ring in `--ink-3`, where it stays on the page, as on the empty Inbox, at 24pt
  before its words. Hidden from screen readers; the words beside it say it.
- **An empty page** says so in one line where its list would start, at the title's left edge, as Inbox clear, No notes yet
  and No one offs yet do. Nothing is centred in the room left over, and no empty card is drawn.
- **Ticks**: there are two, and which one says what it does. **`CheckCircle`** (`components/TaskRow.tsx`) marks work done or
  not done, and nothing else does: a 28px circle in `--line`, inside a 44pt target, filled with the mark's colour under a tick
  once done. **`Checkbox`** chooses: a row in Select, an option in a form, a setting. It's a box in `--line` on
  `--radius-block`, 20px and growing with the text to the circle's 28px, filled the same way, with its label or its row as the target:
  `<Checkbox checked={on} onChange={...} />`. The system's own square is neither, and never shows, except with forced
  colours, where the system draws both. A tick that's off for good, as a dropped task's is, is faint.
- **`Chip`**: a toggle, such as a day or a filter: `<Chip pressed={on} onClick={...}>Mon</Chip>`.
- **`Switch`**: an on-off setting, such as Add to this week: `<Switch checked={on} onChange={setOn} label="Add to this
  week" />`. Its name stays the same; on or off says the rest.
- **A row in Settings** (`SettingRow` and `SwitchRow`, `screens/settings/Rows.tsx`): its words and one line about it, then
  its control at the card's end, in one column down the card. On and off is a `Switch`, two or three choices a `Segmented`,
  and a tick only says which of several something counts for, as Closed to does. Where the two don't fit on a line, and at
  the large text sizes, the control goes under the words.
- **`WeekPills`**: Add to a week: "Add to", then two toggle pills, This week and Next week. `<WeekPills value={week}
  onChange={setWeek} keys={{ this: 'Alt+W', next: 'Alt+N' }} />`, with `value` `'this'`, `'next'` or `null`. In the tag
  pill's geometry, sides at 0.9 of the text size and 0.15 above and below, with the 3:1 control line for an edge; the
  one on takes the chosen look, and each keeps the width of its
  strong text, so choosing one moves nothing. At most one is on, and tapping the one on turns it off. Each is named in
  full, "Add to next week", since iPhone's VoiceOver doesn't read a group's name; the "Add to" shown isn't read. Its tap
  area reaches past its edge, 36px tall on desktop and 44pt on phone, and the pills wrap under the words at large text.
  In Pick the weeks go by their dates, `names={['Nov 16 to 22', 'Nov 23 to 29']}`, named "Add to Nov 23 to 29". Process
  inside planning names them This week and Next week where they are those and passes `dates`, so each says its dates
  after its name, "Add to next week, Nov 16 to 22";
  in a form whose labels sit above their fields, `className="stacked"` puts "Add to" above the pills in the label style.
  In the task popup it's on Add day's line, for a task with a home and no day, and saves with Save.
  It's the one way to choose a week: where nothing around it handles keys, as in planning, `letterKeys` lets W and N
  toggle the pills while one has focus.
- **`Segmented`**: two or three views of one thing, such as Calendar and List, or a form's choice of two or three
  short answers, such as Set days or Times a week (`wide`), on a `--wash` track: the one shown takes the
  chosen look, and the others are plain text. `wide` makes it as wide as the fields
  around it, its choices sharing the width. What the views share stays put as one changes to the other: on phone, By day
  and All on Done have the title, the views, the day or the search, then the tags, each at one height.
- **A task's day and time** (`TimeFields`, with `.whenfield`, `.whenline` and `.whenadd` in `shell.css`): one section in
  Capture, the task popup and One offs' add form. Day, then Add time or Time, then Add deadline or Deadline. Each label sits above its
  fields, in desktop's Capture too, every control starting at one edge. A field
  and its Clear button share a line and a height, the button at the line's end, so Clear day sits over Clear time; at
  the larger text sizes each field takes the whole width and the Clear button a line of its own at the end, Day's and
  Time's together. Add day, Add end date, Add time and Add end time are quiet buttons under what they add to. Time is
  "Time", and a `wide` `Segmented` chooses Time range or Set time. A set time is one time, Starts at, labelled over it,
  until Add end time (once there's a start) shows Ends at beside it, also labelled; a range is two times either side of
  "to". Ends at is never kept: it's the start and the Time estimate together, and typing an end sets the estimate. Its
  label says the length too, "Ends at · 1h", since the estimate's slider may be off screen; an Ends at emptied goes back
  to Add end time, the estimate as it was. Add tag lines up with them, its plus as big and growing with the text alike.
  On a phone only the press that asks for a date, such as Add day, puts focus on its field: iOS opens its calendar over
  the sheet for one, and the next tap only closes that. One filled in from the words typed leaves focus on the line that
  says it, or on Add time with none. Capture's Add day and Add deadline stay links in its foot, beside Add details; on
  phone, while the list of tasks you have shows, Add deadline is in the details, as Time estimate is.
- **`DayField`** (`components/DayField.tsx`): a day in words, Tomorrow or Wed Dec 2, picked from the platform's own
  calendar and never typed, as every day in Capture is: Day, Deadline, and a project's Starts and Ends. On desktop it's a
  button that opens the calendar, named "Day, Tomorrow"; on phone the date input itself lies unseen over the words, so a
  tap opens the system's picker. With no day it says Choose a day. Once a day is picked on desktop, `onPick` lets focus go
  on from the button, which Enter would open again: Capture's goes back to the name, where Enter saves.
- **`PlaceField`** (`components/editors/PlaceField.tsx`): where a task goes, as one field over the one list of places,
  `PlacePicker`: Capture's Send to. It holds the whole place, "Kitchen renovation, Order the cabinets". The list has a
  search, then the Inbox and One offs, each goal over its projects and No project, and No goal, with a project's milestones
  under it. It opens under the field on desktop and in a sheet on phone.
- **A task's deadline** (`DeadlineField`, `AddDeadline`): the day it must be done by, a date of its own with its own
  Clear button, apart from the day it's planned for. Either can be there without the other, and with any time. A deadline
  never plans a task, hides it or stops it being planned: only a planned day counts as planned time, and giving, moving or
  taking off a day leaves the deadline where it is. Its words follow the plan's, "Nov 4, due Nov 13", and start a line
  with a capital, "Due Nov 13"; on a day's list and in its menus a deadline in the next six days is its weekday, "Due
  Fri". A day after the deadline is allowed, and warned of in amber (`LateWarning`), "Planned after its deadline (Nov
  13)", as it's chosen and on the lists it's in; Week's chip shows the icon. A repeat has a switch instead, since its days are its
  schedule's. In code, `planOf` and `deadlineOf` read the two and `whenSet` writes them (`core/schedule.ts`).
- **`DeleteQuestion`**: what every delete asks first, `<DeleteQuestion what="Buy milk" onYes={remove} onCancel={close}>Its
  block comes off the calendar.</DeleteQuestion>`: Delete Buy milk? as its heading, what goes with it where anything does,
  then Cancel, which has focus, so Enter cancels as Esc does, and Yes, delete, filled red. It takes the place of the
  buttons that asked, in a box, as in a popup's bar, Process and Select; or with `sheet` it's a sheet of its own, for a
  delete from a menu or a row's own button. A popup gets it from `PopupShell`, with `remove={{ label: 'Delete task…',
  what: title, run }}`. While it's open the view's primary button is outlined, so there's still one filled. A name past
  three lines is cut, so the answers stay in reach. The button or choice that opens it ends in an ellipsis, Delete….
- **`TextField`**: a field with its label above, and help and error text tied to it.
- **`MilestoneField`**: a new task's milestone, in the forms that add one to a project, laid
  out as Day and Time are. It starts as Add to milestone, since a task with none goes to Project end; pressed, it's the
  milestones to choose from, with × (Remove from milestone) at the end of their line. Focus goes with each press. Enter
  does nothing until one is chosen, rather than adding the task from a choice just opened.
- **Sliders**: `EstimateSlider` sets a time estimate or an aim. Its value keeps the width of its none label, such as
  No estimate, whatever it reads, so the track keeps its length and place; on phone the label takes its words' room
  first, on one line at the usual sizes. In Capture the label is over the track, as every field's there is, with the value
  at the end of its line. Every `<input type="range">` takes one look from `shell.css`: a 6px `--line`
  track, filled with `--accent-mark` up to a 24px handle. The browsers' own tracks fall under 3:1. The hour slider in
  Settings draws its own two handles.
- **`Card`**: a section card named by its heading, with the section's actions beside it.
- **`ListRow`**: a row's title and meta line, then its trailing icons in one fixed column, so a pencil and a chevron
  line up from row to row.
- **`TagPill`**: a tag, its name in a pill of its colour; the one way a tag is drawn. `<TagPill tag="errands"
  colour={colourOf(tag, settings)} size="meta" />`, at `meta` (rows, Next up, the Now card, Capture's Saves as line),
  `caption` (calendar blocks) or `label` (the default: fields, buttons, lists, Settings). One geometry at every size,
  in em: sides at 0.9 of the text size, 0.15 above and below, so about 22px tall at Meta, 20px at Caption and 24px at
  Label, growing with the text. A long name is cut with an ellipsis, or with `whole` wraps inside the pill. With
  `onRemove` it's always Label size and draws Icon close inside its end, in its ink, named "Remove tag errands": a 24px
  target on desktop and 44pt on phone, out of the Tab order. `selected` gives it the focus ring, as the Tags field does
  for a pill chosen with Backspace. It's not a button, and its colour comes from a class, never an inline style. With
  forced colours or more contrast it gains a hairline in its text colour. **`TagPills`** draws a row's or a block's
  tags: two pills, then "+3", with screen readers hearing one string, "tags: errands, calls". On a Today or Week block
  they're Caption, on a line under the title, drawn only once the block is tall enough for that line at its text size
  (`BlockTags`); the block's name says every tag, ", tags: finance, work", and ", matches filter" with the filter on.
- **`TagFills`**: the fill behind tag words in a text field, such as Capture's line and the searches. The field keeps
  its own letters, caret, selection, autocorrect and undo; a layer under it holds the same text, see-through, with each
  tag word's fill 2px past its letters. Both set word spacing to `--space-1`. Nothing is drawn while text is being
  composed. The caller says which words get a fill.
- **`TitleField`** (`screens/capture/TaskSearch.tsx`): a task's title, wherever one is typed or changed outside Capture.
  It takes tags as Capture's line does, with the same fills, Saves as line and list, over the fields on desktop and in
  the form on phone; with `find` it's a search of the tasks you have as well. `useTitleTags` reads the tags for a new
  task's title, `useTitleEdit` for one being changed, whose own #words stay text until it's typed in.
- **`TagField`**: an item's tags in the popups, Process and Capture's Add details, as removable `TagPill`s at Label
  size. With none, one Add tag line. On desktop, a combobox built like `SearchSelect`: matching tags with their counts,
  then New tag, the first lit; Enter adds the lit one, a comma or a space adds the word as typed, never the lit one;
  in the empty field Backspace or ← chooses the last pill and a second Backspace removes it. On phone, Add tag opens
  the Tags sheet, `TagSheet`, where a tap toggles a tag; Capture's + Tag opens it too. It refuses an 11th tag, saying
  "10 tags is the most", and says each change politely, as "Added tag home, 3 tags".
- **`TagFilter`**: the one slot for the tag filter, after a screen's title on desktop and on its own row under it on
  phone. On One offs and Notes on phone it's on the line of what adds one instead (`.addhead`), at the list's right edge,
  drawn as Add is. At rest a
  quiet Filter button, shown once there's a tag, and on One offs (`always`) before that, where it says how to add one; with tags chosen the button holds their pills (two joined
  by or or and on desktop, then "or 2 more"; on phone the first, then "or 1 more"), then × Show all and the count, "3 of
  7" or "5 of 22 blocks". The button is one menu button, named "Filter by tag, showing only #errands", with Alt+T. Its picker, a
  popover on desktop and the Tags sheet on phone, lists Search tags, Match (Any or All, once two are ticked), Show all,
  the tags here by count and then Elsewhere A to Z; a tick changes the screen at once. The count is also polite status
  text, which the screen's title points at with `aria-describedby`. `useTagFilter(tagList)` keeps the chosen tags on
  the device until Show all or the day changes, drops one no item has any more, and says so when none is left. Screens
  match rows with `matchesFilter`, leave the chosen tags out of rows with `tagsShown`, count "here" with
  `hereCounts`, and say an empty result with `nothingTagged("the Inbox", filter)`.
- **The plain day row** (`DayRow`, in `components/day`): a task on a day's list with no time, plain: its kind's edge (solid for a project, dotted for a one off, dashed for an Inbox item), the check circle, the name,
  and a short meta line (an estimate, From Mon, Due Fri, a time range's hours by the clock, or the red Overdue pill with
  the warning icon). One on the list only because it's due, in its last three days, isn't planned for that day: its time
  isn't in the list's count, and it ends in Add day. No tint, since a tint is for what holds time. Ticked, it keeps Done's look for a moment and fades.
  On Week's band it's a chip (`DayChip`): one line above its day, or across a run's days, with the edge, a 24px circle
  and the name, and Due on a deadline's day. Gone by, it takes a dashed outline as a missed block does. A band shows
  three rows at most, the third "N more", which opens the day's whole list.
  A row can hold a control at its end (`actions.end`), in a column of its own so the meta before it lines up, and under
  the name at the accessibility text sizes. Review's Unscheduled is these rows, for work with no time.
- **Where to start** (`StartLine` and `StartWithField`, in `components/blocks`): the person's own line, "Start with: " and
  their words in Meta and `--ink`, under a block's name until its Start is pressed, whole however many lines it takes. The
  field, Next time, start with, is under How much is left? and in the task's popup: one line that grows with its words, with
  no line breaks in it. Enter saves on a computer; on phone Return only puts the keyboard away, since the time left may not
  have been looked at. With no line there's nothing in its place, and nothing says one is missing.
- **A row's day** (`GiveDay`, in `components/day`): the one control at a row's end, a calendar icon beside Add day, or
  beside the day the task has, such as Thu or Today, as a quiet button: outlined there means a press does it, and quiet
  that it opens a choice. It opens the week as a one-row calendar, a popover on desktop and a sheet on phone: each day's
  letter over its date, today ringed, the chosen day filled, days gone by dimmed. A task with a deadline says it under
  the week, Due Fri, or warns of a day after it. Pressing a day, or an arrow key, only
  chooses it. The filled button under it gives it and names it, Add to today or Move to Friday, and Enter on the day does
  the same. It opens on the task's own day, else the day the list is for, else today, so the day shown takes two presses.
  On its own day the button is out of use and says only Move. Under it are the quiet ones: Choose a time in a list that
  offers times, which opens the day shown there, Remove from Friday, which takes that day off, and Remove from this week, for a task added to the week. One
  with a block still to come there asks what to do with the block (`useTakeOut`), as Pick tasks does. All have Undo. The
  calendar is `WeekCalendar`, which Pick's time popover draws too, where it waits for Save. Neither is on the reference
  page, since they read the task; their component tests hold them.
- **No day yet** (`useNoDay`, in `components/day`): what ends a day's list, a `Fold` of the week's tasks with neither a
  time nor a day, closed until pressed and kept so on the device. Desktop's Today has none, since Unscheduled, above the day there, has
  the same tasks. Its button is quiet, with the count and a chevron: a line
  across the list on desktop, and on phone the end of Add task's line, with "N done" on the heading's then, so it takes no
  row from the pinned list. Its rows are waiting rows, each ending in its day (`GiveDay`). A task with part of its time
  placed can't be given a day, so it ends in Remove from this week. Twelve show, then Show N more.
- **Waiting rows** (`useWaitingRows`, `.dlwaiting`, in `components/day`): the rows of No day yet, Unscheduled and Plan
  today's For today, for a task with no day, or with a day and no time. The name has the row's width, and its day is on
  the line under it, beside its estimate or why it's here, such as Not done Nov 17. A press anywhere on the row but its
  circle and that line's buttons opens the task. Where the list offers times (`dltimes`), the estimate is beside the name
  and an open time that day, the one outlined button, comes before its day; every row with a one-line name is one height.
  What takes a time but no day, such as a repeat, a practice's session or a task with part of its time placed, ends in Add
  time, with a clock. A practice's session (`SessionRow`) is drawn the same, with its double edge and no circle, after the
  tasks under Practices. With no open time that day the list says so once, above it. On desktop, Unscheduled above the
  day and the week is these rows in columns at least 320px wide (`dlcols`), six before Show N more, and a mouse drags one
  onto the calendar. Week's times say their day, Tue 5pm. On phone, Review's Unscheduled is drawn the same.
- **`SheetSays`** and **`Said`** (`components/SheetSays.tsx`): a phone sheet's own line for what was just done in it, with
  Undo, held at its foot until the next change, in place of the toast. iOS reads nothing outside an open sheet, so a
  toast over one goes unheard. Around the sheet and what changes things in it, or around a whole screen with `on` while
  its sheet is open; on desktop the toast says it.
- **A task's row in a list of its own** (`TaskRow`, in `components`): a project's milestones, a goal's own tasks, One
  offs, their Later groups and Done tasks. The plain day row's anatomy, on a card with hairlines between rows: the kind's
  edge, the check circle, the name, then what's known about the task in Meta (`Nov 12, 1h`, and nothing for what isn't
  known), then its tags. The name is the button that opens the task's popup, so no row says Edit. It's named by the title,
  then `has details` with the notes mark; the meta beside it is read on its own, its times in full
  words where it's `Said`. A long
  name wraps in its own column and the circle, the meta and the end stay on its first line; meta that would take more than
  two fifths of the row goes under the name. `children` go under those, such as Later's Until a date… field, and `end` ends the
  row. **`SelectRow`** is the same row while selecting, with a `Checkbox` in the circle's place and the whole row its
  label, tinted when picked.
  - The handle that reorders, a goal's own tasks' `end`, is the `drag` icon in `--ink-3` with no box, 44pt to press on
    phone. Moving it lifts the row, whose copy follows the pointer. A press on it opens Move up and Move down, which a
    right-click on the row has too, and the arrow keys move the row.
  - All, on Done, is a card of these for each day, under a heading that says the day and how many were done, `Yesterday ·
    3`, the count in regular weight. Everything there is done, so no name is struck through, and a milestone has its
    diamond in the circle's place. A task unmarked there, from its circle or its popup, keeps its row, the circle empty
    and `Not done` for its meta, until the list is left.
  - The list's head is the card's first line: its count and hours on the left, Select at its end. Add task is its last
    line, on phone with the plus under the circles and its words under the names, with Show N done at that line's end.
- **When a project is** (`projectWhen`, in `core`): wherever a project is picked from a list or found by a search, a few
  quiet words after its name tell it from others with names alike. This stretch, by the rule Plan and its goal's page list
  it by, else Next stretch, else Starts Apr 5, or Ends Aug 1 once it has started; or Paused, whatever its dates. Someone
  who plans in no stretches gets the dates. While a stretch is planned, This stretch means that one, and under Process's
  In this stretch heading the words are left out.
  - In a search's list (`SearchList`) a row's name is a **`RowName`**, a column of its own beside its mark however many
    lines it takes, with the words in Meta and `--ink-3` at the end of its last line, or under it where they don't fit.
    They follow a goal's name after a middle dot, and a milestone listed under its project leaves them to the project.
  - In Search they end the project's meta line; in Capture's list and the add forms', the project's heading; in a menu,
    its item (`note`). A list the system draws has them after a middle dot: Garden shed · This stretch.
  - A screen reader hears them after the name.
- **`Sheet`** (`components/Sheet.tsx`), a dialog on desktop and a bottom sheet on phone: `<Sheet label="All picked tasks"
  title="All tasks" under={<p className="small quiet">2 of 5 placed</p>} onClose={close}>`. It draws one heading, `title` or
  else its `label`, with `under` in Meta below it, and an × named Close in the corner, so nothing in it only closes it: no
  Close, no Done. Cancel stays where there's something to save, and in a question. The heading stays at the top as the
  sheet scrolls, with a hairline under it then, but for the accessibility text sizes. On phone the grabber and the heading
  drag it down. A sheet that draws its own top, as a task's popup does, draws the × there, in **`SheetHead`** where it can.
  - Changes not saved keep it open on the ×, Esc, a press outside and a drag: it says so by the field, with focus on
    Save. An editor inside says when it has any with `useLeave`, and the sheet asks it by itself.
  - Capture keeps what's typed instead, for the next time it opens; its Cancel clears it.
  - `onEscape` is for one where Esc goes back a step first, as Capture's does after Make it a….
- **Capture's Make it a…** (`screens/capture/make.tsx`): a button after its Add buttons, or ⌥Enter from any field, lists
  what else it can make: a task in a project, a note, a project, a practice or a goal. The list is a `Menu` under the popup, which
  typing shuts and goes on in the name (`onType`), and on phone a sheet of rows. Choosing one saves nothing. What was
  chosen takes the button's place, in bold with a chevron, a place on a line of its own; a kind's own fields take the
  task's, though a note keeps its tags, description, links and files and adds Belongs to, which starts as Notes; and Back,
  with Esc, takes Cancel's. Save to Inbox, Add task, Add note, Add project, Add practice or Add goal says what Enter does,
  on the filled button. At the accessibility text sizes on phone the button is that name's first word, since the
  heading over it says the rest. For half a second after the popup or a list changes, a tap or a click on what has just
  come does nothing, and a key held down never does more than its first press.
- **`Pill`** and **`useToast`** were built before the folder and are exported from it.
- **`EstimateSlider`** (`components/EstimateSlider.tsx`), also built before the folder: every time estimate and aim, in
  5-minute steps from none, all the way left, to 16h. The track's stops are 5 minutes apart to 2h and further apart past
  it, so a short time is easy to hit. Past 2h a quick drag goes stop to stop with the thumb under the finger, and a slow
  one, under 60px a second, goes in fives from there, 8px or more of the finger to each, past the track's ends too
  (`estimateDrag.ts`). The arrow keys go in fives, Page Up and Page Down by 30 minutes, and a screen reader's own move
  stop to stop. The value after it is a button named for the value and the slider, "5h, edit time estimate", in one
  column of fixed width: on desktop it looks like text, with a wash and a text cursor on hover; on phone it sits in a
  quiet capsule. It opens a field in its place, the same size, that takes "5h 20m", "5:20", "320m" or "1.5h"; a number
  on its own is hours under 10 and minutes from 10, or always hours with `kind="aim"`. Enter, Tab or a click away sets
  it, rounded to 5 minutes, up to 99h 55m (`max`) and no less than `min`, such as what's on the calendar already, where
  the thumb stops too, with the thumb at the end past 16h; Esc puts the old value back.
  Esc and Enter stop at the field, and focus goes back to the slider. Text that isn't a time gets a red edge and "Not a
  time" laid over the space below, so nothing moves. In the iPhone app the value opens the system's hours and minutes
  wheel instead, in a popover at the value (`DurationPickerPlugin.swift`, in the raised colour and accent): hours to 99
  and minutes in fives, each stop setting the time as the slider does; a tap outside, VoiceOver's escape or Esc closes
  it and focus comes back to the value. An app installed before the wheel keeps the field.
- **`Fold`**: a section that opens and closes in place under the button that turns it, `<Fold open={open}
  id={listId}>...</Fold>`, with the button's `aria-expanded={open}` and `aria-controls={listId}`. The button says the
  change at once; the content stays drawn as it closes, as it last was while open, but inert, so nothing in it can be
  reached, then it's hidden and gone. Its content is there as it opens, so focus can go into it straight away. A second
  tap while it moves turns it back from where it is. `className` goes on the box that holds the content, as on the
  element the content was in. `as="span"` draws it in spans, for a line inside a button that shows only while its
  section is shut or open. `notice` is for one with no button of its own, such as Today's scheduling conflict on phone:
  focus in it as it closes isn't moved to another section's button. It draws nothing of its own, so the reference page doesn't hold it; its component test does.
- **`Popover`** (`components/Popover.tsx`), also built before the folder: a small editor in place, below what it's in on
  desktop, with a heading only when it's given a `title`, and a sheet on phone. Given the row it's about, `<Popover label="Kitchen renovation" at={row}>`, it's beside
  that row with an arrow at it, so the list's other rows stay in sight, and one press on another row goes on to that
  one's. It's on the row's left, or its right with no room there, or in a window with room for neither, under or over it;
  it keeps 16px from the window's edges and scrolls inside when it's taller. It's 360px wide, `--raised` edged in
  `--line`, since its arrow is over a card, with `--shadow-2`, and the arrow is a square on its corner, 8px out. It takes
  focus, and Esc, a press outside or the row closes it and gives focus back. What it says on phone is in the sheet
  (`SheetSays`). The rows in planning's Planned open one: a task a line, its name, its time in Pick's pill, which opens
  its slider under it, and × to take it out of the week.
- **`InfoTip`**: the ⓘ, for what something on the screen means or does, never opened in place, which would push what's
  below it down: `<InfoTip label="What pausing does">One or two short sentences.</InfoTip>`. The label names the button
  and its popover. The button is the `info` icon in `--ink-2`, 36px on desktop and 44pt on phone. The popover is
  `--raised` with `--shadow-2`, edged in `--line` on a dialog, Label text and at most 21 times its size wide. It hangs
  below the button from the start of the button's line, or with `from="button"` from the button's end, whichever hides
  less of what the words are about, or above where there's more room, and keeps 16px from the window's edges and clear
  of the notch; too tall for either, it takes the window's height over the button, and scrolls. It takes focus, so a
  screen reader reads it, keeps to it and finds a Close, drawn only when it covers its button, and it's drawn in the
  dialog its button is in. Esc, a press outside, which reaches nothing under it, or the button closes it and gives focus
  back; Tab closes it and goes on from the button. A key to signs goes in `className="infokey"`, a line each. It's drawn
  over the page, so the reference page doesn't hold it; `e2e/info-tips.spec.ts` does.
- **How practices are going** (`screens/kept`): Analytics' first card, the line under Plan's current plan, the rows on
  goals' cards and the top of a practice's popup, all from one read (`core/kept.ts`). A verdict is a word in a pill, and
  quiet words for Kept on a goal's card, so what needs a look stands out. A week's bar is filled in `--practice` for done,
  striped in ink for not answered, an outline for this week, which isn't counted, and has its count under it. The bars go
  at the accessibility text sizes and on a phone 350px wide or less. In the popup the same weeks are a table of the
  calendar's answer badges, with a dash for no time and a line over this week, and a list at the accessibility text sizes
  (`KeptWeeks`). A suggestion's button that says exactly what it does acts at once, with Undo; one that ends in … opens the
  popup with the change filled in.
- **A practice to look at, while planning** (`LookRows` in `screens/kept/Look.tsx`): Look back, the first step of planning a
  week, and the Practices step of planning a stretch. A row is one button in a heading, the practice's name, schedule,
  verdict and count, and one is open at a time, the first to begin with. Open, it has what to do about it, then its last
  weeks by day (`KeptWeeks`): under the words on phone, so the buttons stay near the name and near the next row's, and
  beside them on desktop. At the accessibility text sizes the weeks are a list longer than the screen, so they open from Last
  four weeks. One dealt with keeps its place as a tick, what it is now and Undo, which has focus, with no toast; the next
  one opens, and both are brought into sight. The row pressed stays under the finger as the one over it closes. Its Undo is
  the undo history's, so Cmd+Z takes the row's line with it, and it's checked first however long after: refused, it says why
  and the row is the practice as it is now.
  - Look back is there once a practice has a verdict, and planning opens on it only with something to change. It asks about
    three at most, what helps keep the plan first, and the rest are behind N more practices, with those gone to plan so far
    this week, which have no question: all that was wanted by now done, and more than half the week's (`goneToPlan`). What a
    sync brings changes them until a finger or the keyboard is on one, or planning goes on, and then they stay where they
    are. One left as it is as two weeks running are planned isn't asked about for the next three.
  - In a stretch each row has its goal and Edit, pause or drop… as well, and the step's button says what's kept, Keep 10, 13h 30m
    a week, under the time a week they had by the last four weeks' answers, whatever is planned now. Pressing it is Keep it as it is for each one still asked about.
- **Plan's cards** (`screens/plan/cards`): one for the current plan, a button over the whole card that opens it in full,
  and one a goal, its name a button that opens the goal in full, with its open projects by name under it, each a button to
  its page, then its practices, each a button to its popup with its verdict at the line's end. A project's row is the project mark, its name and, at the line's end, its state's pill where something's wrong,
  it has no open tasks or it's paused, or the day it starts; one that's on track says so to a screen reader alone. Late ones come first, then
  by their end, then the ones after the stretch by their start. What holds a goal with nothing in the stretch, such as Not
  now, is one quiet line under its name. On phone a goal takes the width and a row is 44px; on desktop
  the cards are 320px or wider, as many across as fit, each as tall as its list. At the accessibility text sizes the mark
  and the chevrons go, and a row's state is under its name. The current plan's **`NamedBars`** are a project a row in the order they start, its name in Meta from where its bar starts and on past the end, since nothing
  else is on its row. One that would pass the card's edge goes before its bar, or slides back until it's whole; only one
  wider than the card is cut, and then Full names, a toggle kept on the device, opens the cut ones in place. A bar with
  its name is a button too, over the card's, that opens its project; the slim ones are the card's. Each is 24px
  tall, the least a target may be, since 44 would make a card of ten projects taller than the screen. A bar is
  12% of its state's colour, 26% as far as its work is done, inside an outline that's 3:1 with the card. What's going on
  as it should has no sign: late has the warning triangle, behind the clock, no tasks a dashed outline and paused two
  small bars, each beside a count in words, so colour never says it alone. One with no open tasks may be waiting on
  somebody, so it has no sign, a grey pill and a quiet count, and is among what needs a look. Past 18 projects only what needs a look keeps
  its name, and the rest are slim bars under how many they are. At the accessibility text sizes every bar is slim and
  what's wrong is named under them. Not on the reference page, since where names go needs a plan: `e2e/plan-cards.spec.ts`
  measures them, their contrast and what they open.
- **A project's page** (`screens/goals/ProjectView.tsx`) has all of it in sight: every milestone still to do starts open
  and only what's done or dropped is folded, decided as the page opens. A late milestone's question is at the foot of its
  own card, without the name and the counts the card has said, and what its answer did, with Undo, takes its place there.
  Its notes are a card of their own headed Notes and how many, with Add note at the head's end. From 1200px wide the card
  is beside the tasks, 340px wide, and in a narrower window and on phone it's under them, before the timeline, with "3
  notes" at the end of the goal's line to go down to it. With no notes there's no heading, and Add note is beside Add
  milestone. Done or dropped, the page keeps the milestones, the tasks and the notes, to read. The page takes focus on
  the project's name as it opens. In place, in the current plan or a goal on desktop, a project is still folded but for
  what's next, its question and its notes at its foot, and Add note stays beside Add milestone. With no milestones, a
  project's tasks are in one card with Add task and nothing over them, and nothing in the app says Project end of it: the
  page's first line says when it ends. Dropped milestones are folded after them. `e2e/project-page.spec.ts` measures where it all sits.
- **Notes' + Note** (`screens/notes/index.tsx`), named Add note, is a page button at the end of the heading's line on
  desktop, as Add is in a goal's view, and under the heading on phone, as One offs' is. It opens the popup a project's Add
  note does, on its own unless a home is picked, with the tag filter's tags on it, each removable, so the note shows once
  it's saved. A search it isn't in ends, and one that lands low on the screen is scrolled to.
- **A count's badge**, such as the Inbox's in the tab bar and the sidebar or a planning step's: `--radius-pill`, as wide
  as it's tall with one digit, so a circle, and a pill with more, its number in the middle. `e2e/inbox.spec.ts` measures
  each.
- **`Menu`** (`components/Menu.tsx`), also built before the folder: what can be done to one thing, as a right-click
  opens. On desktop it hangs at a point in the popover look; the Mac app draws the same items as macOS's own menu
  (`nativeMenu`). A choice's `shortcut`, such as `"Alt+D"`, shows as a keycap at the item's end and in macOS's menu,
  where it's shown but never registered: the screen handles the key itself. A mouse at rest where it opens lights
  nothing until it moves. It has no type-to-select and shows labels
  only, so a list to search or one with a second line per row is a `SearchList` in a `Popover` instead. It's drawn at
  a point over the page, so the reference page doesn't hold it; its component test does.

Everything is imported from `components/ds`. **The reference page** draws every component and every block state:
`npm run dev`, then `/reference.html?theme=dark&layout=phone` (or `light`, `desktop`). It's never shipped; the build's
only page is `index.html`. `e2e/reference.spec.ts` screenshots it in both themes at both sizes and CI compares the
screenshots, so a change to how anything looks shows in review. After a deliberate change, `scripts/reference-shots.sh`
redraws them on Linux, as CI runs; other systems skip the comparison.

## The tour

Somebody new is shown round by three short tutorials: the first week, which begins in setup; around the app, once a week
is planned; and the first stretch. They're in `src/ui/tour`: what's lit and in what order in `tours.ts`, every word in
`words.ts`. Its code and Mosa's colours load only while there's something left to show. The app's first load
has only what says whether there is (`needed.ts`, `load.tsx`), and none of the names the tour finds the shell's buttons by.

- **One part of the page is lit** and the rest dims. A card by it says what it's for and why. A press on Next goes on, and
  at a page's last step the tour steps aside for the person to do the page.
- **Nothing it draws covers what's lit, its own words or a button**, and all of the card is on the screen, at every size
  and text (`e2e/tour/sizes.spec.ts`). Where the words don't fit, they scroll and the buttons stay.
- **Something being used isn't covered or held up.** Beside an open menu the words go on the menu's own rows, the menu
  keeps its keys and every press, and choosing a row is what goes on. On a phone the card has focus there, so the keyboard
  waits until the field is pressed. Closed with nothing chosen, the menu is pointed out once more, then that item is left
  alone.
- **Nothing is lost under it.** A toast it comes over keeps its time until it can be read. If the tour can't load or fails,
  the app goes on without it, and what it has shown stays as it was.
- **Mosa, a cat, stands between the card and what's lit** and shows by what she does where to look. She comes up over an
  edge, does one thing in under five seconds, keeps still, and drops behind the edge as the person goes on. She never
  holds up a press, never speaks, and is hidden from screen readers. No two steps running have the same move. With
  reduced motion she's a held pose, and at the accessibility text sizes the words have her room.
- **Skip is always there** and asks first, saying what's missed. Escape and the browser's Back ask it too.
- **Settings, Tutorials, shows any of them again, or starts all three over, as often as somebody likes.** Each opens where it
  starts, setup's two pages, Today or planning a stretch, and begins at once. One shown again is kept in memory only: left
  part way, nothing of it comes back another day. Started over, they come in turn on that device, as for somebody new.
- **Looking round changes nothing.** Planning opened by a tutorial starts at its first step, a week's at the Inbox with Look
  back behind it, and keeps no step, no time and no automatic pick until the person changes something in it themselves. Until
  then going on from a stretch's practices keeps none of them as it is, and a practice nobody was asked about isn't passed by. A step with nothing to point at is passed over, once its page
  says it has drawn (`app/drawn.ts`): a slow page is waited for as long as it takes, with Skip in reach.
- **What comes in the middle changes nothing** (`e2e/tour/interrupted.spec.ts`). A key too many after a card presses no button:
  focus goes to a field or a heading. A card goes when its page does, or when something is opened over it from outside, and
  what was opened then has the cursor. Around the app puts each tab's first page over what was open
  there, and takes it off again at the end.
- **It's never shown to somebody who was here before it**, unless they ask: not on a second device, nor to somebody who
  signs in part way through setup.
- **Its colours are the app's** (`styles/tokens.css`), so it goes with whichever are chosen. Mosa's coat is her own
  (`tour/tokens.css`).

## Words

One verb per meaning, on every screen, platform and kind of record: on buttons, menus and swipes, and in their toasts
and screen-reader names. A state word is what a thing is called once the verb has run, on pills, meta lines and lists.

| Meaning | Verb | State word | Toast | For |
| --- | --- | --- | --- | --- |
| Finish it | **Mark done** | Done | Marked {name} done. | a task, Inbox item, milestone or project |
| Reopen a milestone | **Mark not done** | | Marked {name} not done. | a milestone; a task reopens by unticking it, or by **Unmark done** in its popup, beside when it was done: Unmarked {name}; a project by **Unmark done** where Mark done was, or in its goal's Done |
| Give up on it, keep its history | **Drop** | Dropped | Dropped {name}. | a task, milestone, project, practice or goal |
| Set it aside until a date | **Not now** | Not now | {name}: not now. | a goal |
| Park it out of its live list, with a way back | **Later**, **Bring back** | Later | Moved {name} to Later. Brought back {name}. | a one off without a repeat, a task in a goal's backlog |
| Stop for a while | **Pause**, **Resume** | Paused | Paused {name}. | a project, practice or block |
| Bring it back | **Restore** | | Restored {name}. | a goal or project from Archived, a note from Recently deleted |
| Take it out of your plans and history | **Delete** | Deleted | Deleted {name}. | a task, goal, note (kept 30 days in Recently deleted), Inbox item, planning task, tag or account |
| Take it out of a place; it stays | **Remove from {place}** | | Removed {name} from {place}. | a block from the calendar, a task from this week or from its day, a milestone from this plan, a tag, an attachment, away dates |
| Put it somewhere else | **Move to…**, **Move here** | | Moved {name} to {where}. | a block to another time, a task to a day or another milestone |
| Clear days something has taken, and keep them clear | **Shift days** | Kept free | Moved {n} blocks. {n} unscheduled. | days of this week |
| Let a day kept free take work again | **Stop keeping {day} free** | | Stopped keeping {day} free. | a day kept free |
| Change when it's due | **Update date**, **Update end date** | | {name} now due {date}. {Project} now ends {date}. | a milestone, project or one off |
| Keep it in this week with no time | **Leave unscheduled** | Unscheduled | Left {name} unscheduled. | a task or practice being placed in planning |
| Come back to it after the others | **Place later** | | Moved {name} to the end of the list. | a task or practice being placed in planning |
| Not this time; it carries on | **Skip**, **Skip for now** | Skipped | Skipped {name} on {day}. | a day of a repeating task, a practice or aim this week, a step, a prompt |
| Yes, still wanted | **Keep** | | Kept {name}. | an untouched task with no project |
| Put it in this week | **Add to this week** | | Added {name} to this week, {time}. | a task |
| Leave without saving | **Cancel** | | | forms and questions |
| Leave a view | **Close**, an × in its corner | | | popups, sheets and editors |
| End a planning flow | **Finish** | | | the last step of planning a week or a stretch, only |

- **A question's Cancel, or Back, comes first and its Yes last,** as Delete's do.
- **Delete asks first, everywhere; Drop doesn't.** Delete asks Delete {name}? with Cancel, which has focus, and Yes, delete
  (`DeleteQuestion`), and has Undo in its toast after. Drop runs at once, with Undo in its toast. A project is the
  exception, since closing it closes its open tasks too. With no open tasks, Mark done runs at once, as a task's does, and
  Drop asks in place, as in Drop Kitchen renovation? with Cancel and Yes, drop.
  With open tasks both open one dialog, Mark Kitchen renovation done? over 4 open tasks, 5h, where All 4 tasks or each
  task's row sets where it goes, from a list with Mark done first and Delete last, both in sight as the places between
  them scroll, and Yes with a task still on Choose asks Where do these 2 tasks go? with Back and Drop 2
  tasks. Its toast says what each went to, verbs first: Marked Kitchen renovation done. Moved 2 tasks, marked 1 done,
  deleted 1.
- **Done is the only word for finished.** Finished, Completed and Met never appear. A project's last checkpoint is
  Project end. Done is never a button that only closes. Mark done is a plain button; only Drop, Delete and what erases
  the plan from a device, as signing out can, are drawn as destructive, in red. Reset, Disconnect and Remove aren't: their
  question's Yes is the primary button.
- **Unscheduled is what this week has with no time:** picked for it, missed since it was planned, or until it's planned,
  left from the last. Work passed over when the week was planned isn't in it: Pick tasks' Needs a new time, One offs or
  its project has it.
- **A button names the kind of record only where kinds sit together,** as in planning: Mark project done, Drop
  milestone.
- **A toast says what happened,** with the past-tense verb first where one fits: Deleted Renew passport.
- **A screen-reader name starts with the button's words,** then says what it acts on: Mark project done: Kitchen
  renovation. Saying the button's words then presses it, with Voice Control too.
- **Apple's own surfaces take Apple's title case,** with short words lower case and no ellipsis: Undo Remove from
  Calendar, Restart to Update, Not Now. That's the Mac's menu bar, dialogs and right-click menus, the iPad's menus and
  iOS's alerts.
- **A project's Mark done is beside its status,** on its page and where it's open in place, and first in its popup. The
  popup is the task popup's frame (`PopupShell`), opened by the project's name on its page or the pen in place: Mark
  done, Pause and Drop, then its goal, dates and weekly aim. Milestones, tasks and notes are on its page alone.
- **Drop practice is in the practice's popup,** never in a session's menu, where it could read as skipping today.
- **A block's answers are answers, not verbs:** Done, Partly and Not done for work; Did it, Some and Skipped for a
  practice.

## Do and don't

- **Do** take every colour, size, space, radius, shadow, layer and duration from a token. **Don't** type a raw value
  outside `tokens.css`.
- **Do** use the shared components for buttons, icons, ticks and blocks. **Don't** build a button from the `btn` class,
  draw an icon with a character, or show the system's checkbox.
- **Do** give each view one filled button. **Don't** fill a second one to make it stand out; make it secondary.
- **Do** say a state with a shape, an icon and a word. **Don't** say it with colour alone, and don't strike anything
  but Done.
- **Do** give a heading that stays pinned as a list scrolls an opaque ground, a wash going over the card's own colour.
  **Don't** let what's under it show through.
- **Do** let a list's second column, or a row's buttons, go underneath when a window is too narrow for both. **Don't**
  squeeze a row's name into what's left.
- **Do** let a choice wrap in its select on phone when it's longer than the field, and selects that share a line go
  under one another when they don't fit it. **Don't** cut it off.
- **Do** keep a line still as something shows in it for a moment, by giving that a place that's already there.
- **Do** hold the place of what's still being read, so what's under it stays put as it comes in: a row by one drawn
  unseen at its height, and a card whose height follows what it lists, such as Today's Unscheduled and its row to plan a
  stretch, at the height it had last time on this device (`useHeldPlace`). **Don't** hold back what's already read.
- **Do** add a new component to this page and the reference page in the same change. **Don't** add a token for one
  screen: change the design, here, or use what's there.

## The checks

`npm test` in `frontend` runs them, and CI fails a pull request that breaks one:

- `styles/tokens.test.ts`: the 27 roles, the 16 tag colours and the derived colours in both themes, every contrast
  pair (a tag's name at 6.5:1 on its fill), the budget
  (seven text styles at two weights, eight spacing steps, four radii plus the pill and circle, three shadows, six
  layers and three durations), and that nothing uses a custom property tokens.css doesn't define.
- `styles/designRules.test.ts`: no raw colour, size, spacing, radius, shadow, layer or duration outside `tokens.css`;
  no tag colour read outside `components/ds/tags.css`; the accent's tint only on a value picked, and no fill under the
  pointer in a list of places (States);
  no text glyph used as an icon; no button built by hand from the `btn` class outside `components/ds`; no delete in a file
  that doesn't ask with `DeleteQuestion`; no red button or menu choice but Drop, Delete and erasing a device; no plain
  `type="checkbox"` outside the parts that draw a tick (a switch is drawn as one); no `--dur-*`
  token read in code outside `app/motion.ts`; no `:has()` that reads how a page is shown, `aria-hidden` or `data-leave`,
  which slows every change of screen, nor one that ends in `*` or `:first-child` further down, which works out the whole
  page's styles again whenever anything is added. A failure names
  the file, the line and the declaration. What it allows, and why:
  - a 1px nudge in spacing, which overlaps a neighbour's border rather than spacing anything;
  - a step within a layer, `calc(var(--z-raised) + 1)`, to lift one thing over its neighbour;
  - a shadow with no blur, which is a shape (a ring, an edge, a cover, a hover's overlay) rather than elevation, in a
    token colour;
  - a looping animation, such as the spinner, which has a period rather than a duration;
  - a size between two text styles that follows the window, such as the clock's `clamp()`.
  It also keeps motion to one way: a section's height opening (`grid-template-rows`), rows arriving in a list, the
  pages sliding in and out and Process's cards are set only in `styles/motion.css`, where a slide's distance multiplies
  by `--motion-distance` and each thing that moves is named again in the `prefers-reduced-motion` block, so nothing
  there moves with reduced motion.
- `styles/verbs.test.ts`: the words above. No retired verb (such as Finish outside planning, Completed, Met,
  Cancelled, Discontinue, Archive, Take off or Move date) in any text, label, screen-reader name, title or toast in
  the web app, the Mac app's menus or the iPhone's widgets, and every control's screen-reader name starts with the words
  it shows. A failure names the file, the line and the words. Its known list holds what the app said when the glossary
  was approved, and only ever shrinks.
- `e2e/reference.spec.ts`: the reference page's screenshots, in both themes at both sizes.
- `styles/widgetTokens.test.ts`: the iPhone widgets' copy of the roles they draw with
  (`frontend/ios/App/MultiscaleWidgets/Sources/WidgetUI/Tokens.swift`) and of the font, which a widget can't read from
  CSS, against `tokens.css` and the web app's own font files. Change a role here and the widgets' copy in the same PR.
