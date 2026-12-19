# Design system

Multiscale is opened many times a day for a two-second glance, mostly in dark mode on a desktop, and on an iPhone in
between. This page is the design every screen draws from: the principles, the tokens in
[`tokens.css`](../frontend/src/ui/styles/tokens.css), the calendar block's states, the icons, the shared components and the words.
Tokens and components change here first, in the same pull request as the code.

## Principles

1. **Now, then next, then the rest.** The strongest contrast on a screen goes to what's happening now and the one
   thing to do next. The past recedes, and detail waits behind a tap.
2. **One loud thing per view.** A surface has at most one filled button. Secondary actions are outlined at 3:1 so they
   still read as buttons; tertiary actions are text. Two filled buttons never compete in one card or sheet.
3. **Colour says what kind; shape, icon and word say what state.** Hue is kept for the kind of work: blue projects,
   teal practices, purple one offs, and orange for the block being placed; and for tags, inside their pills. Done,
   Partly, Not done, gone by and in progress are carried by fill, outline, strike, icon and a word, so they survive
   colour blindness, dark mode and greyscale.
4. **The same thing looks the same everywhere.** A component has one design, changed per layout only where the
   platform needs it: a bottom sheet on phone and a dialog on desktop, 44pt targets on phone, hover on desktop.
5. **Calm by subtraction.** Few greys, few sizes, few lines. Hairlines and space separate things before boxes do, and
   nothing moves unless it explains a change.

## Colour

Twenty-seven roles, with the same names in light and dark. A role is a job, not a shade: pick by what the thing is,
never by how it looks, and never add a colour for one screen.

| Role | Light | Dark | For |
| --- | --- | --- | --- |
| `--ground` | `#efefea` | `#0d0e10` | The page. Page titles and section labels sit on it. |
| `--card` | `#fff` | `#1d1f22` | Section cards and list groups. |
| `--raised` | `#fff` | `#2a2c30` | Dialogs, sheets, popovers and the tab bar. In dark, a step above the card. |
| `--ink` | `#1e2126` | `#e4e5e1` | Main text, and the toast's surface. |
| `--ink-2` | `#3d424a` | `#c3c6c9` | Secondary text and icons. |
| `--ink-3` | `#5e646e` | `#9ea3aa` | Meta text, hour labels and chevrons. |
| `--line` | `#85877f` | `#787d84` | Control boundaries at 3:1: fields, checkboxes, outlined buttons, the slider's track. |
| `--accent` | `#1f5f8b` | `#72b3e3` | The one filled button. |
| `--on-accent` | `#fff` | `#1d1f22` | Text and icons on the accent. |
| `--accent-text` | `#1f5f8b` | `#72b3e3` | Links, quiet buttons and selected labels. |
| `--accent-tint` | `#e8f0f6` | `#1b2d3c` | A selected pill, a toggle that's on, the chosen answer. |
| `--focus` | `#1f5f8b` | `#72b3e3` | The focus ring. |
| `--project`, `--practice`, `--oneoff` | | | A kind's edge, dot and solid fill. |
| `--project-tint`, `--practice-tint`, `--oneoff-tint` | | | A kind's block fill. |
| `--project-ink`, `--practice-ink`, `--oneoff-ink` | | | Text on a kind's tint. |
| `--on-kind` | `#fff` | `#1d1f22` | Text on a solid kind fill. |
| `--placing` | `#c2410c` | `#f5944d` | The block being placed, whatever its kind. |
| `--danger` | `#b3261e` | `#f08a80` | Overdue, Past end date, Delete. |
| `--warn` | `#8a5300` | `#e0a040` | Behind, No tasks. Never Not done. |
| `--ok` | `#1e6b3e` | `#6fcf97` | On track; the tick of the clear check. |
| `--ink-action` | `#bfe0f5` | `#1f5f8b` | Undo, and the focus ring, on the toast. |

**Tag colours** are eight more pairs of roles, an ink and the fill under it, for TagPill and nothing else: a tag's
colour is only ever inside its pill, so it never stands in for a kind or a state. A tag takes one from its name
(`tagColour`), or the one picked in Settings › Tags (`colourOf`). The pill's edge is its ink at 30%, mixed in
`tags.css`, which is the only stylesheet that reads these (`designRules.test.ts` checks). Every name passes 6.5:1 on
its fill, and the focus ring 3:1.

| Colour | `--tag-<colour>` light | `-fill` light | Dark | `-fill` dark |
| --- | --- | --- | --- | --- |
| Red | `#862726` | `#feddda` | `#ffc8c3` | `#572f2c` |
| Orange | `#803100` | `#ffded0` | `#fecab3` | `#563120` |
| Yellow | `#614900` | `#f3e5c5` | `#efd596` | `#493a11` |
| Green | `#005d28` | `#d2efd7` | `#b0e8ba` | `#23452b` |
| Teal | `#005959` | `#c5f0ef` | `#91eae9` | `#014545` |
| Blue | `#004f8b` | `#d4e9ff` | `#badbff` | `#223e5a` |
| Purple | `#593888` | `#eae1fe` | `#deceff` | `#413457` |
| Pink | `#7e2757` | `#ffdbea` | `#ffc4de` | `#532e40` |

**Derived colours** are made from the roles and never chosen on their own; `tokens.test.ts` checks each against its
recipe. Most are a colour at a strength, written as eight hex digits, so they read the same on any surface.

| Token | Recipe | For |
| --- | --- | --- |
| `--hairline` | ink at 11% | Dividers, card outlines, grid lines. |
| `--wash` | ink at 7% | Quiet fills and hover; done blocks; tracks. |
| `--pressed` | ink at 13% | A pressed control; the second stripe of another calendar's event. |
| `--accent-hover` | the accent with 18% ink | A hovered primary. |
| `--danger-tint`, `--warn-tint`, `--ok-tint` | the tone at 14% | Status pills. |
| `--placing-tint` | placing at 16% | The block being placed. |

**Contrast** is computed from the tokens in both themes by `tokens.test.ts`: text at 4.5:1 on what it sits on, and
icons that carry meaning, focus rings, control boundaries, kind edges, bars and meters at 3:1. A new pairing goes into
its list in the same change.

## Type

One family, Instrument Sans, self-hosted. Seven text styles at two weights, 400 (`--fw-regular`) and 600
(`--fw-strong`). Each style is a size and a line height: `--fs-<style>` and `--lh-<style>`.

| Style | Desktop | Phone | Apple text style | For |
| --- | --- | --- | --- | --- |
| Display | 40 / 44 | Title + 12 / + 4 | Scales with the others | The clock and free-time totals, with tabular numerals. |
| Title | 24 / 30 | 28 / 34 | Title 1 | Page titles. |
| Heading | 17 / 24 | Body's | Headline | Card titles, the Now card's title. |
| Body | 15 / 22 | 17 / 24 | Body | Rows and descriptions. |
| Label | 14 / 20 | 16 / 22 | Callout | Buttons, chips and fields. |
| Meta | 13 / 18 | 15 / 20 | Subheadline | Times, estimates and meta lines. |
| Caption | 12 / 16 | 12 / 16 | Caption 1 | Eyebrows, hour labels and keycaps. Nothing is smaller. |

Phone sizes are set under `[data-layout='phone']`. In the iPhone app they're in points that follow the phone's text-size
setting: the root takes Body's size from the phone (`font: -apple-system-body`, 17pt at the default setting) and every
style keeps its ratio to it, so at the default each matches its Apple text style. Layouts must survive text at 200%.
Bars of fixed columns, the tab bar and the days of Today's week strip, take Caption only as far as its size at 23pt
Body, the largest of the usual sizes, as iOS's own bars do; past it their words would run into each other. Each of their
controls' names says its words in full.

On phone, Title follows Apple's Title 1 curve rather than Body's ratio: `min(17pt + 11px, 13.6pt + 15.6px)`, so 28 at the
default, 34 at 23pt Body and 58 at the largest accessibility size, each within a point of iOS's own. Display is Title plus
12, and Heading is Body's size at the strong weight, so a heading never outgrows the title over it.

Desktop has its own Text size, in Settings › Appearance: Default, Large (about 1.35 times) and Larger (about 1.65), in
whole pixels, kept on the device under `multiscale.textsize` and applied before the first paint (`public/appearance.js`).
Bars of fixed columns keep Caption at 16px under either. Larger takes the large-text layout below. The Mac app picks
phone or desktop by its window's width in CSS pixels, so zooming it in reflows it rather than overflowing.

**The large-text layout.** At an accessibility size on phone (`useLargeText`), or Larger on desktop, the shell marks the
root `data-text="large"` and `styles/largetext.css` takes over: button rows stack full width with the primary first
(`ActionBar` puts it first in the DOM too, so focus order matches), a row's trailing column drops under its words, sticky
heads and headings scroll with the page so they never take the screen, Segmented stacks, and a sheet opens full height.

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
- **Sizes:** `--meter-h` (12px desktop, 8px phone: every meter's bar), `--toast-h` (the toast's height plus its
  margin while one shows, set by `Toast`, for a scroller's bottom padding), `--tap` (44px, every phone target and
  desktop primary), `--tap-compact` (36px, desktop only), icons at
  `--icon-sm` (16px), `--icon-md` (20px) and `--icon-lg` (24px) on one stroke, `--icon-stroke` (1.75), and `--mark`
  (64pt, growing with the text up to 96px: the clear check).
- **Layers, lowest first:** `--z-raised` (a lift within a component), `--z-sticky`, `--z-nav`, `--z-overlay` (scrims
  and sheets), `--z-dialog`, `--z-toast`.
- **Motion:** `--dur-fast` (120ms: hover and press), `--dur-medium` (200ms: things that appear), `--dur-slow` (250ms:
  sheets), on one curve, `--ease`. With `prefers-reduced-motion`, fades only. The exceptions follow a finger:
  swiping from day to day settles by a spring from the finger's speed, with the values in `swipePhysics.ts`, and with
  `prefers-reduced-motion` the day changes as the finger lifts. Every layer's slide in or out (sheet, task popup,
  Missed, Search, menu, toast) is multiplied by `--motion-distance`, 1 by default and 0 with reduced motion, so it fades
  in place. The spinner keeps turning with reduced motion, slower, at 1.6s a turn. A swipe that carries the day into the week beside slides
  the phone's week strip there in `--dur-slow` as the day passes halfway; with `prefers-reduced-motion` it switches. A
  phone sheet dragged down by its grabber follows the finger too, and the scrim lightens as it goes, each on a layer of
  its own so a move paints nothing. Let go past 80px, or flicked down from 16px, it carries on out of sight and closes;
  let go short of that, or while pushing it back up, it springs back. Both go on the day swipe's spring from the
  finger's speed. With `prefers-reduced-motion` it closes or settles as the finger lifts (`dragToClose.ts`).

## Focus

One 2px ring in `--focus` at a 2px offset on everything focusable, at 3:1 against both the control and what's behind
it. On ink surfaces such as the toast, and the held Undo lines in planning, it's `--ink-action`; inside a container that
clips, it's inset (`outline-offset: -2px`).

**Disabled and Increase Contrast.** A disabled control keeps its place in the Tab order and says why when pressed where
it can: `Button` sets `aria-disabled`, never the attribute, and ignores the press. It draws in `--disabled-ink` with a
`--disabled-edge` border and no fill, the same values as `--ink-3` and `--hairline`. With `prefers-contrast: more`,
`--ink-3` takes `--ink-2`'s value and `--hairline` takes `--line`'s, and quiet and chrome buttons gain an outline, as
they do with the iPhone's Button Shapes (`data-button-shapes` on the root). Placeholders are `--ink-3` at full opacity;
a field with `aria-invalid` takes a 2px `--danger` edge.

## Layers

A sheet, dialog or popup is a layer. `useDialogFocus` opens one through `components/layers.ts`, which marks it with
`data-layer` (the newest is the top) and sets `inert` on everything between it and the screen's root except its own
scrim and any live region (`data-live`), then lifts only what it set as the layer closes, before focus goes back. No
layer sets `aria-modal`, which VoiceOver doesn't keep to, and nothing else sets `inert`. Esc and Tab belong to the top
layer: `ownsKey` lets a layer inside another, such as a popover in a sheet, take them first. Popovers and listboxes
aren't layers.

**`Sheet`** draws its own head when given `title`: a sticky bar with the heading and a chrome × named Close (or the word
Close, with `CLOSE_AS = 'word'`), a hairline under it once its body scrolls. On phone a grabber sits above it, dragged
down to close. `footer` docks its actions at the bottom, sticky, over a raised background; `tall` opens it at 86% of the
screen. With `dirty`, closing says "Your changes aren't saved." in its footer instead, and a second close goes. Its
scrim is hidden from screen readers: Close is the head's button. A sheet opened from a sheet sits over the first's
scrim. Toasts over a sheet dock above its footer.

## Calendar blocks

One block for every calendar, phone and desktop. The kind sets the colour; the state sets the shape, the icon and the
word. Answer badges are round, in ink rather than the kind's colour: 16px on Today and Week, 12px on a 15-minute block.

| State | Looks like |
| --- | --- |
| Planned | The kind's tint, with its edge on the leading side: solid for a project, double for a practice, dotted for a one off. |
| In progress | A 2px ink frame, a live dot and the word Now, on every kind. Never the project blue. |
| Done | The fill drops to the card with a hairline, the title is struck through, and a filled tick badge. |
| Partly | Half filled with the kind's tint, showing how much got done, a half-circle badge and the word Partly. |
| Not done | The card with a hairline, a cross-in-a-ring badge and the words Not done. Never struck, never amber. |
| Gone by, no answer yet | A dashed outline and a dashed-ring badge. |
| Being placed | The placing tint with a 2px placing frame, lifted with `--shadow-2`. |
| Can change, in planning's Schedule step or moved by hand | Its state's look, with the `drag` grip before its title and a bar in its bottom right corner, in the block's ink, shown rather than explained. On phone the bar is the 44pt handle in that corner. On desktop × sits in the top corner and takes a press 24px across; with a pointer that hovers, × and the bar show while it's on the block, and the grip always. Under two lines tall, or too narrow for the grip and a word of its title, it drops the grip, and on desktop the bar. A press darkens it with `--pressed` over the 400ms hold, then it lifts. Once the first of them is in full view as editing starts, it lifts and settles once: the first three times on a device, and never after a block has been held. With reduced motion nothing moves and "Hold and drag" is said instead. A block gone by shows none of this. |
| Drop target | A 2px dashed accent outline over a faint accent wash. |
| Suggested | No fill, a dashed outline in the kind's colour. |
| Planning | A wash with an ink-3 edge. |
| Inbox, not yet sorted | Planning's wash with a dashed ink-3 edge, the inbox icon and the word Inbox. Once Process files it, it takes its kind's look. |
| Time range (`RangeRail`) | Not a block, since it holds no time: a rail along the lane's trailing edge across its hours, in the kind's colour and edge style (solid, dotted or dashed), and at its top, with no box, the check circle, the name, the clock and the hours. Blocks across it keep clear of the rail; where a block shares the row's time, the row keeps to the rail's side. Missed, the rail takes the line colour and the row shows the dashed-ring badge and the red Overdue pill. On Week's narrow columns the row is the circle and as much of the name as fits, the full name on hover and focus. |
| Another calendar's event | Grey stripes with a line-coloured edge. |
| Another calendar's event that has ended, in the phone's list | The card, keeping its line-coloured edge, since no current-time line passes it there. |
| Information only | No fill, a dashed line-coloured outline. |
| Free time, in the phone's list | Information only's dashed outline, with a plus at the end: a tap adds a task in that time. |
| Now, in the phone's list, with nothing under way | The current-time line, with its dot, along the top of its row and the word Now in bold ink; free time from now in free time's look, which adds a task from the next quarter hour. During an event, no outline, and the words Busy until. |
| Selected, on the phone's Today | Its state's look, raised out of its lane as a card: over both lane edges and its own hour labels, a little taller each way, on the card's radius with `--shadow-3`, and what it can do now on it. It grows from the lane in `--dur-medium` on `--ease`, at once with reduced motion. |

Only Done is ever struck through. The current-time line passes behind blocks, with only its dot in front.

## Icons

One SVG set on a 24px grid, stroked in `currentColor` at `--icon-stroke` with round caps and joins, drawn at 16, 20 or
24px in a fixed slot so icons line up with each other and with text. Filled only where a state needs it: the selected
tab, the live dot, the Done badge. No text glyph is ever an icon: not ›, ‹, ▾, ▸, ✓, ×, ✕, •, ★, –, ⋯, ⠿, −, ↵, ↩ or
↻, not a + typed before a button's words, and not a + or - as a button's whole label. A keycap draws Return as the
`return` icon (`keyFace`). An icon-only button is named in full for screen readers. Beside text, `size="text"` draws an
icon at the text's size, never under 16px, so it grows with Dynamic Type.

A project's mark is the filled `--project` dot Process picks a project by: `<span className="projmark" aria-hidden="true" />`
inline before the name, wherever a project's own row sits among tasks and milestones, as in planning.

## Components

The shared components live in `frontend/src/ui/components/ds`. Use them rather than building the same thing again.

- **`Icon`**: `<Icon name="chevron-right" size={16} />`, at 16, 20 (the default) or 24. The set: the answers (`done`,
  `partly`, `not-done`, `no-answer`), `chevron-left`, `chevron-right`, `chevron-down`, `chevron-up`, `pen`, `plus`,
  `minus`, `close`, `bin`, `link`, `photo`, `calendar`, `warning`, `search`, `info`, `notes`, `tag`, `zoom-in`,
  `zoom-out`, `star`, `clock`, `undo`, `drag`, `return`, `bold`, `italic`, `list`, `pause`, `play`, the tabs (`today`,
  `week`, `inbox`, `goals`, `more`) and `live`.
  Hidden from screen readers; the control around it carries the name.
- **`Button`**: `<Button variant="primary">Save</Button>`. Variants: `primary` (the one filled button in a view),
  `secondary` (the default, outlined at 3:1), `quiet` (text, flush with the text above it at every size), `destructive` (outlined, or `filled` when it's the
  confirming choice), `icon` (only an icon, named in full by `label`), `chrome` (an icon button in a head or bar, with
  no edge or fill until Button Shapes or more contrast asks for one) and `link` (an underlined action inside a line of
  text; a text action on its own line is `quiet`, or compact `secondary`). `busy` shows a spinner before the words,
  sets `aria-busy` and ignores a second press; `disabled` sets `aria-disabled` and ignores the press, so the button
  keeps its focus. `keys="return"` or `"esc"` draws the key inside its end on desktop and names it by
  `aria-keyshortcuts`. One `primary` per view: `expectOnePrimary()` in `app/testing.tsx` checks it in a test. `size="compact"` is 36px on desktop and changes nothing on phone, where every button is 44pt. `icon` and
  `iconEnd` put an icon before or after the label. Without a `type` it behaves as a plain `<button>`, so one in a form
  submits it. `pills` is a quiet button that holds pills, outlined at 3:1 to show they're chosen, as the tag filter's
  is when on: the look only, so it says nothing to a screen reader. A list row's equal choices on phone, as on Pick and
  Plan today, take Meta text with sides at `--space-2`, so three fit to a line.
- **The calendar block**: `blockClass(kind, state, { short })` gives a block its look and `<BlockMarks state short look />`
  draws its answer badge, or the live dot and Now, after the inbox icon on an Inbox item's block; `blockState()` reads the state from a block's answer and time. Each
  calendar keeps its own element and geometry. Wrap the title in `.blktitle`, which is what Done strikes through.
- **`AnswerBadge`**: `<AnswerBadge answer="done" small />`, the round badge on its own, for anywhere else an answer
  shows.
- **`DoneCheck`**: the clear check, a ring and a tick at `--mark`, larger than the icon sizes. Green on the Inbox clear
  card; `<DoneCheck quiet />`, with the ring in `--ink-3`, where it stays on the page, as on the empty Inbox, which the
  card lands on and fades onto. Hidden from screen readers; the words beside it say it.
- **`Chip`**: a toggle, such as a day or a filter: `<Chip pressed={on} onClick={...}>Mon</Chip>`.
- **`Switch`**: an on-off setting, such as Add to this week: `<Switch checked={on} onChange={setOn} label="Add to this
  week" />`. Its name stays the same; on or off says the rest.
- **`WeekPills`**: Add to a week: "Add to", then two toggle pills, This week and Next week. `<WeekPills value={week}
  onChange={setWeek} keys={{ this: 'Alt+W', next: 'Alt+N' }} />`, with `value` `'this'`, `'next'` or `null`. In the tag
  pill's geometry, sides at 0.9 of the text size and 0.15 above and below, with the 3:1 control line for an edge; the
  one on takes Chip's chosen look, the accent's tint, an accent edge and strong text, and each keeps the width of its
  strong text, so choosing one moves nothing. At most one is on, and tapping the one on turns it off. Each is named in
  full, "Add to next week", since iPhone's VoiceOver doesn't read a group's name; the "Add to" shown isn't read. Its tap
  area reaches past its edge, 36px tall on desktop and 44pt on phone, and the pills wrap under the words at large text.
  In Pick the weeks go by their dates, `names={['Nov 16 to 22', 'Nov 23 to 29']}`, named "Add to Nov 23 to 29". Process
  inside planning names them This week and Next week where they are those and passes `dates`, so each says its dates
  after its name, "Add to next week, Nov 16 to 22";
  in a form whose labels sit above their fields, `className="stacked"` puts "Add to" above the pills in the label style.
  It's the one way to choose a week: where nothing around it handles keys, as in planning, `letterKeys` lets W and N
  toggle the pills while one has focus.
- **`Segmented`**: two to four choices of one thing, such as Calendar and List: a `radiogroup` of radios, with arrows,
  Home and End moving the choice and the focus together. Unchosen options are plain text in `--ink-2`; the chosen one
  takes Chip's chosen look. `stacked`, and every Segmented in the large-text layout, lists the options one under the
  other on the card. On phone each option is at least 44pt across. `wide` makes it as wide as the fields around it, its
  choices sharing the width.
- **A task's day and time** (`TimeFields`, with `.whenfield`, `.whenline` and `.whenadd` in `shell.css`): one section in
  Capture, the task popup and One offs' add form. Day, then Add time or Time, then Deadline. Each label sits above its
  fields, or in desktop's Capture in the column Time estimate's label is in, every control starting at one edge. A field
  and its Clear button share a line and a height, the button at the line's end, so Clear day sits over Clear time; at
  the larger text sizes each field takes the whole width and the Clear button a line of its own at the end, Day's and
  Time's together. Add day, Add end date, Add time and Add end time are quiet buttons under what they add to. Time is
  "Time", and a `wide` `Segmented` chooses Time range or Set time. A set time is one time, Starts at, labelled over it,
  until Add end time (once there's a start) shows Ends at beside it, also labelled; a range is two times either side of
  "to". Ends at is never kept: it's the start and the Time estimate together, and typing an end sets the estimate. Its
  label says the length too, "Ends at · 1h", since the estimate's slider may be off screen; an Ends at emptied goes back
  to Add end time, the estimate as it was. Add tag lines up with them, its plus as big and growing with the text alike.
  Capture shows no Deadline with a time, since its start places a block; the popup and the form keep it with a set
  time, which places itself only when that time is free. Capture's Add day and Add details are quiet buttons with a plus
  in its foot. Capture's Day shows its day in words (Today, Tomorrow, Thu Dec 17) and opens the platform's date picker;
  Clear day and Clear time are chrome buttons with no box.
- **Capture** (`screens/capture`): one filled button, Save, last in the foot, which keeps its disabled look until there's
  a name. No button holds a key: on desktop the keys sit in one quiet line under Cancel and Save, as Process's do. Its field says "Type a thought" and is named "Capture to {place}"; "Saves to {place}" shows once, in Meta
  `--ink-3` above the buttons, until Add details shows Send to. Send to is a `FieldButton` showing the place with its
  `KindMark`, opening the place picker under it on desktop and as a sheet on phone: the Inbox, One offs, each goal's
  backlog, then the projects, each with its open milestones under it. While something is typed a tap outside leaves
  Capture open; Cancel, Esc, the × and a drag down close it and let it go. Saving closes it at once, and the toast says
  "Saved to {place}." with the day and time when set, and Undo. The Mac panel and the iPhone
  share sheet say the same words beside a tick before they go, and the panel draws with copies of the tokens that
  `tokens.test.ts` keeps the same. The palette's frame is the 1px `--line` edge, not a kind's colour.
- **`TextField`**: a field with its label above in Label at the regular weight in `--ink-2`, and help and error text tied
  to it. The error leads with the warning icon.
- **`FieldButton`**: a field whose value is chosen elsewhere, such as a day or a time: its label above, then a button in
  the field's look showing the value with a chevron, named "Day Tomorrow" by `aria-labelledby` and opening a dialog by
  default. A native select never shows a value.
- **`Tooltip`**: words for an icon-only control or a mark, shown on hover and keyboard focus, kept while hovered, hidden
  by Esc without moving focus, and tied by `aria-describedby` unless `repeats` says the control's name already says it.
- **`ConfirmQuestion`**: a question in place, as Delete {name}? asks: an `alertdialog` named by the question, a line of
  what it costs, then Yes, {verb} (destructive filled, or `primary` for a question that loses nothing) and Cancel with
  Esc. Cancel takes the focus. `choice` adds a stacked Segmented above the buttons.
- **`Stepper`**: a value stepped by minus and plus icon buttons, named "Less: {row}" and "More: {row}", disabled at its
  ends, with the value said politely as it changes.
- **`FoldHeader`**: a fold's own button, its label and count, such as Done today 3, with a chevron that turns; named
  "Done today, 3", or "Done, 2: Make a starter" where a page holds several. The Done fold under a task list is
  `ShowCompleted`, built on it.
- **`Meter`**: how much of an aim is planned or done: a `meter` with its value said in words, over a bar `--meter-h`
  tall on the wash, its parts stacked in kind order (project, practice, one off) with a 2px gap in the surface's colour,
  or `bare` for a single fill.
- **`KindMark`** and **`CalendarKey`**: a kind's edge as a small mark beside its name, and the key that lists every
  kind's edge and, with `strip`, the day strip's free, planned, busy, unavailable, this task and suggested.
- **`ActionBar`**: a row of actions with its primary last, or first in the large-text layout, in the DOM as on screen.
- **`Pill`** tones: grey, red (with the warning icon), green, blue and `reason`, which says why something is shown
  (Overdue, Due Friday) in a quieter pill with no icon. `icon` adds one.
- **Sliders**: `EstimateSlider` sets a time estimate or an aim. Its value keeps the width of its none label, such as
  No estimate, whatever it reads, so the track keeps its length and place; on phone the label takes its words' room
  first, on one line at the usual sizes. Every `<input type="range">` takes one look from
  `shell.css`: a 6px `--line` track, filled with `--accent` up to a 24px handle. The browsers' own tracks fall under
  3:1. The hour slider in Settings draws its own two handles.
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
  tags: two pills, then "+3", with screen readers hearing one string, "tags: errands, calls".
- **`TagFills`**: the fill behind tag words in a text field, such as Capture's line and the searches. The field keeps
  its own letters, caret, selection, autocorrect and undo; a layer under it holds the same text, see-through, with each
  tag word's fill 2px past its letters. Both set word spacing to `--space-1`. Nothing is drawn while text is being
  composed. The caller says which words get a fill.
- **`TagField`**: an item's tags in the popups, Process and Capture's Add details, as removable `TagPill`s at Label
  size. With none, one Add tag line. On desktop, a combobox built like `SearchSelect`: matching tags with their counts,
  then New tag, the first lit; Enter adds the lit one, a comma or a space adds the word as typed, never the lit one;
  in the empty field Backspace or ← chooses the last pill and a second Backspace removes it. On phone, Add tag opens
  the Tags sheet, where a tap toggles a tag. It refuses an 11th tag, saying "10 tags is the most", and says each change
  politely, as "Added tag home, 3 tags".
- **`TagFilter`**: the one slot for the tag filter, after a screen's title on desktop and on its own row under it on
  phone. At rest a quiet Tags button, shown once there's a tag; with tags chosen the button holds their pills (two joined
  by or or and on desktop, then "or 2 more"; on phone the first, then "or 1 more"), then × Show all and the count, "3 of
  7" or "5 of 22 blocks". The button is one menu button, named "Tags, showing only #errands", with Alt+T. Its picker, a
  popover on desktop and the Tags sheet on phone, lists Search tags, Match (Any or All, once two are ticked), Show all,
  the tags here by count and then Elsewhere A to Z; a tick changes the screen at once. The count is also polite status
  text, which the screen's title points at with `aria-describedby`. `useTagFilter(tagList)` keeps the chosen tags on
  the device until Show all or the day changes, drops one no item has any more, and says so when none is left. Screens
  match rows with `matchesFilter`, leave the chosen tags out of rows with `tagsShown`, count "here" with
  `hereCounts`, and say an empty result with `nothingTagged("the Inbox", filter)`.
- **The plain day row** (`DayRow`, in `components/day`): a task on a day's list with no time, plain as To schedule's cards
  are: its kind's edge (solid for a project, dotted for a one off, dashed for an Inbox item), the check circle, the name,
  and a short meta line (an estimate, From Mon, Due Fri, a time range's hours by the clock, or the red Overdue pill with
  the warning icon). No tint, since a tint is for what holds time. Ticked, it keeps Done's look for a moment and fades.
  On Week's band it's a chip (`DayChip`): one line above its day, or across a run's days, with the edge, a 24px circle
  and the name, and Due on a deadline's day. Gone by, it takes a dashed outline as a missed block does. A band shows
  three rows at most, the third "N more", which opens the day's whole list.
- **`Pill`**, **`Sheet`** (a dialog on desktop, a bottom sheet on phone) and **`useToast`** were built before the folder
  and are exported from it.
- **`EstimateSlider`** (`components/EstimateSlider.tsx`), also built before the folder: every time estimate and aim,
  in 5-minute steps to 2h and coarser to 16h, all the way left for none. The value after it is a button named for the
  value and the slider, "5h, edit time estimate", in one column of fixed width: on desktop it looks like text, with a
  wash and a text cursor on hover; on phone it sits in a quiet capsule. It opens a field in its place, the same size,
  that takes "5h 20m", "5:20", "320m" or "1.5h"; a number on its own is hours under 10 and minutes from 10, or always
  hours with `kind="aim"`. Enter, Tab or a click away sets it, rounded to 5 minutes and up to 99h 55m (`max`), with the
  thumb at the end past 16h; Esc puts the old value back. Esc and Enter stop at the field, and focus goes back to the
  slider. Text that isn't a time gets a red edge and "Not a time" laid over the space below, so nothing moves. In the
  iPhone app the value opens the system's hours and minutes wheel instead, in a popover at the value
  (`DurationPickerPlugin.swift`, in the raised colour and accent): hours to 99 and minutes in fives, each stop setting
  the time as the slider does; a tap outside, VoiceOver's escape or Esc closes it and focus comes back to the value. An
  app installed before the wheel keeps the field.
- **`Menu`** (`components/Menu.tsx`), also built before the folder: what can be done to one thing, as a right-click
  opens. On desktop it hangs at a point in the popover look; the Mac app draws the same items as macOS's own menu
  (`nativeMenu`). A choice's `shortcut`, such as `"Alt+D"`, shows as a keycap at the item's end and in macOS's menu,
  where it's shown but never registered: the screen handles the key itself. It has no type-to-select and shows labels
  only, so a list to search or one with a second line per row is a `SearchList` in a `Popover` instead. It's drawn at
  a point over the page, so the reference page doesn't hold it; its component test does. On phone it's a bottom sheet
  of 44pt rows; on desktop it caps at the window's height and scrolls.

Everything is imported from `components/ds`. **The reference page** draws every component and every block state:
`npm run dev`, then `/reference.html?theme=dark&layout=phone` (or `light`, `desktop`). It's never shipped; the build's
only page is `index.html`. `e2e/reference.spec.ts` screenshots it in both themes at both sizes and CI compares the
screenshots, so a change to how anything looks shows in review. After a deliberate change, `scripts/reference-shots.sh`
redraws them on Linux, as CI runs; other systems skip the comparison.

## Words

One verb per meaning, on every screen, platform and kind of record: on buttons, menus and swipes, and in their toasts
and screen-reader names. A state word is what a thing is called once the verb has run, on pills, meta lines and lists.

| Meaning | Verb | State word | Toast | For |
| --- | --- | --- | --- | --- |
| Finish it | **Mark done** | Done | Marked {name} done. | a task, Inbox item, milestone or project |
| Reopen a milestone | **Mark not done** | | Marked {name} not done. | a milestone; a task reopens by unticking it |
| Give up on it, keep its history | **Drop** | Dropped | Dropped {name}. | a task, milestone, project, practice or goal |
| Set it aside until a date | **Not now** | Not now | {name}: not now. | a goal |
| Park it out of its live list, with a way back | **Later**, **Bring back** | Later | Moved {name} to Later. Brought back {name}. | a one off without a repeat, a task in a goal's backlog |
| Stop for a while | **Pause**, **Resume** | Paused | Paused {name}. | a project, practice or block |
| Bring it back | **Restore** | | Restored {name}. | a goal or project from Archived, a note from Recently deleted |
| Take it out of your plans and history | **Delete** | Deleted | Deleted {name}. | a task, goal, note (kept 30 days in Recently deleted), Inbox item, planning task, tag or account |
| Take it out of a place; it stays | **Remove from {place}** | | Removed {name} from {place}. | a block from the calendar, a task from this week, a milestone from this plan, a tag, an attachment, away dates |
| Put it somewhere else | **Move to…**, **Move here** | | Moved {name} to {where}. | a block to another time, a task to another milestone |
| Clear days something has taken, and keep them clear | **Shift days** | Kept free | Moved {n} blocks. {n} to schedule. | days of this week |
| Let a day kept free take work again | **Stop keeping {day} free** | | Stopped keeping {day} free. | a day kept free |
| Change when it's due | **Update date**, **Update end date** | | {name} due {date}. {Project} ends {date}. | a milestone, project or one off |
| Not this time; it carries on | **Skip**, **Skip for now** | Skipped | Skipped {name} on {day}. | a day of a repeating task, a practice or aim this week, a step, a prompt |
| Yes to Still want this? | **Keep** | | Kept {name}. | work that didn't get done in To schedule or Needs a new time, an untouched task with no project |
| Put it in this week | **Add to this week** | | Added {name} to this week, {time}. | a task |
| Leave without saving | **Cancel** | | | forms and questions |
| Leave a view | **Close** | | | popups, sheets and editors |
| End a planning flow | **Finish** | | | the last step of planning a week or a stretch, only |

- **Delete asks first; Drop doesn't.** Delete asks Delete {name}? with Yes, delete and Cancel. Drop runs at once, with
  Undo in its toast. A project is the exception, since closing it closes its open tasks too: Mark done and Drop both
  ask, and say the cost, as in Drop Kitchen renovation and its 2h left? with Yes, drop and Cancel.
- **Done is the only word for finished.** Finished, Completed and Met never appear. A project's last checkpoint is
  Project end. Done is never a button that only closes. Mark done is a plain button; only Drop and Delete are drawn as
  destructive.
- **No to Still want this? is Drop,** which keeps the task in history, as Drop does everywhere.
- **A button names the kind of record only where kinds sit together,** as in planning: Mark project done, Drop
  milestone.
- **A toast says what happened,** with the past-tense verb first where one fits: Deleted Renew passport.
- **A screen-reader name starts with the button's words,** then says what it acts on: Mark project done: Kitchen
  renovation. Saying the button's words then presses it, with Voice Control too.
- **Apple's own surfaces take Apple's title case,** with short words lower case and no ellipsis: Undo Remove from
  Calendar, Restart to Update, Not Now. That's the Mac's menu bar, dialogs and right-click menus, the iPad's menus and
  iOS's alerts.
- **Drop practice is in the practice's popup,** never in a session's menu, where it could read as skipping today.
- **A block's answers are answers, not verbs:** Done, Partly and Not done for work; Did it, Some and Skipped for a
  practice.

## Do and don't

- **Do** take every colour, size, space, radius, shadow, layer and duration from a token. **Don't** type a raw value
  outside `tokens.css`.
- **Do** use the shared components for buttons, icons and blocks. **Don't** build a button from the `btn` class or
  draw an icon with a character.
- **Do** give each view one filled button. **Don't** fill a second one to make it stand out; make it secondary.
- **Do** keep a control there at rest. **Don't** hide one until the pointer finds it.
- **Do** let long words break where they must (`overflow-wrap: break-word` with `min-width: 0`). **Don't** break them
  anywhere or hyphenate, except in addresses and pasted text.
- **Do** say a state with a shape, an icon and a word. **Don't** say it with colour alone, and don't strike anything
  but Done.
- **Do** add a new component to this page and the reference page in the same change. **Don't** add a token for one
  screen: change the design, here, or use what's there.

## The checks

`npm test` in `frontend` runs them, and CI fails a pull request that breaks one:

- `styles/tokens.test.ts`: the 27 roles, the 16 tag colours and the derived colours in both themes, every contrast
  pair (a tag's name at 6.5:1 on its fill; placeholders, the accent's text on its tint, chart and meter fills at 3:1
  against the wash and the card), the same pairs again under Increase Contrast, the disabled pair, Title 1's curve and
  the desktop text sizes, the budget
  (seven text styles at two weights, eight spacing steps, four radii plus the pill and circle, three shadows, six
  layers and three durations), and that nothing uses a custom property tokens.css doesn't define.
- `styles/designRules.test.ts`: no raw colour, size, spacing, radius, shadow, layer or duration outside `tokens.css`;
  no tag colour read outside `components/ds/tags.css`;
  no text glyph used as an icon; no button built by hand from the `btn` or `link` class outside `components/ds`; no
  `overflow-wrap: anywhere` outside addresses and descriptions, and no `hyphens: auto`; no sticky or fixed surface on a
  see-through background, other than the scrims and the cleared Inbox's veil; no control hidden until hovered; no
  layer's slide that ignores `--motion-distance`; no `aria-modal`, and no `inert` set outside the layer stack; no
  destructive Yes in the accent; and a spinner that turns no faster with reduced motion. A failure names the file, the
  line and the declaration. What it allows, and why:
  - a 1px nudge in spacing, which overlaps a neighbour's border rather than spacing anything;
  - a step within a layer, `calc(var(--z-raised) + 1)`, to lift one thing over its neighbour;
  - a shadow with no blur, which is a shape (a ring, an edge, a cover, a hover's overlay) rather than elevation, in a
    token colour;
  - a looping animation, such as the spinner, which has a period rather than a duration;
  - a size between two text styles that follows the window, such as the clock's `clamp()`.
- `styles/verbs.test.ts`: the words above. No retired verb (such as Finish outside planning, Completed, Met,
  Cancelled, Discontinue, Archive, Take off or Move date) in any text, label, screen-reader name, title or toast in
  the web app, the Mac app's menus or the iPhone's widgets, and every control's screen-reader name starts with the words
  it shows. A failure names the file, the line and the words. Its known list holds what the app said when the glossary
  was approved, and only ever shrinks.
- `e2e/reference.spec.ts`: the reference page's screenshots, in both themes at both sizes.
- `styles/widgetTokens.test.ts`: the iPhone widgets' copy of the roles they draw with
  (`frontend/ios/App/MultiscaleWidgets/Sources/WidgetUI/Tokens.swift`) and of the font, which a widget can't read from
  CSS, against `tokens.css` and the web app's own font files. Change a role here and the widgets' copy in the same PR.
