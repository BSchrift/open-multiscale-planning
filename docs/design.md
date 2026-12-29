# Design system

Multiscale is opened many times a day for a two-second glance, mostly in dark mode on a desktop, and on an iPhone in
between. This page is the design every screen draws from: the principles, the tokens in
[`tokens.css`](../frontend/src/ui/styles/tokens.css), the calendar block's states, the icons, the shared components and the words.
Tokens and components change here first, in the same pull request as the code.

## Principles

1. **Now, then next, then the rest.** The strongest contrast on a screen goes to what's happening now and the one
   thing to do next. The past recedes, and detail waits behind a tap.
2. **One loud thing per view.** A surface has at most one filled button. Secondary actions are outlined at 3:1 so they
   still read as buttons; quiet ones are a faint capsule. Two filled buttons never compete in one card or sheet.
3. **Colour says what kind; shape, icon and word say what state.** Hue is kept for the kind of work: blue projects,
   teal practices, purple one offs, and orange for the block being placed; and for tags, inside their pills. What you
   press is ink, never a kind's hue, so a button never reads as project work. Done,
   Partly, Not done, gone by and in progress are carried by fill, outline, strike, icon and a word, so they survive
   colour blindness, dark mode and greyscale.
4. **The same thing looks the same everywhere.** A component has one design, changed per layout only where the
   platform needs it: a bottom sheet on phone and a dialog on desktop, 44pt targets on phone, hover on desktop.
5. **Calm by subtraction.** Few greys, few sizes, few lines. Hairlines and space separate things before boxes do, and
   nothing moves unless it explains a change.

## Colour

Twenty-six roles, with the same names in light and dark. A role is a job, not a shade: pick by what the thing is,
never by how it looks, and never add a colour for one screen.

| Role | Light | Dark | For |
| --- | --- | --- | --- |
| `--ground` | `#efefea` | `#0d0e10` | The page. Page titles and section labels sit on it. |
| `--card` | `#fff` | `#1d1f22` | Section cards and list groups. |
| `--raised` | `#fff` | `#303338` | Dialogs, sheets, popovers and the tab bar. In dark, a clear step above the card. |
| `--ink` | `#1e2126` | `#e4e5e1` | Main text, and the toast's surface. |
| `--ink-2` | `#3d424a` | `#c3c6c9` | Secondary text and icons. |
| `--ink-3` | `#5e646e` | `#a7acb3` | Meta text, hour labels and chevrons. |
| `--line` | `#85877f` | `#787d84` | Control boundaries at 3:1: fields, checkboxes, check circles, outlined buttons, the slider's track. |
| `--accent` | `#1e2126` | `#e4e5e1` | The one filled button, and the edge of what's chosen. Ink, never a kind's colour. |
| `--on-accent` | `#fff` | `#1d1f22` | Text and icons on the accent: the card's colour. |
| `--accent-text` | `#1e2126` | `#e4e5e1` | Links, quiet buttons and chosen labels. |
| `--focus` | `#1f5f8b` | `#72b3e3` | The focus ring, a colour of its own, so it shows on an ink button. |
| `--project`, `--practice`, `--oneoff` | | | A kind's edge, dot and solid fill. |
| `--project-tint`, `--practice-tint`, `--oneoff-tint` | | | A kind's block fill. |
| `--project-ink`, `--practice-ink`, `--oneoff-ink` | | | Text on a kind's tint. |
| `--on-kind` | `#fff` | `#1d1f22` | Text on a solid kind fill. |
| `--placing` | `#c2410c` | `#f5944d` | The block being placed, whatever its kind. |
| `--danger` | `#b3261e` | `#f39990` | Overdue, Past end date, Delete. |
| `--warn` | `#8a5300` | `#e8ad50` | Behind, No tasks. Never Not done. |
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
| `--wash` | ink at 7% | Hover; tracks; done blocks; and, at a button's size, the circle of an icon button and the capsule of a quiet one. |
| `--pressed` | ink at 13% | A pressed control; the second stripe of another calendar's event. |
| `--accent-tint` | the accent at 8% on the card, opaque | A drop target, or the row lit in a list. Never what's chosen, or where you are. |
| `--accent-hover` | the accent with 18% card | A hovered primary. |
| `--danger-tint`, `--warn-tint`, `--ok-tint` | the tone at 14% | States' tags. |
| `--placing-tint` | placing at 16% | The block being placed. |

**Colours by job** are roles under the name of their job, so a chosen, current or disabled control never picks a colour
of its own. They're set once, in `:root`, and follow the theme with the role they name (`tokens.test.ts` checks each names a
role).

| Token | Names | For |
| --- | --- | --- |
| `--chosen-fill`, `--chosen-edge`, `--chosen-ink` | `--card`, `--accent`, `--accent-text` | A value being picked: a chip, segment, toggle, day or option. |
| `--current-ink`, `--current-rule` | `--ink`, `--ink` | Where you are: a tab, a step, the day on view. |
| `--disabled-ink`, `--disabled-edge` | `--ink-3`, `--hairline` | A control that can't be used yet: aria-disabled, still in the Tab order. |

**Chosen, current and pressable** never look alike. What's chosen has a 2px ink edge, strong words and a leading done
icon on the card, with no tint; a pill or a day whose width is fixed leaves the icon out. Where you are is strong ink
over a 2px ink rule with no fill, the other places in the set at the regular weight: the phone's tab bar and the
sidebar, a flow's steps, Schedule's current row, the day on view in a strip, a column on view. Today has one mark of its
own on every strip and in the week grid's headings, its figure on an ink disc (`DayLabel`), whichever day is on view. A
circle or a capsule at a button's size is always a control, and a state is a squared tag.

The sidebar draws the phone's two tiers: its tabs, with Week among them, then what More lists, a little apart.

**Kind colours** stay on work: blocks and their edges, `KindMark`, `Meter`, `Timeline`, the calendar's key, and the dots
beside a kind's word in totals. Never a button, a heading, a setting or a frame.

**Dark** steps up from the ground to cards to raised sheets: `--raised` is `#303338`, a clear step over the card, and
cards carry a 1px highlight along their top edge in `--shadow-1`. The scrim is darker (65%) so a sheet's edge reads.
On `#303338` the line still passes 3:1 (3.06:1), and `--ink-3`, `--danger` and `--warn` were lightened so their text
keeps 4.5:1 on the wash and their tints over it; each tint keeps its strength over its new colour. One pair stays under:
`--ink-3` on `--pressed` over a raised sheet (3.9:1), so a row pressed there says its meta in `--ink-2`.

**Contrast** is computed from the tokens in both themes by `tokens.test.ts`: text at 4.5:1 on what it sits on, and
icons that carry meaning, focus rings, control boundaries, kind edges, bars and meters at 3:1. A new pairing goes into
its list in the same change, and every pair on the card is checked again on a raised sheet.

## Type

One family, Instrument Sans, self-hosted. Seven text styles at two weights, 400 (`--fw-regular`) and 600
(`--fw-strong`). Each style is a size and a line height: `--fs-<style>` and `--lh-<style>`.

| Style | Desktop | Phone | Apple text style | For |
| --- | --- | --- | --- | --- |
| Display | 40 / 44 | 40 / 44 | 12pt over Title | The clock and free-time totals, with tabular numerals. |
| Title | 24 / 30 | 28 / 34 | Title 1 | Page titles. |
| Heading | 17 / 24 | 17 / 24 | Headline | Card titles, the Now card's title. |
| Body | 15 / 22 | 17 / 24 | Body | Rows and descriptions. |
| Label | 14 / 20 | 16 / 22 | Callout | Buttons, chips and fields. |
| Meta | 13 / 18 | 15 / 20 | Subheadline | Times, estimates and meta lines. |
| Caption | 12 / 16 | 12 / 16 | Caption 1 | Eyebrows, hour labels and keycaps. Nothing is smaller. |

Every size is in points, `--pt`, on every surface, so one setting scales them all: a pixel at the default, larger at a
larger Text size on desktop and in the Mac app, and in the iPhone app a seventeenth of the Body size the phone chose.
Phone sizes are set under `[data-layout='phone']`. In the iPhone app the root takes Body's size from the phone (`font:
-apple-system-body`, 17pt at the default setting) and every style keeps its ratio to it, so at the default each matches
its Apple text style. Titles grow on the iPhone's curve, slower than Body once text is large, as Apple's Title 1 does:
28, 34 and 58pt at Body 17, 23 and 53pt; Display sits 12pt over Title. Desktop's Title and Display grow by the same
share. Headings wrap balanced and rows wrap `pretty`, and a word breaks only when it can't fit. Only the Text size setting changes type, and it
never switches layout: the layout follows the window's width in CSS px, so page zoom reflows (WCAG 1.4.10). Layouts
must survive text at 200%.
Bars of fixed columns, the tab bar and the days of Today's week strip, take Caption only as far as its size at 23pt
Body, the largest of the usual sizes, as iOS's own bars do; past it their words would run into each other. Each of their
controls' names says its words in full.

## Space, shape and depth

- **Spacing:** eight steps on a 4px grid, named by their multiple of 4: `--space-1` (4px), `-2` (8), `-3` (12), `-4`
  (16), `-6` (24), `-8` (32), `-12` (48), `-16` (64). A hairline nudge of 1px is the only raw value allowed. Three
  more name a step by its job, and every page spaces with them: `--pad-card` (16: a card's padding), `--gap-section`
  (24 desktop, 16 phone: between a page's sections, from its head to the first card) and `--gap-stack` (12: between the
  items of a stack, and between a form's fields).
- **Radii by role:** `--radius-block` (6px: blocks and states' tags), `--radius-control` (8px: buttons and fields),
  `--radius-card` (12px desktop, 14px phone), `--radius-sheet` (16px), `--radius-pill` (quiet buttons, toggles and tags)
  and `--radius-circle` (icon buttons).
- **Borders:** `--border-hairline` (1px), `--border-emphasis` (2px: a selected or in-progress frame) and `--edge`
  (4px: a block's kind edge).
- **Elevation:** `--shadow-1` for cards, `--shadow-2` for popovers, corner cards, floating buttons and the tab bar,
  `--shadow-3` for dialogs and sheets, and `--scrim` behind them. A ring drawn as a shadow (`0 0 0 2px var(--focus)`)
  or an inset edge (`inset 3px 0 0 var(--oneoff)`) is a border, not a shadow, and takes a colour token.
- **Sizes:** `--tap` (44px, every phone target and desktop primary), `--tap-compact` (36px, desktop only),
  `--commit-h` (56px, a flow's one commit button and every button in its bar), icons at `--icon-sm` (16px),
  `--icon-md` (20px) and `--icon-lg` (24px) on one stroke, `--icon-stroke` (1.75), and `--mark` (64pt, growing with
  the text up to 96px: the clear check). On phone the icons grow with the text to twice their size; the fixed bars
  keep theirs, as they cap Caption.
- **Calendars:** one hour on Today, Week and planning's Schedule step: `--hour-rest` (40px) at rest and `--hour-edit`
  (48px) while blocks are being moved, at the first zoom. `zoom.ts` keeps the same two numbers for the drawing's
  arithmetic (`HOUR_REST`, `HOUR_EDIT`), and `tokens.test.ts` keeps them the same.
- **A list row's trailing column** is `--trail` wide at least, so controls and chevrons line up row to row.
- **Layers, lowest first:** `--z-raised` (a lift within a component), `--z-sticky`, `--z-nav`, `--z-overlay` (scrims
  and sheets), `--z-dialog`, `--z-toast`.
- **Motion:** `--dur-fast` (120ms: hover and press), `--dur-medium` (200ms: things that appear), `--dur-slow` (250ms:
  sheets), on one curve, `--ease`. A sheet rises on phone in `--dur-slow`; a dialog fades in with an 8px lift on desktop
  in `--dur-medium`. With `prefers-reduced-motion`, fades only. The exceptions follow a finger:
  swiping from day to day settles by a spring from the finger's speed, with the values in `swipePhysics.ts`, and with
  `prefers-reduced-motion` the day changes as the finger lifts. A swipe that carries the day into the week beside slides
  the phone's week strip there in `--dur-slow` as the day passes halfway; with `prefers-reduced-motion` it switches. A
  phone sheet dragged down by its grabber follows the finger too, and the scrim lightens as it goes, each on a layer of
  its own so a move paints nothing. Let go past 80px, or flicked down from 16px, it carries on out of sight and closes;
  let go short of that, or while pushing it back up, it springs back. Both go on the day swipe's spring from the
  finger's speed. With `prefers-reduced-motion` it closes or settles as the finger lifts (`dragToClose.ts`).

## Focus

One 2px ring in `--focus` at a 2px offset on everything focusable, at 3:1 against both the control and what's behind
it. On ink surfaces such as the toast it's `--ink-action`; inside a container that clips, it's inset (`outline-offset:
-2px`).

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
| Drop target | A 2px dashed ink outline over the accent's tint. |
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
tab, the live dot, the Done badge. No text glyph is ever an icon: not ›, ‹, ▾, ▸, ✓, ×, ✕, • or ★, and not a + typed before a button's words. An icon-only button is
named in full for screen readers.

A project's mark is the filled `--project` dot Process picks a project by: `<span className="projmark" aria-hidden="true" />`
inline before the name, wherever a project's own row sits among tasks and milestones, as in planning.

## Components

The shared components live in `frontend/src/ui/components/ds`. Use them rather than building the same thing again.

- **`Icon`**: `<Icon name="chevron-right" size={16} />`, at 16, 20 (the default) or 24. The set: the answers (`done`,
  `partly`, `not-done`, `no-answer`), `chevron-left`, `chevron-right`, `chevron-down`, `chevron-up`, `pen`, `plus`,
  `minus`, `close`, `bin`, `link`, `photo`, `calendar`, `warning`, `search`, `info`, `notes`, `tag`, `zoom-in`,
  `zoom-out`, `star`, `clock`, `undo`, `drag`, `return`, `bold`, `italic`, `list`, `pause`, `play`, `dropped`, the tabs (`today`, `week`, `inbox`, `goals`,
  `more`) and `live`.
  Hidden from screen readers; the control around it carries the name.
- **`Button`**: `<Button variant="primary">Save</Button>`. Variants: `primary` (the one filled button in a view),
  `secondary` (the default, outlined at 3:1), `quiet` (a `--wash` capsule, `--pressed` under the pointer), `destructive`
  (outlined, or `filled` when it's the confirming choice), `icon` (only an icon, a tonal `--wash` circle, named in full by
  `label`, which its tooltip shows) and `link` (an underlined action inside a line of text). An icon button that adds or
  changes something is `outlined`: a flow's Add, a stepper's minus and plus, Process's Undo. `size="compact"` is 36px on
  desktop and changes nothing on phone, where every button is 44pt. `icon` and `iconEnd` put an icon before or after the
  label; `keys="Enter"` draws the key's cap at the end and sets aria-keyshortcuts. Without a `type` it behaves as a plain
  `<button>`, so one in a form submits it. On the toast, none of these fills: its actions are words in `--ink-action`.
  - `busy`: working on what it was pressed for. It keeps its words, its fill and focus, shows a spinner in its icon's
    place and ignores presses (aria-busy and aria-disabled, never disabled). `busySaid="Signing in."` says it once.
  - Not usable yet is `aria-disabled`, so it stays in the Tab order: no fill, `--disabled-ink`, and `--disabled-edge`
    only where it draws an edge at rest.
  - `pills` is a quiet button that holds pills, outlined at 3:1 to show they're chosen, as the tag filter's is when on:
    the look only, so it says nothing to a screen reader. A list row's equal choices on phone, as on Pick and Plan today,
    take Meta text with sides at `--space-2`, so three fit to a line.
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
- **`Chip`** and **`Toggle`**: a toggle that grows with its words, such as a filter, a month or one of Search's chips: a
  capsule, with the 3:1 line off and the chosen look with a leading done icon on: `<Toggle pressed={on} onChange={setOn}>
  Errands</Toggle>`. Chip is the one the screens have; new ones use Toggle.
- **`Switch`**: an on-off setting, such as Add to this week: `<Switch checked={on} onChange={setOn} label="Add to this
  week" />`. Its name stays the same; on or off says the rest.
- **`WeekPills`**: Add to a week: "Add to", then two toggle pills, This week and Next week. `<WeekPills value={week}
  onChange={setWeek} keys={{ this: 'Alt+W', next: 'Alt+N' }} />`, with `value` `'this'`, `'next'` or `null`. In the tag
  pill's geometry, sides at 0.9 of the text size and 0.15 above and below, with the 3:1 control line for an edge; the
  one on takes the chosen look, a 2px ink edge and strong text with no done icon, and each keeps the width of its
  strong text, so choosing one moves nothing. At most one is on, and tapping the one on turns it off. Each is named in
  full, "Add to next week", since iPhone's VoiceOver doesn't read a group's name; the "Add to" shown isn't read. Its tap
  area reaches past its edge, 36px tall on desktop and 44pt on phone, and the pills wrap under the words at large text.
  In Pick the weeks go by their dates, `names={['Nov 16 to 22', 'Nov 23 to 29']}`, named "Add to Nov 23 to 29". Process
  inside planning names them This week and Next week where they are those and passes `dates`, so each says its dates
  after its name, "Add to next week, Nov 16 to 22";
  in a form whose labels sit above their fields, `className="stacked"` puts "Add to" above the pills in the label style.
  It's the one way to choose a week: where nothing around it handles keys, as in planning, `letterKeys` lets W and N
  toggle the pills while one has focus.
- **`Segmented`**: two or three views of one thing, such as Calendar and List. New choices use `ChoiceField`.
- **`TextField`**: a field with its label above, and help and error text tied to it.
- **Sliders**: `EstimateSlider` sets a time estimate or an aim. Every `<input type="range">` takes one look from
  `shell.css`: a 6px `--line` track, filled with `--accent` up to a 24px handle. The browsers' own tracks fall under
  3:1. The hour slider in Settings draws its own two handles.
- **`Card`**: a section card named by its heading at Heading size, with one meta line under it and one trailing action
  beside it: `<Card title="To schedule" meta="3 to place" action={<Button variant="quiet">Plan today</Button>}>`.
  Padded at `--pad-card`; a card whose rows run edge to edge pads only its head. No card inside a card.
- **`ListRow`**: a leading column (a check, `KindMark` or answer), the title, one meta line, and one trailing column that
  holds one thing by the row's job, visible at rest and lined up row to row: a control or an action (`trailing`), or a
  chevron on a row that `goes="page"` or `goes="list"`. `time` makes it the timed row, with a leading time column. With
  `onOpen` the title is the row's button, its press area stretched over the row, named by the title and then the
  `states` its marks show ("Collect the sources, has details"). The meta line is text beside that button, `metaSaid` its
  full words, and every control is a sibling of it, never inside it. A row that opens in place takes `expanded`, one that
  opens a popup `popup`, with no chevron, and a state such as Paused is a `pill` after the title. A search field's rows are `SearchList`'s options,
  not these. Settings rows are ListRows. At large text on phone it stacks: the time above, the trailing column under the
  title, a leading mark still beside it; a card's action goes under its title.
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
  two fifths of the row goes under the name. `children` go under those, such as One offs' Update date, and `end` ends the
  row. **`SelectRow`** is the same row while selecting, with a `Checkbox` in the circle's place and the whole row its
  label, on `--wash` when picked.
  - The handle that reorders, a goal's own tasks' `end`, is the `drag` icon in `--ink-3` with no box, 44pt to press on
    phone. Moving it lifts the row, whose copy follows the pointer. A press on it opens Move up and Move down, which a
    right-click on the row has too, and the arrow keys move the row.
  - The list's head is the card's first line: its count and hours on the left, Select at its end. Add task is its last
    line, on phone with the plus under the circles and its words under the names, with the Done fold at that line's end.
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
  a point over the page, so the reference page doesn't hold it; its component test does.

### The shared parts

Each of these replaces the hand-built versions screens drew for themselves, so no screen can drift from the rest. A
screen moves onto a part in its own change; until then the part's rules are what that change brings.
Their styles are in `parts.css`, which each part's module imports, so it loads with the first screen that has one rather
than with the page. What every screen needs from the start (buttons, tags, the sheet's frame, tooltips, keycaps) is in
`ds.css`.

- **`Pill`** and `STATES`: a state's tag, squared (`--radius-block`), small and unfocusable unless it opens a question:
  `<Pill>Overdue</Pill>`. STATES has each state's tone and icon by its word (Overdue: warning on red; Behind: clock on
  amber; Paused: pause on `--wash`; On track: the word alone on green), so no screen picks one. A word that isn't a
  state, such as New, takes a `tone` and no mark. A block's answer is an AnswerBadge and its word, never a Pill.
- **`Keycap`**: a key as a cap: `<Keycap keys="Alt+Space" read />`. On a button Button draws it, hidden from screen
  readers, which get aria-keyshortcuts; `read`, where the keys are the content, says them in words, "Option Space".
- **`ActionBar`**: a view's buttons, `quiet`, `secondary` and one `primary`, in that order, every one at the primary's
  height. Where they don't fit side by side, which it measures, or at an accessibility text size, they stack full width
  with the primary first. It renders them in the order drawn, never by CSS order, so focus and reading order match.
  `message` is the form-wide line above them, said at once (role=alert). `commit` is a flow's single commit button
  (Process, the Inbox, Finish): Heading type, at least `--commit-h`, growing with its words, with every button in the
  bar at its height. It's Sheet's footer, the popups' footers, Capture's foot, first run's bar and FlowFrame's bottom
  bar.
- **`PinnedBar`**: a head or foot pinned to its scroller's edge (`edge="top"` or `"bottom"`). It measures itself,
  writes `--pinned-top` and `--pinned-bottom` and its scroller's scroll padding, so a focused field is never under it
  (WCAG 2.4.11), and carries `data-dock` while a foot floats, so the toast docks above it. When all pinned bars would
  take over half the window, as at the largest text, the heads unpin and scroll away, and the foot, which holds the
  primary, only when it's over half on its own (`PINNED_BUDGET`). Heads stick one at a time, each covering the last.
- **`FlowFrame`**: every flow's frame: weekly and stretch planning, first run and Process, which becomes a page on
  desktop. The way out (`exit`), the title with tappable `dates`, `add` as an outlined icon in the top row, the steps
  as a tablist with one tab stop and what's left on each (`count={{ n: 4, said: '4 to place' }}`), the current one in the
  current-place look, the pinned `fit` line, and the buttons: an ActionBar pinned at the bottom on phone,
  and on desktop the primary at the end of the pinned tab row.
- **`PageHead`**: a page's title (an h1 that takes focus, tabIndex -1), a short `summary` beside it, at most one `meta`
  line under it (a date or a range, never a description, or TimeNav on a page that steps through time), and one ordered
  `actions` list. Desktop shows the first two as secondary buttons at the end of the title row and the rest under More;
  phone puts every one in its page menu, in the same order. A danger action goes last after a separator. On phone
  `onCapture` puts Capture first in the action slot, a secondary button with the plus icon, on every main page, so
  nothing floats over the content. It names the window after the page in view (`windowTitle` where a step says more).
  Once the title has scrolled away it folds into one line at the top, but not at the accessibility text sizes.
- **`TimeNav`**: the date label between its arrows, with This week or Today at the end of its row whenever another week
  or day shows, so the arrows never move: `<TimeNav unit="week" at={week} current={thisWeek} onGo={go} label="Dec 7
  to 13" />`. It fills PageHead's `meta` line on Week, phone Today, Analytics and Done, and gives the planning flows their
  week arrows. `first` and `last` bound it; an arrow at a bound is aria-disabled. At large text the dates wrap between
  the arrows, and This week or Today goes under them.
- **`PageLayout`**: one main column and an aside, for Today, Week's side panels and Plan: two columns from about 1100
  CSS px, the aside under the main column below that, everywhere.
- **`FoldHeader`**: a fold's head: label, the count as Meta, then the chevron straight after, down while shut and up
  while open, in `--ink-3`, with no box. A button with aria-expanded, named by label and count, and by its list where a
  page has several: "Done, 3: Kitchen renovation".
- **`Empty`** and **`ErrorState`**: an empty list is one sentence-case line with a full stop, at one row's height, so
  the list keeps its shape, with at most one quiet action. In a card it has no frame; on the ground, `card` gives it a
  card's with a hairline edge. Never a dashed edge, which means an Inbox item or a drop target. An error says what failed as the screen's heading, with one action.
- **`KindMark`**: a short bar in a kind's edge, solid for a project, double for a practice, dotted for a one off and
  dashed for Inbox, on a project's or practice's own row and on a chosen place.
- **`CalendarKey`**: every key a calendar needs, opened by its Key button: the kinds as 12x16 mini blocks in em, named
  in the singular, then with `strip` the day strip's and placing's states.
- **`Meter`**: an amount against its whole, naming its first number: `<Meter label="This week" value={240} total={1020}
  valueWord="planned" />` reads "4h planned of 17h", said "4 hours planned of 17 hours"; `totalWord` names the second
  ("2h 50m worked of 5h planned"), `count` is for things rather than minutes, and `note` follows the line. One `--wash`
  track, the kind fill at full strength, pill ends, 12px tall on desktop and 8px on phone. A kind-stacked bar keeps
  projects, practices and one offs in that order with a 2px gap in the surface's colour, and says each one's amount. One
  role=meter, valued 0 to the total (past full, the value for both, so it reads full). `bare` leaves the line out where
  words beside it say the same, and gives the track a 1px `--line`; `current` marks the one on view.
- **`BarColumns`**: N equal fixed columns that never wrap, each named in full; their Caption caps at its 23pt size, with
  an optional second line. The `current` one takes the current-place look and aria-current.
- **`Timeline`** and **`TimelineKey`**: for Plan, planning's Projects step and Goals: the weeks' axis, a track per row
  with its span in its kind, milestone diamonds (filled in this plan, hollow not, grey done, red overdue, ringed
  project end), the today line, the stretch being planned (`band`) and this week's column. Those two are different things in two looks,
  each between 1px `--line` edges: the band is the card's colour on the track, the column a wash. The key names the
  diamonds once.
- **`ConfirmQuestion`**: the question an ellipsis control asks before it acts: the question as heading, one `line` of
  what goes, a secondary Cancel with the esc cap, and Yes, which takes its look from its own verb: filled red to drop or
  delete, Switch accounts' "Yes, delete and sign in" too, and primary for the rest. An alertdialog labelled by its question; focus starts on Cancel, so Enter cancels, and Esc backs out.
  `choice` is its one optional choice, drawn as ChoiceField's stacked form.
- **`Prompt`**: a question the app raises itself, such as "Have you started?", answered with glossary words and no
  Cancel: a group labelled by its question. One that arrives by itself is said once and leaves focus where it was; one
  the person opened (`asked`) takes focus on its heading.
- **`RowQuestion`**: a question on a row of work, such as "Still want this?": its keep answer compact secondary, its
  drop answer destructive outlined, no fill and no arrival status.
- **`Tooltip`**: the one tooltip, on the toast's inverse look (`--ink` with `--card` words at Caption, on
  `--radius-block`). It shows after half a second under the pointer and at once on keyboard focus, never on a tap, stays
  while hovered, and Esc hides it first, without moving focus (WCAG 1.4.13). An icon button draws it from its `label`;
  wrap anything else, such as a name cut short, in `<Tooltip text="…">`. No title attribute and no stylesheet's content
  stands in for it.
- **`AnswerButtons`**: the one answer set: Done, Partly, Not done, or for a practice Did it, Some, Skipped, each with
  its icon and named word first with the block, "Done: Write the report". `filled` is the answer that holds the view's
  fill, when the set holds it. The words are `answerWord`'s (core/answered.ts), and every answer toasts them:
  `toast.show({ answered: 'partly', name, minutes: 30 })`, "Answered Write the report with Partly, 30m left."
- **`Stepper`**: minus and plus named in full ("5 minutes less", with the row's name after a colon in a list of several),
  at least the tap size and growing with the text, aria-disabled at the ends; between them a polite status always holds
  the current value in full words ("45 minutes left"), its change said, and the short value shown is hidden.
- **`AnswerStrip`**: on desktop, the one place on Today, Week and Done for block questions and blocks to answer, titled
  Needs you. Phone keeps the corner card's place.
- **The toast** (`useToast`): one sentence, built by `toastLine` (core/toastWords.ts) from what happened: `{ did: 'Moved',
  name, rest: 'to Wed 10am' }`, `{ couldnt: 'save your change' }`, or an answer. A screen reader gets its minutes in full.
  One that says Couldn't stays until the next action. An `action` other than Undo needs `stay`, and a lasting way to the
  same thing, listed in `TOAST_ACTIONS` (styles/designRules.ts). A toast for a change made with a key, a screen reader or
  a switch stays until the next action, as 5 seconds is too short to reach its Undo.
- **`TimeOffers`**: every list of suggested times: a group of compact buttons in the order offered, each named in full.
- **`ChoiceField`**: the one way to choose one of several values, replacing the native selects: up to three short ones
  are an inline Segmented on its `--wash` track; options that read as sentences, and every Segmented at large text, the
  stacked form, one 44pt option per line, each with a line of detail under its words where it needs one; more than
  three a FieldButton that opens a list, a sheet on phone and a popover on desktop. Every form is one radio group with
  one tab stop, named by its label alone; the arrows choose, but in the list, which closes on a choice, they only move.
- **`FieldButton`**: a field that opens something to choose from, one look for ChoiceField's list, PlacePicker and a date:
  named by its label then its value ("Repeats, Every week"), its value whole and wrapping, a chevron at its end. A date's
  has the calendar icon and opens the platform's picker, so it says nothing about what it opens.
- **`PopupSections`** (`screens/task`): the one order of a popup's sections, for a task and a practice alike: its block
  or what can be done to it, When, Where, Tags, Details, then attachments, which go right under the first when it opens
  with any. A practice's When and Where are each a **`SummaryRow`**: what it is, its value in its own words and a chevron
  ("When, 30m every day, at 7am"), which opens its fields in place.
- **`FormRow`** and **`FieldError`**: the label above the field (Label size, `--ink-2`), help under it, and the error with
  the warning icon, tied to the field by aria-describedby; invalid, the field draws a 2px `--danger` edge.
- **`PlacePicker`**: where work goes: a FieldButton showing the chosen place after its KindMark, which opens Inbox and One
  offs first, then each goal over its projects, their milestones and its own tasks, with a search over every name and Add
  project and Add practice at its foot. `PlaceList` is the list alone, for select mode's Add to…. Its rows are
  SearchList's options, so focus stays in the search.
- **`ToScheduleList`**: the work still to place: one row each with its KindMark, grouped, each a drag source with its
  Schedule… tap path, and one empty line; `variant="card"` for Week's one-row band and the Schedule step.
- **`CalendarPage`**, **`PlacingBar`** and **`NowMarker`**: one calendar page for desktop Today, Week and the Schedule
  step (a compact sticky head, the grid filling the window as a named region that scrolls, sticky day headings). The
  placing bar is pinned to the bottom of every calendar on both layouts in the floating look (`--raised`, a 1px `--line`
  edge, `--shadow-2`, `--radius-card`), opaque, carrying `data-dock`, so the toast docks above it: the task's name, its
  place and time as Meta, the time line as a polite status, Cancel (or Skip for now) and the one filled Place here or
  Move here, aria-disabled with the line saying why when the time can't be used. The corner card and its pill sit above
  it, and the toast above both. At large text on phone its buttons take its width, one under the other. NowMarker
  draws the current time's line and dot with Now, or Busy until.
- **`Sheet`**: `<Sheet label="Move to" title="Move to" onClose={close} foot={<ActionBar … />}>`. Given a `title` it draws
  its SheetHead, pinned, with a hairline under it only once the content has scrolled; given a `foot`, it pins that at the
  bottom on `--raised` with a hairline above. An editor is `tall`; a picker keeps its content's height. A sheet over a
  sheet dims the one under it. Its opening motion is above, under Motion.
- **`SheetHead`**: a sheet's head: on phone a grabber, the title centred and the word Close at the trailing edge; on
  desktop the title at the start and a × named Close at the end. `close="icon"` keeps the × on phone. On phone the whole
  head drags the sheet down to close it.
- **The layer stack** (`useDialogFocus`, `useLayer`): every layer over the page (a sheet, a dialog, a popover, a menu,
  Process, Capture, Search) takes the next `data-layer` in the order it opened, and only the newest answers Esc. While
  it's open, everything beside it up to the layout's root is inert, sparing its scrim and live regions (`data-live`, such
  as the toast's), so nothing behind can be reached by any means and a toast's Undo always can. No layer sets aria-modal,
  which would hide the toast from VoiceOver. Each lifts only what it set, before focus goes back to its opener, and one
  out of sight with its pane, or stepped aside for a drag, leaves the page live.

Everything is imported from `components/ds`. **The reference page** draws every component and every block state:
`npm run dev`, then `/reference.html?theme=dark&layout=phone` (or `light`, `desktop`), with `&text=largest` for the
largest text (AX5 on phone, the largest Text size on desktop). It's never shipped; the build's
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
  Undo in its toast. A project is the exception, since closing it closes its open tasks too. With no open tasks,
  Mark done, which is beside the project's status, does it at once, and Drop asks in place, as in Drop Kitchen
  renovation? with Yes, drop and Cancel. With open tasks they open one dialog, Mark Kitchen renovation done? over 4 open tasks, 5h, where All 4 tasks or each task's row sets
  where it goes, and Yes with a task still on Choose asks Where do these 2 tasks go? with Back and Drop 2 tasks. Its
  toast says what each went to, verbs first: Marked Kitchen renovation done. Moved 2 tasks, marked 1 done, deleted 1.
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
- **A practice's time is its set time:** Set time or Any time, its field Starts at, and said as at 7am. Usual time,
  usually and around never name it; your usual time is planning's own, when you usually plan.

## Do and don't

- **Do** take every colour, size, space, radius, shadow, layer and duration from a token. **Don't** type a raw value
  outside `tokens.css`.
- **Do** use the shared components for buttons, icons, ticks and blocks. **Don't** build a button from the `btn` class,
  draw an icon with a character, or show the system's checkbox.
- **Do** give each view one filled button. **Don't** fill a second one to make it stand out; make it secondary.
- **Do** say a state with a shape, an icon and a word. **Don't** say it with colour alone, and don't strike anything
  but Done.
- **Do** add a new component to this page and the reference page in the same change. **Don't** add a token for one
  screen: change the design, here, or use what's there.

## The checks

`npm test` in `frontend` runs them, and CI fails a pull request that breaks one:

- `styles/tokens.test.ts`: the 26 roles, the 16 tag colours and the derived colours in both themes, every contrast
  pair (a tag's name at 6.5:1 on its fill), each again on a raised sheet, that no accent is a kind's colour, the budget
  (seven text styles at two weights, eight spacing steps, four radii plus the pill and circle, three shadows, six
  layers and three durations), and that nothing uses a custom property tokens.css doesn't define.
- `styles/designRules.test.ts`: no raw colour, size, spacing, radius, shadow, layer or duration outside `tokens.css`;
  no tag colour read outside `components/ds/tags.css`;
  no text glyph used as an icon; no button built by hand from the `btn` class outside `components/ds`; no plain
  `type="checkbox"` outside the parts that draw a tick (a switch is drawn as one). A failure names
  the file, the line and the declaration. What it allows, and why:
  - a 1px nudge in spacing, which overlaps a neighbour's border rather than spacing anything;
  - a step within a layer, `calc(var(--z-raised) + 1)`, to lift one thing over its neighbour;
  - a shadow with no blur, which is a shape (a ring, an edge, a cover, a hover's overlay) rather than elevation, in a
    token colour;
  - a looping animation, such as the spinner, which has a period rather than a duration;
  - a size between two text styles that follows the window, such as the clock's `clamp()`.
- What a screen builds by hand though a part draws it, in the same test: a `<label htmlFor>`, an `<h1>`, a native
  select, a list's row, a row of buttons, a "Yes, …" button, a Sheet with no `title`, a title attribute or a
  stylesheet's tip, `disabled={busy}`, a kind's colour outside the parts that draw work, the accent's tint, and a toast
  action with no lasting path. The ones the screens had before the parts are counted by file in
  `styles/designRules.left.json`: none can be added, and a count goes down with each one replaced.
- `styles/verbs.test.ts`: the words above. No retired verb (such as Finish outside planning, Completed, Met,
  Cancelled, Discontinue, Archive, Take off or Move date) in any text, label, screen-reader name, title or toast in
  the web app, the Mac app's menus or the iPhone's widgets, and every control's screen-reader name starts with the words
  it shows. A failure names the file, the line and the words. Its known list holds what the app said when the glossary
  was approved, and only ever shrinks. It also fails a second sentence that explains the first, one starting It, This,
  You can, Tap or Drag; the ones from before are counted by file in `styles/verbs.left.json`.
- `e2e/reference.spec.ts`: the reference page's screenshots, in both themes at both sizes.
- `styles/widgetTokens.test.ts`: the iPhone widgets' copy of the roles they draw with
  (`frontend/ios/App/MultiscaleWidgets/Sources/WidgetUI/Tokens.swift`) and of the font, which a widget can't read from
  CSS, against `tokens.css` and the web app's own font files. Change a role here and the widgets' copy in the same PR.
