# Brandbook & design system

## Brand voice

Git Manager is a focused desktop tool: calm, precise, and dense. Copy is short and operational — no marketing fluff in chrome. The product name is the primary brand signal on empty states; elsewhere the UI stays quiet so history and diffs lead.

**Do:** clear verbs (Open, Commit, Fetch), mute secondary metadata, use ember only for primary action and focus.

**Don't:** blue-gray “generic git client” chrome, neon glow stacks, purple marketing gradients, or card dashboards in the shell.

## Visual direction — Ink & Ember

Warm charcoal ink surfaces, an ember signal accent, cool stone light mode. Dense like a serious git client; identity that is not Fork / GitKraken / SourceTree blue-accent.

## Color palette

Resolved via CSS variables on `[data-theme="dark"]` and `[data-theme="light"]` in [`src/renderer/src/styles/global.css`](../src/renderer/src/styles/global.css).

### Core (dark) — Dusk

Dark is tuned for long sessions: lifted off black, one visible step per surface, body text around 12:1 instead of 16:1, and a banked (less saturated) ember.

| Token | Hex | Usage |
|---|---|---|
| `--bg` | `#1A1917` | App canvas, inputs, editors (darkest) |
| `--bg-panel` | `#211F1C` | Sidebars, panes |
| `--bg-elevated` | `#2A2825` | Toolbar, headers, menus, commit form |
| `--bg-subtle` | `#2F2C28` | Nested / rebasing / warning strips, checked files |
| `--border` | `#3A3631` | Hairlines |
| `--border-strong` | `#4A453E` | Stronger dividers |
| `--text` | `#E6E0D6` | Primary text (12.6:1 on panels) |
| `--text-muted` | `#A39A8E` | Secondary text |
| `--text-inverse` | `#1A1917` | Text on accent fills |
| `--accent` | `#EB7A45` | Primary actions, focus, selection rim |
| `--accent-hover` | `#F2915F` | Primary hover |
| `--accent-muted` | `rgba(235, 122, 69, 0.12)` | Soft accent wash |
| `--success` | `#7FAE82` | Success / ahead-clean |
| `--danger` | `#E87070` | Destructive / errors |
| `--warning` | `#D9AC3A` | Caution / rebase |
| `--info` | `#6FA0B8` | Informational |
| `--row-hover` | `#2C2A26` | List hover |
| `--row-selected` | `rgba(235, 122, 69, 0.13)` | Selected commit or file |
| `--focus-ring` | `--accent` | `:focus-visible` |
| `--sha` | `#E8A87C` | Monospace SHAs |
| `--banner-danger-bg` | `#3A1E1E` | Error banner |
| `--banner-danger-fg` | `#F5C4C4` | Error banner text |
| `--banner-danger-border` | `#6B3030` | Error banner border |

The app mark keeps `#12110F` / `#E85D04`: the brand icon and the UI tokens are separate.

### One focal point

In dark, only the selected commit or file gets the ember wash. Where you are (the active repository and branch) gets a neutral lift with a 2px ember rim; checked files get `--bg-subtle`; active segments (History/Changes, theme, diff view, the merge editor's file, an open Sync menu) get a tint with ember text and a 2px underline. Solid ember is kept for primary actions such as Commit and Save & stage. Light keeps its look: these tokens resolve there to the earlier values.

| Token | Dark | Light |
|---|---|---|
| `--row-current` / `--row-current-rim` | `#2F2C28` / `--accent` | `--row-selected` / transparent |
| `--row-checked` | `--bg-subtle` | `--accent-muted` |
| `--segment-active-bg` / `-fg` / `-rim` | `--row-selected` / `#F2A574` / `--accent` | `--accent` / `--text-inverse` / transparent |

### Core (light)

| Token | Hex | Usage |
|---|---|---|
| `--bg` | `#F4F6F8` | App canvas |
| `--bg-elevated` | `#FFFFFF` | Elevated chrome |
| `--bg-panel` | `#EEF1F4` | Panels |
| `--bg-subtle` | `#E6E9ED` | Nested strips |
| `--border` | `#D5DBE3` | Hairlines |
| `--border-strong` | `#B8C0CC` | Stronger dividers |
| `--text` | `#1A1D21` | Primary text |
| `--text-muted` | `#5C6672` | Secondary text |
| `--text-inverse` | `#FFFFFF` | Text on accent fills |
| `--accent` | `#E85D04` | Same ember accent |
| `--accent-hover` | `#D45203` | Primary hover (light) |
| `--row-selected` | `rgba(232, 93, 4, 0.14)` | Selection |

### Graph lanes

`--lane-1` … `--lane-8`: ember, sage, amber, coral, plum, teal, rose, olive — used by the history graph and ref decoration.

### File status

File lists (Changes and a commit's files) mark each file with a 14px badge, `FileStatusDot`, that holds Git's status letter on the status colour: `A` added, `M` modified, `T` type changed, `D` deleted, `R` renamed, `C` copied, `U` conflicted, `?` untracked. The letter uses `--text-inverse`, and the status in words is the badge's tooltip and its screen-reader name; conflicts also keep their `conflict` pill.

| Token | Status | Dark | Light |
|---|---|---|---|
| `--status-added` | Added, untracked | `--success` | `--success` |
| `--status-modified` | Modified, type changed | `--warning` | `#9A6700` |
| `--status-deleted` | Deleted | `--danger` | `--danger` |
| `--status-renamed` | Renamed, copied | `--info` | `--info` |
| `--status-conflicted` | Conflicted | `--danger` | `--danger` |

- Modified is amber, never ember: ember marks selected and checked rows, where an ember badge would disappear.
- Each badge keeps at least 3:1 contrast against panel, hover, selected and checked rows in both themes. Light `--warning` does not, hence its own value.
- In Changes a row shows the change of its own section: the index side under Staged, the work-tree side under Changes.
- Windows contrast themes keep the badge colours (`forced-color-adjust: none`); forced colours would otherwise erase them.

## Typography

Bundled **IBM Plex Sans** + **IBM Plex Mono** via `@fontsource`.

| Role | Token / class | Size / weight |
|---|---|---|
| Body | `--text-sm` (root 13px) | Regular / medium |
| Micro label | `--text-xs` / `.panel-title` | 11px, uppercase, tracked |
| Meta | `--text-sm` muted | 12px |
| Title | `--text-lg` | 15px semibold |
| Welcome brand | `--text-2xl` | 28px semibold |
| SHA / code | `--font-mono` / `.sha` | Plex Mono |

## Spacing & tokens

| Scale | Values |
|---|---|
| Space | `--space-1` 4px … `--space-6` 24px |
| Radius | `--radius-sm` 4px, `--radius-md` 6px, `--radius-lg` 10px |
| Motion | `--duration-fast` 120ms, `--duration-normal` 180ms, `--ease-out` |
| Elevation | `--shadow-menu`, `--shadow-modal` |

Layout prefs remain: `--sidebar-width`, `--inspector-height`, `--detail-width`, etc.

### Narrow and short windows

The smallest window is 760×520 with its frame, about 744×455 for the page on Windows. Breakpoints are page sizes; each rule sits next to its component in `global.css`.

| Below | What changes |
|---|---|
| 1400 px wide | Pane widths are cut to what fits ([`pane-fit.ts`](../src/renderer/src/logic/pane-fit.ts)), the commit list may leave out author and date ([`history-columns.ts`](../src/renderer/src/logic/history-columns.ts)), and the History bar wraps |
| 1000 px wide | The theme switch shows icons only |
| 900 px wide | Icons only: Jump to HEAD, the conflicts button (with its count), Stage / Unstage / Discard, diff and merge layout switches. An inspector docked right puts the files above the diff |
| 700 px high | The sidebar and the Changes column scroll as a whole; the merge editor's body scrolls |
| 560 px high | Tighter Changes header and commit form, with icon-only actions |

- A saved size is what the user picked. Show a smaller one when it does not fit, never save it, and never switch a mode (dock side, diff view, merge layout) because of the width.
- A control reduced to its icon keeps its accessible name and its hint.
- Hints inside a scrolling pane must stay within it, or they are clipped or lengthen it.

## Icons

**lucide-react**, default **16px**, `strokeWidth` 1.75–2. Use for chrome (sidebar, branch, sync, theme, toolbar, changes, stash, inspector). History topology stays custom SVG.

### Pattern

- **Label + leading icon** for primary actions (`Button` with `icon`).
- **Icon-only** (`IconButton`) for dense chrome: sidebar toggle, new branch, branch history buttons, inspector dock.
- **Focus/hover hints:** every icon control sets `data-hint` and `aria-label` through [`hintAttributes`](../src/renderer/src/logic/hint-attributes.ts), which leaves the native `title` empty so two tooltips never show; a disabled control, where the CSS hint stays hidden, gets the text as `title`. CSS `.has-hint` shows a tooltip on `:hover` and `:focus-visible` so keyboard users get the same affordance as pointer users. Long hints wrap at 240px. Use `.has-hint-above` when the control sits at the bottom edge of a clipped region (e.g. toolbar tabs). Use `.has-hint-leading` (or row-action scoped rules) when the control sits in an `overflow: auto` list so the hint does not force a scrollbar.
- **Enter in dialogs:** a confirmation that is not destructive opens on its primary button and Enter confirms it from anywhere but another button, a link or a multi-line field. A destructive one opens on Cancel and is confirmed only from its own button. In form dialogs Enter in a single-line field submits (`submitOnEnter`). The rules are in [`dialog-enter.ts`](../src/renderer/src/logic/dialog-enter.ts).

### Chrome inventory

| Surface | Controls |
|---|---|
| Toolbar | History, Changes, Resolve conflicts, Search (in History), Sync (+ Fetch, Pull, Push or Publish branch, Push to), theme |
| Welcome | Add local, New, Clone, Connect accounts; Install Git and Check again without Git |
| History | Branch chip, Compare, Recovery, All / Current branch, Jump to HEAD |
| Changes | Stage / Unstage / Discard, List / Tree, file filter, Commit/Amend, Stash (+ options), stash View/Apply/Pop/Drop, Continue/Skip/Abort, Unstaged/Staged, diff toggles |
| Diff toggles | Syntax colors, word wrap, ignore whitespace, previous/next change, Inline / Side by side |
| Inspector | Copy SHA, Merge into current, Rebase onto, More, dock position, List / Tree, diff toggles |
| Sidebar | Collapse, Current branch tracking, branch filter, New branch, Fetch, branch history buttons and **⋯** menu, Worktrees |

## Theme

`AppPreferences.theme`: `system` | `light` | `dark`. Resolved to `document.documentElement.dataset.theme`, the Electron `BrowserWindow` background and `nativeTheme.themeSource`, which themes what CSS cannot reach: the window frame, title bar and Windows/Linux menu bar. Monaco uses `vs` in light and `gm-dark` in dark: `setupMonaco` defines it on top of `vs-dark` with the Dusk surfaces, soft diff tints, muted bracket pairs and a warm syntax palette (keywords plum, types teal, strings sage, numbers amber, comments italic stone).

**Text cursor:** `--cursor-text` is an explicit I-beam per theme — a dark stem with a light halo in light mode, the reverse in dark mode — used by Monaco editors and text fields. The system I-beam is an XOR cursor, and some GPU drivers (AMD on Windows 11) draw it solid white, which disappears on light surfaces.

## Components

Primitives in [`src/renderer/src/components/ui/`](../src/renderer/src/components/ui/):

| Component | Use |
|---|---|
| `Button` / `IconButton` | Primary, ghost, danger actions |
| `Input` / `Select` / `Field` | Forms |
| `Modal` | Backdrop + chrome |
| `Banner` | Error / warning / info |
| `ErrorText` | Error message in a `Banner`: a plain sentence for known Git errors, with Git's text behind **Details** |
| `ErrorBoundary` | Message with Try again and Copy details in place of a pane, dialog or window that failed to render; Reload window instead of Try again where only that helps (the window itself, or the editors' code did not load) |
| `Badge` / `RefPill` | Status and refs |
| `FileStatusDot` | Git status of a file in a list ([File status](#file-status)) |
| `SegmentedControl` | History/Changes, theme, Unstaged/Staged, diff view (Inline / Side by side) |

## Motion

Hover/focus: 120ms. Modal/panel opacity: 180ms ease-out. No bounce, no persistent glow.

## App mark

Packaging and window icon: charcoal rounded square (`#12110F`) with an ember (`#E85D04`) commit-node + graph lanes.

| Asset | Path |
|---|---|
| Source SVG | [`build/icon.svg`](../build/icon.svg) |
| PNG 1024 | [`build/icon.png`](../build/icon.png) |
| Windows ICO | [`build/icon.ico`](../build/icon.ico) |
| macOS ICNS | [`build/icon.icns`](../build/icon.icns) |
| Favicon SVG | [`src/renderer/favicon.svg`](../src/renderer/favicon.svg) |
| Favicon ICO | [`src/renderer/favicon.ico`](../src/renderer/favicon.ico) |

Regenerate all derived assets after editing the SVG:

```bash
npm run icons
```
