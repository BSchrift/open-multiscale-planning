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
| `--line` | `#85877f` | `#787d84` | Control boundaries at 3:1: fields, checkboxes, check circles, outlined buttons, the slider's track. |
| `--accent` | `#1f5f8b` | `#72b3e3` | The one filled button. |
| `--on-accent` | `#fff` | `#1d1f22` | Text and icons on the accent. |
| `--accent-text` | `#1f5f8b` | `#72b3e3` | Links, quiet buttons and selected labels. |
| `--accent-tint` | `#e8f0f6` | `#1b2d3c` | The chosen look, and nothing else (States). |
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
| `--wash` | ink at 7% | Its seven jobs, below. |
| `--pressed` | ink at 13% | A pressed control; the second stripe of another calendar's event. |
| `--accent-hover` | the accent with 18% ink | A hovered primary. |
| `--danger-tint`, `--warn-tint`, `--ok-tint` | the tone at 14% | Status pills. |
| `--placing-tint` | placing at 16% | The block being placed. |

**Contrast** is computed from the tokens in both themes by `tokens.test.ts`: text at 4.5:1 on what it sits on, and
icons that carry meaning, focus rings, control boundaries, kind edges, bars and meters at 3:1. A new pairing goes into
its list in the same change.

**Surfaces.** Ground, card, raised, and never a card inside a card. A card is `--card` on `--radius-card` with
`--shadow-1`. Everything that floats (popover, menu, tooltip, corner card, the phone's docked placing bar, sheet, dialog,
Capture, Search) is `--raised` with a 1px `--line` edge and no coloured ring. The toast is the one reverse surface: `--ink`
with `--card` words, its actions and × in `--ink-action`; a planning flow's held Undo line takes the same look.

**`--wash` has seven jobs:** a track; hover and press; a drop target; a calendar's neutral fills (planning and Inbox
blocks, another calendar's event, closed hours and days kept free, with their keys); the neutral pill; the current place;
and Plan's this-week column. It never holds rows.

**A kind's colour marks only work, and a project's or practice's own row:** a block's or row's edge, `KindMark`, a meter's
part, a project's timeline and its diamonds. Never a page title, a heading, a row in More, Settings or a frame.

## States

One look each, on every screen, never by colour alone.

| State | Looks like | Said by |
| --- | --- | --- |
| Chosen, a value being picked | `--accent-tint`, a 2px inset `--accent-text` edge, strong | `aria-pressed`, `aria-checked` or `aria-selected` |
| The current place: a tab, a step, the day on view, Schedule's current row, a week's column | `--wash`, `--ink`, strong; the others regular, with no fill on hover | `aria-current`, or `aria-selected` in a tablist |
| Today, on every day strip, picker and day heading | The date in `--card` on an `--ink` disc | `aria-current="date"`, on today only |
| Now | The Now card on `--card`; on a list, the now line's dot at the row's start edge, the title strong, no fill | The word Now |
| Disabled | No fill, a hairline, `--ink-3` words | `aria-disabled` |
| Busy | Its own look and words, with a spinner | `aria-busy`, and one sentence as a polite status |

A state never colours a title: it's the `Pill` after the name. Its word, tone and mark come from one table, `STATES` in
`Pill.tsx`, and an action's mark never stands for a state.

| Tone | States, with their mark |
| --- | --- |
| Red | Overdue, Past end date, Not synced: `warning` |
| Amber | Behind: `clock`. No tasks: `info`. Signed out, Partly synced: `warning` |
| Grey | Paused: `pause`. Done: `done`. Dropped: `dropped`. Not signed in, Offline: `info`. Not synced yet: `clock` |
| No mark | On track, Synced, Signed in (green); Not started, Deleted, Account deleted (grey) |

## Type

One family, Instrument Sans, self-hosted. Seven text styles at two weights, 400 (`--fw-regular`) and 600
(`--fw-strong`). Each style is a size and a line height: `--fs-<style>` and `--lh-<style>`.

| Style | Desktop | Phone | Apple text style | For |
| --- | --- | --- | --- | --- |
| Display | 40 / 44 | Title + 12 / + 4 | Scales with the others | The clock and free-time totals, with tabular numerals. |
| Title | 24 / 30 | 28 / 33.6 | Title 1 | Page titles, and the item's name in Process. |
| Heading | 17 / 24 | Body's | Headline | Card titles, inside their card; the Now card's title. |
| Body | 15 / 22 | 17 / 24 | Body | Rows and descriptions. |
| Label | 14 / 20 | 16 / 22 | Callout | Buttons, chips and fields. |
| Meta | 13 / 18 | 15 / 20 | Subheadline | Times, estimates and meta lines. |
| Caption | 12 / 16 | 12 / 16 | Caption 1 | Eyebrows, hour labels and keycaps. Nothing is smaller. |

Phone sizes are set under `[data-layout='phone']`. In the iPhone app they're in points that follow the phone's text-size
setting: the root takes Body's size from the phone (`font: -apple-system-body`, 17pt at the default setting) and every
style keeps its ratio to it, so at the default each matches its Apple text style. Layouts must survive text at 200%.
Bars of fixed columns, the tab bar, a flow's steps and the days of Today's week strip, take Caption only as far as its size at 23pt
Body, the largest of the usual sizes, as iOS's own bars do; past it their words would run into each other. Each of their
controls' names says its words in full.

On phone, Title follows Apple's Title 1 curve rather than Body's ratio: `min(17pt + 11px, 13.6pt + 15.6px)`, so 28 at the
default, 34 at 23pt Body and 58 at the largest accessibility size, each within a point of iOS's own. Display is Title plus
12, and Heading is Body's size at the strong weight, so a heading never outgrows the title over it.

Desktop has its own Text size, in Settings › Appearance, kept on the device under `multiscale.textsize` and applied before
the first paint (`public/appearance.js`). Body, Heading, Label, Meta and Caption grow by Body's ratio, and Title and Display
by Title 1's:

| Text size | Body | Heading | Label | Meta | Caption | Title | Display |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Default | 15 | 17 | 14 | 13 | 12 | 24 | 40 |
| Large | 19 | 22 | 18 | 16 | 15 | 26 | 43 |
| Larger | 23 | 26 | 21 | 20 | 18 | 29 | 49 |

Bars of fixed columns keep Caption at 16px under any of them. Larger takes the large-text layout below.

**Words are never cut short of their meaning.** Text wraps between words (`overflow-wrap: break-word` with
`min-width: 0`); only a web address or a pasted string breaks anywhere, and nothing is hyphenated. Only a name may be cut,
never a count, a date, a state or a chosen value, and a cut name is whole in its screen-reader name and tooltip.

**Icons grow with their words.** In a line of text an icon is `max(16px, 1em)` (`<Icon size="text">`), an `AnswerBadge` too,
and a check, radio or Switch is at least 20px and follows its label.

**The large-text layout.** At an accessibility size on phone (`useLargeText`), or Larger on desktop, the shell marks the
root `data-text="large"` and `styles/largetext.css` takes over: button rows stack full width with the primary first
(`ActionBar` puts it first in the DOM too, so focus order matches), a row's trailing column drops under its words, sticky
heads and headings scroll with the page so they never take the screen, Segmented stacks, choices in a grid go four to a
line then one, and a sheet opens full height. Only the tab bar and the one bar with the view's primary stay pinned.

## Large text and widths

Three widths, in CSS pixels, so zooming in reflows the app as a narrower window does: the phone layout at 640 and under; one
column from 641, with a second column's content under the lead card; and two columns from 1100. The main column is never
under 400px. Nothing scrolls sideways but a calendar, a table and a strip of their own, and at the default text size what's
pinned over a phone screen takes at most 210pt and, with the bars under it, at most half of it. `e2e/fit.spec.ts` checks
every screen at 720, 900 and 1100px, at Larger in a 1280 by 800 window and at the iPhone's largest text.

## Space, shape and depth

- **Spacing:** eight steps on a 4px grid, named by their multiple of 4: `--space-1` (4px), `-2` (8), `-3` (12), `-4`
  (16), `-6` (24), `-8` (32), `-12` (48), `-16` (64). A hairline nudge of 1px is the only raw value allowed. A page's
  sections sit `--space-6` apart on desktop and `--space-4` on phone, its head included, set by the page's column rather than
  by a section's margin. A card pads `--space-4`. In a card, sheet or popup, fields sit `--space-3` apart and a hairline
  splits groups.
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
  sheets), on one curve, `--ease`. A change of screen slides by the way it goes: in and back as a push and a pop, and from
  place to place sideways, by the order of places. It's never a crossfade, and with `prefers-reduced-motion` it's a cut.
  Anything else that moves, grows or scales, a transition, a keyframe or a script, sits inside
  `prefers-reduced-motion: no-preference`, so without motion there are fades only. The exceptions follow a finger:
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
`--ink-3` takes `--ink-2`'s value and `--hairline` takes `--line`'s, and quiet and icon buttons gain an outline, as
they do with the iPhone's Button Shapes (`data-button-shapes` on the root). Placeholders are `--ink-3` at full opacity;
a field with `aria-invalid` takes a 2px `--danger` edge, with what's wrong under it beside the warning icon. Save stays
live, and pressed goes to the first field that needs something.

**Focus never falls to the page.** A control that goes hands focus to the next row; a value's own buttons keep it at their
ends; a question opens on Cancel; and in a plain text field Enter presses the view's one filled button.

## Layers

A sheet, dialog or popup is a layer. `useDialogFocus` opens one through `components/layers.ts`, which marks it with
`data-layer` (the newest is the top) and sets `inert` on everything between it and the screen's root except its own
scrim and any live region (`data-live`), then lifts only what it set as the layer closes, before focus goes back. No
layer sets `aria-modal`, which VoiceOver doesn't keep to, and nothing else sets `inert`. Esc and Tab belong to the top
layer: `ownsKey` lets a layer inside another, such as a popover in a sheet, take them first. Popovers and listboxes
aren't layers.

**`Sheet`** draws its own head when given `title`: a sticky bar with the heading and an × named Close (or the word Close,
with `CLOSE_AS = 'word'`), a hairline under it once its body scrolls. On phone a grabber sits above it, dragged down to
close. `footer` docks its actions at the bottom, sticky, over a raised background; `tall` opens it at 86% of the screen. Its
scrim is hidden from screen readers: Close is the head's button. A layer is drawn over those open before it, its scrim between them.
On phone a toast over a sheet sits above the sheet's last buttons, pinned or not.

**Every layer closes the same ways:** Esc, its ×, a press outside it and a drag down. With changes unsaved (`dirty`) all of
them keep it open, say "Your changes aren't saved." over its buttons and put focus on Save; Cancel leaves without saving.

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

A project's or practice's own row, among tasks and milestones, leads with its `KindMark`.

## Components

The shared components live in `frontend/src/ui/components/ds`. Use them rather than building the same thing again.

- **`Icon`**: `<Icon name="chevron-right" size={16} />`, at 16, 20 (the default) or 24. The set: the answers (`done`,
  `partly`, `not-done`, `no-answer`), `chevron-left`, `chevron-right`, `chevron-down`, `chevron-up`, `pen`, `plus`,
  `minus`, `close`, `bin`, `link`, `photo`, `calendar`, `warning`, `search`, `info`, `notes`, `tag`, `dropped`, `zoom-in`,
  `zoom-out`, `star`, `clock`, `undo`, `drag`, `return`, `bold`, `italic`, `list`, `pause`, `play`, the tabs (`today`,
  `week`, `inbox`, `goals`, `more`) and `live`.
  `size="text"` grows with the words beside it. No two states or answers share a drawing. Hidden from screen readers; the
  control around it carries the name.
- **`Button`**: `<Button variant="primary">Save</Button>`. A button's look says its job:

  | Variant | Looks like | For |
  | --- | --- | --- |
  | `primary` | Filled in the accent | The one thing to do in a view |
  | `secondary`, the default | Outlined at 3:1 | An action that changes something |
  | `quiet` | Strong accent text | A press that changes the view or opens a field |
  | `destructive` | Outlined in `--danger`, or `filled` | Drop and Delete; filled for the Yes that confirms them |
  | `icon` | An icon with no outline, named by `label` | ×, ⋯, the arrows, zoom |
  | `link` | Underlined | An action inside a sentence |

  An icon alone that adds or changes something, such as a flow's Add, is `secondary` with an `icon`, a `label` and no words:
  square, and it keeps the outline. An icon alone shows its `label` as its tooltip. `busy` adds a spinner and `aria-busy` and
  ignores a second press, and never changes the words. `pending` is for a save that several buttons wait on: presses are
  ignored at once, and after 200ms the one pressed shows it's busy and the rest that they're off, so a quick save never
  flickers. `disabled` sets
  `aria-disabled`, so the button keeps its focus. `keys="return"` or `"esc"` draws the key inside its end on desktop and names
  it by `aria-keyshortcuts`. Buttons are `--tap` tall; `size="compact"` is 36px on desktop, for rows, toolbars and popovers
  with no primary, and changes nothing on phone. `icon` and `iconEnd` put an icon before or after the words. Without a `type`
  it behaves as a plain `<button>`, so one in a form submits it. `pills` is a quiet button that holds pills, outlined at 3:1
  to show they're chosen, as the tag filter's is when on. A list row's equal choices on phone, as on Pick and Plan today,
  take Meta text with sides at `--space-2`, so three fit to a line. One `primary` per view: `expectOnePrimary()` in
  `app/testing.tsx` checks it in a test.
- **`Keys`**: keys the line is about, such as Settings' capture shortcut and Process's All keys: shown as their glyphs, ⇧⌘Space,
  and read out in words, "Shift Command Space". A key drawn on a button (`Keycap`, `keys=`) is hidden from screen readers,
  which hear `aria-keyshortcuts`.
- **The calendar block**: `blockClass(kind, state, { short })` gives a block its look and `<BlockMarks state short look />`
  draws its answer badge, or the live dot and Now, after the inbox icon on an Inbox item's block; `blockState()` reads the state from a block's answer and time. Each
  calendar keeps its own element and geometry. Wrap the title in `.blktitle`, which is what Done strikes through.
- **`AnswerBadge`**: `<AnswerBadge answer="done" small />`, the round badge on its own, for anywhere else an answer
  shows.
- **`DoneCheck`**: the clear check, a ring and a tick at `--mark`, larger than the icon sizes. Green on the Inbox clear
  card; `<DoneCheck quiet />`, with the ring in `--ink-3`, where it stays on the page, as on the empty Inbox, which the
  card lands on and fades onto. Hidden from screen readers; the words beside it say it.
- **Ticks**: there are two, and which one says what it does. **`CheckCircle`** (`components/TaskRow.tsx`) marks work done or
  not done, and nothing else does: a 28px circle in `--line`, inside a 44pt target, filled with the accent under a tick
  once done. **`Checkbox`** chooses: a row in Select, an option in a form, a setting. It's a box in `--line` on
  `--radius-block`, 20px and growing with the text to the circle's 28px, filled the same way, with its label or its row as the target:
  `<Checkbox checked={on} onChange={...} />`. The system's own square is neither, and never shows, except with forced
  colours, where the system draws both. A tick that's off for good, as a dropped task's is, is faint.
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
  Home and End moving the choice and the focus together. Unchosen options are plain text in `--ink-2`; the chosen one takes
  the chosen look. Where its words don't fit on a line, and in the large-text layout, the options stack. On phone each option
  is at least 44pt across. More than four choices are a `ChoiceField`.
- **`StepTabs`**: a planning flow's steps, a `tablist` whose current tab takes the current place's look.
- **`TextField`**: a field with its label above in Label at the regular weight in `--ink-2`, and help and error text tied
  to it. The error leads with the warning icon. Every field's label sits above it, on both layouts; a slider's value ends its
  label's line.
- **`FieldButton`**: a field whose value is picked from a list: its label above, then a button in the field's box showing the
  value, wrapped rather than cut, with a chevron at its end, named "Day, Sat Nov 7".
- **`ChoiceField`**: one of a short list, such as Repeats: a listbox under its field on desktop, a sheet of 44pt rows on
  phone. **`DateField`** is a day from the platform's own picker, shown as the app writes dates, with the calendar icon.
  **`PlaceField`** (`components/editors`) is where something belongs, led by its `KindMark`. A native select never shows a
  value.
- **Tooltips**: `data-tip="Zoom in"` on any control shows it, in the one `<Tooltips />` drawn at the layout's root. After half
  a second of hover, at once as the keyboard moves focus there, never on a tap. It stays while the pointer is on it, and Esc
  puts it away first. Hidden from screen readers, since the control's name says it. On a name, it shows only while the name is
  cut. No element has a `title`.
- **`ConfirmQuestion`**: a question in place, as Delete {name}? asks: an `alertdialog` named by the question, a line of
  what it costs, then Yes, {verb} (destructive filled, or `primary` for a question that loses nothing) and Cancel with
  Esc. Cancel takes the focus. `choice` adds a stacked Segmented above the buttons.
- **`Stepper`**: a value stepped by minus and plus icon buttons through its `steps`, named "Less time left: Mix the dough" and
  "More time left: Mix the dough". At an end its button is disabled and keeps focus. The value is said once, in full words, as
  it changes.
- **`FoldHeader`**: a fold's own button, its label and count, such as Done today 3, with a chevron that turns; named
  "Done today, 3", or "Done, 2: Make a starter" where a page holds several. An open section between folds, as One offs'
  Repeating is, takes the same look as a heading, with its count and no chevron. The Done fold under a task list is
  `ShowCompleted`, built on it.
- **`Meter`**: how much of an aim is planned or done: a `meter` with its value said in full words, over a bar `--meter-h`
  tall on the wash, its parts stacked in kind order (project, practice, one off) with a 2px gap in the surface's colour, or
  `bare` for a single fill. `apart` hides it where words beside it say the same.
- **`FitBar`** (`components/week`): how full a week is, everywhere it's drawn: a `Meter` of what's planned against the week's
  open time, with a change not made yet shown pale after it. Its words come from `numbersWords`: "13h 45m planned · 53h 15m
  free", or "2h over".
- **`KindMark`** and **`CalendarKey`**: a kind's edge as a small mark beside its name, and the key that lists every
  kind's edge and, with `strip`, the day strip's free, planned, busy, unavailable, this task and suggested. **`TimelineKey`**
  is a project timeline's, for its diamonds: in plan, done, overdue and a one off's.
- **`ActionBar`**: a row of actions, quiet, then outlined, then the primary last; one to a line with the primary first in the
  large-text layout and wherever they don't fit. The DOM's order is the one drawn. Every button in it is `--tap` tall.
- **`Pill`**: a state after a name, its tone and mark from `STATES` (States). `reason` says why something is shown (Overdue,
  Due Friday) in a quieter pill.
- **Sliders**: `EstimateSlider` sets a time estimate or an aim. Every `<input type="range">` takes one look from
  `shell.css`: a 6px `--line` track, filled with `--accent` up to a 24px handle. The browsers' own tracks fall under
  3:1. The hour slider in Settings draws its own two handles.
- **`Card`**: a section card named by its heading, with the section's actions beside it.
- **`ItemRow`**: a row for one item, such as a task. Its title is the button that opens its popup, the press area the whole
  row, named by the title then the words its marks show: "Collect the sources, has details, done". The meta line is text
  beside that button, never inside it, and in full words where it's short for something (`metaSaid`). A check or `KindMark`
  leads; at most one action trails, there at rest. No chevron, and no control inside the button: `expectItemRows()` checks.
  A search field's rows are options instead, each named with everything it shows: `expectOptionsSaid()` checks.
  A one off's day is a control in its meta line, quiet, beside the title's button and over its press area: "Due Wed", named
  "Due Wed, update date for Pay the gas bill". A day gone by has the Overdue pill after the line.
- **`ListRow`**: a row's title and meta line, then its trailing icons in one fixed column. `chevron-right` only where it goes
  to another page or opens a list.
- **`Loading`**, **`Empty`** and **`Failed`**: a page on its way draws its head at once, a spinner after half a second, and says
  so only once it's slow. An empty list is one line with a full stop and at most one quiet action; a section with nothing to
  act on isn't drawn. A screen that failed is a heading saying what failed and one button. A job that's finished isn't an
  empty list: it's a heading with the done check and no full stop, such as Inbox clear.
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
- **A task's row in a list of its own** (`TaskRow`, in `components`): Goals, a project's milestones, a goal's own tasks, One
  offs, their Later groups and Done tasks. The plain day row's anatomy, on a card with hairlines between rows: the kind's
  edge, the check circle, the name, then what's known about the task in Meta (`Nov 12, 1h`, and nothing for what isn't
  known), then its tags. The name is the button that opens the task's popup, so no row says Edit. It's named by the title,
  then `has details` with the notes mark and `done` once ticked; the meta beside it is read on its own, its times in full
  words where it's `Said`. A long
  name wraps in its own column and the circle, the meta and the end stay on its first line; meta that would take more than
  two fifths of the row goes under the name. `children` go under those, such as the editor a one off's day opens, and `end` ends the
  row. **`SelectRow`** is the same row while selecting, with a `Checkbox` in the circle's place and the whole row its
  label, tinted when picked.
  - The handle that reorders, a goal's own tasks' `end`, is the `drag` icon in `--ink-3` with no box, 44pt to press on
    phone. Moving it lifts the row, whose copy follows the pointer. A press on it opens Move up and Move down, which a
    right-click on the row has too, and the arrow keys move the row.
  - The list's head is the card's first line: its count and hours on the left, Select at its end. Add task is its last
    line, on phone with the plus under the circles and its words under the names, with the Done fold at that line's end.
- **`Pill`**, **`Sheet`** (a dialog on desktop, a bottom sheet on phone) and **`useToast`** (Toasts) were built before the
  folder and are exported from it.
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
| Set it aside until a date | **Not now** | Not now | Moved {name} to Not now. | a goal |
| Park it out of its live list, with a way back | **Later**, **Bring back** | Later | Moved {name} to Later. Brought back {name}. | a one off without a repeat, a task in a goal's backlog |
| Stop for a while | **Pause**, **Resume** | Paused | Paused {name}. | a project, practice or block |
| Bring it back | **Restore** | | Restored {name}. | a goal or project from Archived, a note from Recently deleted |
| Take it out of your plans and history | **Delete** | Deleted | Deleted {name}. | a task, goal, note (kept 30 days in Recently deleted), Inbox item, planning task, tag or account |
| Take it out of a place; it stays | **Remove from {place}** | | Removed {name} from {place}. | a block from the calendar, a task from this week, a milestone from this plan, a tag, an attachment, away dates |
| Put it somewhere else | **Move to…**, **Move here** | | Moved {name} to {where}. | a block to another time, a task to another milestone |
| Clear days something has taken, and keep them clear | **Shift days** | Kept free | Moved {n} blocks: {n} to other days, {n} to To schedule. | days of this week |
| Let a day kept free take work again | **Stop keeping {day} free** | | Stopped keeping {day} free. | a day kept free |
| Change when it's due | **Update date**, **Update end date** | | {name} due {date}. {Project} ends {date}. | a milestone, a project, a one off with a deadline |
| Give it a day, or change it | **Add day**, **Update day**, **Clear day** | | Moved {name} to {date}. Removed the day from {name}. | a one off, on its row and in its form |
| Not this time; it carries on | **Skip**, **Skip for now** | Skipped | Skipped {name} on {day}. | a day of a repeating task, a practice or aim this week, a step, a prompt |
| Yes to Still want this? | **Keep** | | Kept {name}. | work that didn't get done in To schedule or Needs a new time, an untouched task with no project |
| Put it in this week | **Add to this week** | | Added {name} to this week, {time}. | a task |
| Leave without saving | **Cancel** | | | forms and questions |
| Leave a view | **Close** | | | popups, sheets and editors |
| Open its popup | **Open** | | | a selected block, a row's menu |
| Say how a block went | **Answer** | Done, Partly, Not done | Answered {name} with {answer}. | blocks that ended |
| Save a change | **Save** | | Changed {name}. | an editor, a popup |
| Make something new | **Add {kind}** | | Added {name}. | Add goal, Add project, Add practice |
| End a planning flow | **Finish** | | | the last step of planning a week or a stretch, only |

- **Delete asks first; Drop doesn't.** Delete asks Delete {name}? with Yes, delete and Cancel. Drop runs at once, with
  Undo in its toast. A project is the exception, since closing it closes its open tasks too: Mark done and Drop both
  ask. With no open tasks they ask in place, as in Drop Kitchen renovation? with Yes, drop and Cancel. With open tasks
  they open one dialog, Mark Kitchen renovation done? over 4 open tasks, 5h, where All 4 tasks or each task's row sets
  where it goes, and Yes with a task still on Choose asks Where do these 2 tasks go? with Back and Drop 2 tasks. Its
  toast says what each went to: Marked Kitchen renovation done, moved 2 tasks, marked 1 done and deleted 1.
- **Done is the only word for finished.** Finished, Completed and Met never appear. A project's last checkpoint is
  Project end. Done is never a button that only closes. Mark done is a plain button; only Drop and Delete are drawn as
  destructive.
- **No to Still want this? is Drop,** which keeps the task in history, as Drop does everywhere.
- **A button names the kind of record only where kinds sit together,** as in planning: Mark project done, Drop
  milestone.
- **A screen-reader name starts with the button's words,** then says what it acts on: Mark project done: Kitchen
  renovation. Saying the button's words then presses it, with Voice Control too.
- **Apple's own surfaces take Apple's title case,** with short words lower case and no ellipsis: Undo Remove from
  Calendar, Restart to Update, Not Now. That's the Mac's menu bar, dialogs and right-click menus, the iPad's menus and
  iOS's alerts.
- **Drop practice is in the practice's popup,** never in a session's menu, where it could read as skipping today.
- **A block's answers are answers, not verbs:** Done, Partly and Not done for work; Did it, Some and Skipped for a
  practice.

## Toasts

- **One sentence, its past-tense verb first, naming the thing, with a full stop:** Moved Renew passport to Wed 10am. More than
  one thing done joins with "and": Added Book dentist to One offs and kept its block at 5:45pm. A step taken back says so:
  Undid: Moved Renew passport to Wed 10am.
- **What couldn't be done starts with Couldn't** and says why where there's a reason: Couldn't place Piano: it's already on
  Friday. It stays until it's closed. Never "try again".
- **Undo is the only action that may go by itself.** Another (`act`), such as What's new, is also somewhere lasting, and its
  toast stays. So does any toast with an action while a screen reader runs, or for a change made from the keyboard.
- **Every toast has ×, Close message.** Tab reaches it from the control that made the change; Esc puts it away.

## Dates and times

- A day is "Sat Nov 7", with the year only when it isn't this one; in a sentence "Wednesday Nov 18"; near ones are Today,
  Tomorrow and Yesterday. With a time, "Tue, 7am". One helper writes them, in `core/dates.ts`.
- A length is "1h 30m" on screen and "1 hour 30 minutes" in a screen-reader name (`spokenMinutes`), as a day
  is "Saturday, November 7" (`dayWords`). Time left is in words, "26
  min left".
- A count with a link counts what the link opens, from the same selector.

## Places

One order, the sidebar's: Today, Inbox, Week, Plan, Goals, One offs, Notes, Analytics, Done, Settings. The phone's tabs are
Today, Inbox, Plan, Goals and More, and More lists the rest in that order. ⌘1 to ⌘9 follow it, with Settings on ⌘,. Each
screen has one `h1` and names the window: "Inbox – Multiscale". The phone's + shows on main pages at rest, and hides while a
bar, a sheet, a flow or a block's question is up.

## Do and don't

- **Do** take every colour, size, space, radius, shadow, layer and duration from a token. **Don't** type a raw value
  outside `tokens.css`.
- **Do** use the shared components for buttons, icons, ticks and blocks. **Don't** build a button from the `btn` class,
  draw an icon with a character, or show the system's checkbox.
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
  plain `type="checkbox"` outside the parts that draw a tick (a switch is drawn as one); no
  `overflow-wrap: anywhere` outside addresses and descriptions, and no `hyphens: auto`; no sticky or fixed surface on a
  see-through background, other than the scrims and the cleared Inbox's veil; no control hidden until hovered; no
  layer's slide that ignores `--motion-distance`; nothing that moves or grows outside `prefers-reduced-motion:
  no-preference`; no `aria-modal`, and no `inert` set outside the layer stack; no
  destructive Yes in the accent; a spinner that turns no faster with reduced motion; a kind's colour only where a kind is
  meant; `--accent-tint` only in the chosen look; no fill on hover in a list of places; no `title` on an element; no name
  starting Edit task; and no button whose words change while it's busy. A failure names the file, the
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
- `styles/toasts.test.ts`: every toast is one sentence, past-tense verb first, or one Couldn't sentence.
- `e2e/fit.spec.ts`: every screen's widths, large text and pinned bars, and how layers close.
- `e2e/reference.spec.ts`: the reference page's screenshots, in both themes at both sizes.
- `styles/widgetTokens.test.ts`: the iPhone widgets' copy of the roles they draw with
  (`frontend/ios/App/MultiscaleWidgets/Sources/WidgetUI/Tokens.swift`) and of the font, which a widget can't read from
  CSS, against `tokens.css` and the web app's own font files. Change a role here and the widgets' copy in the same PR.
