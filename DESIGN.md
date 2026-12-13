# DESIGN.md — Inventra Editorial Precision System

## Aesthetic Direction
Inspired by **Foldline** (`foldline.co`): Swiss editorial clarity meets industrial operational tooling. Every screen is built for fast scanning, clean tabular precision, and direct action — never generic SaaS fluff or AI-generated visual noise.

## Liveliness Dials
- **MOTION: 2** — Tactile, crisp transitions (`180ms cubic-bezier(0.22, 1, 0.36, 1)`) for hover states, active indicators, drawers, and modals. Zero endless pulses, shimmers, or decorative loops. Always honor `prefers-reduced-motion: reduce`.
- **DENSITY: 2** — Operational clarity: dense, aligned data tables paired with generous form and modal breathing room.
- **RHYTHM: 2** — Asymmetric functional hierarchy: decisive primary action, real-data KPI strip, purposeful charts paired with concrete questions, and clean flat panels.

## Color System (Strict Palette Cap)
- **Canvas Ground (`--bg`)**: `#f6f7f8` — warm editorial stone-white ground.
- **Surface (`--surface`)**: `#ffffff` — flat content panels separated by hairline rules.
- **Surface Muted (`--surface-2`)**: `#f1f3f5` — secondary inputs, table headers, quiet tracks.
- **Ink Primary (`--text`)**: `#0c1118` — high-contrast primary text and primary dark anchors.
- **Ink Secondary (`--text-muted`)**: `#525e6f` — accessible secondary metadata (WCAG AA on white).
- **Hairline Border (`--border`)**: `#e2e6ec` — crisp 1px architectural divider (`--border-strong: #cfd6e0`).
- **Navigation Shell (`--sidebar-bg`)**: `#0c1118` — deep obsidian architectural rail with sharp active bar indicator.
- **Primary Brand Accent (`--primary`)**: `#0b7d72` (`--primary-hover: #08655c`, `--primary-soft: #e8f5f3`) — deliberate industrial teal for primary actions, active focus, and Inventory anchors.
- **Foldline Signal Accent (`--signal`)**: `#e8481c` (`--signal-soft: #fff1ed`) — Foldline-inspired vermilion signal reserved for high-priority alerts, destructive/disposed/out-of-stock states, and critical visual markers.
- **Asset Mode Anchor (`--asset-ink`)**: `#0c1118` solid ink with `#e8481c` / `#0b7d72` crisp markers — no blue-to-teal gradients.

## Typography
- **Headings / Display**: `Manrope`, tight tracking (`-0.03em`), strong architectural weights (`700`–`800`), line-height `1.15`–`1.25`.
- **UI / Body**: `DM Sans`, `13.5px`–`14px` base, line-height `1.5`, crisp antialiasing.
- **Technical / Data / Codes**: `JetBrains Mono` / `ui-monospace` with `font-variant-numeric: tabular-nums` on every asset code (`A-001`), SKU, KPI value, currency, and date.
- **Micro Labels**: `11px` uppercase, `0.07em` letter-spacing, weight `600`, muted ink — never redundant pill badges above headings.

## Surface, Elevation & Radius Discipline
- **Flat by default**: Cards, KPI blocks, tables, and panels sit flat on the ground (`box-shadow: none`) bounded by `1px solid var(--border)`.
- **Shadow only for floating layers**: Modals, popovers, dropdown menus, and toasts receive crisp layered shadow (`0 16px 40px rgba(12, 17, 24, 0.12)`).
- **No gradient noise**: Zero multi-color gradients on buttons, badges, prefixes, or brand marks. Zero glassmorphism blur spam, zero neon glow.
- **Controlled Radii**:
  - `4px`–`6px`: badges, status chips, code tags, small icon buttons
  - `8px`: buttons, inputs, selects, segmented switches
  - `12px`: cards, tables, modals, panels

## Anti-Slop Guardrails
1. No generic AI icons (`Sparkles`, magic wands) on functional controls or auto-code badges.
2. No decorative arrows (`→`) appended to button labels unless indicating directional navigation.
3. No nested box-inside-box stacking where whitespace and a 1px divider suffice.
4. No placebo controls: every button, filter, search input, and export action executes real work.
5. No fabricated stats or fake activity feeds: every chart and KPI renders live backend data with honest empty states explaining what to do next.
6. Every form field uses clear label-to-input rhythm, accessible contrast, and visible `:focus-visible` outline.
