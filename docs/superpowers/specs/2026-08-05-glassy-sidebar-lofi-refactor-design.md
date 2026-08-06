# Glassy Sidebar and Lo-fi Hierarchy Refactor

**Date:** 2026-08-05
**Status:** Approved direction from user handoff
**Repository:** `/home/kaio/Dev/job-on-a-map`

## Goal

Move the existing result/detail sidebar closer to the supplied lo-fi drawing without treating every sketched field or state as a product requirement.

The refactor keeps JOAM's current behavior and data contract while changing the desktop rail's material, density, grouping, and hierarchy:

- default shadcn Slate tokens in light mode
- an 80%-opaque glass rail with backdrop blur
- company-level visual grouping
- flatter, denser job rows
- a focused-company header that integrates the compact 3D preview
- an expanded detail surface that uses the same glass material and keeps the 16:9 Aerial View surface directly under the company identity

The persistent Google map remains on the right. The rail does not become a floating overlay over the full map in this pass.

## Source interpretation

The lo-fi is structural guidance, not a field checklist.

Use:

- company header over one or more role rows
- compact role hierarchy
- small recency/source metadata
- a wider expanded mode
- an Aerial View architectural flyover attached to expanded company context
- visible separation between role summary and deeper detail

Do not add:

- compensation when the source does not provide it
- inferred experience requirements
- fabricated job descriptions
- a workplace-policy label without source data
- new collapsed/default/more-details state machines
- building search
- commute estimates

The canonical posting remains authoritative.

## Visual thesis

A light Slate apartment-search rail made from frosted glass: restrained border, blur, high text contrast, compact editorial rows, and one strong architectural aperture.

This is not a generic translucent SaaS card stack. The rail is the material surface; company groups and role rows should use less nested chrome than the current implementation.

## Desktop composition

### Workspace

Keep the existing two-column desktop workspace and width transition:

- result mode: `minmax(380px, 40%)` rail plus persistent map
- detail mode: `minmax(460px, 48%)` rail plus persistent map

The left `aside` becomes the glass surface:

- `bg-background/80`
- `backdrop-blur-xl`
- subtle Slate border
- restrained right-edge shadow
- transparent child scroll surfaces

The rail remains a separate grid column. Map hit targets and marker geometry do not move under an overlapping panel.

### Result mode

The rail contains company groups rather than a sequence of unrelated job cards.

Each group has:

1. company logo
2. company name
3. curated office address
4. matching-job count
5. one or more role rows

The group is one coherent surface. Role rows are separated by dividers and hover/focus state rather than individual heavy card borders and shadows.

Unfocused company groups use compact headers. The focused company uses the existing focused-company header with a compact 3D preview aligned at the right.

### Focused-company header

Replace the current Alert-like appearance with a compact header band that resembles the lo-fi's company header:

- logo and identity at left
- office address below identity
- job count close to the company name
- compact 80px 3D aperture at right
- clear action in the upper-right corner
- background no more opaque than the surrounding group surface

The compact preview remains desktop-only and mounts only for the focused company.

### Job rows

Role rows prioritize:

1. title
2. publication age/date when available
3. source location label
4. explicit office-anchor label
5. canonical posting link
6. detail action

Use the current source data exactly. A row must not imply salary, seniority, experience, or office policy beyond the source.

Interaction:

- the title and non-interactive row surface open details
- the canonical posting link remains a distinct outbound action
- hover and keyboard focus share the existing company-highlight ownership
- focus-visible state is obvious against translucent backgrounds
- reduced motion disables transform transitions

### Detail mode

The desktop detail panel uses the same glass material rather than switching to an opaque paper card.

Order:

1. Back to results
2. company identity
3. 16:9 Aerial View video/status surface
4. job title and source badges
5. posting location, office anchor, and publication metadata
6. provenance/omission note
7. canonical posting action
8. related listings at the office anchor
9. capture date

The Aerial View surface stays directly beneath company identity, matching the lo-fi's expanded architectural preview seam while preserving the surrounding hierarchy.

Related jobs become compact rows separated by dividers. They do not introduce a second card system.

## Mobile behavior

Do not render the compact live 3D preview in mobile result mode.

Mobile keeps its existing list/map toggle, drawer, and detail sheet. Shared job-row hierarchy may become denser, but mobile surfaces remain opaque enough for legibility because the map is not persistently behind the list.

The mobile job-detail sheet does not gain the Aerial View surface in this pass.

## Material and tokens

Use the current shadcn Slate semantic tokens:

- `background`
- `foreground`
- `card`
- `muted`
- `muted-foreground`
- `border`
- `primary`
- `ring`

No new color palette is introduced.

The glass contract is:

```text
background opacity: 80%
backdrop blur: xl
border: Slate semantic border
shadow: low-contrast, right edge only
```

Fallback behavior when backdrop filters are unsupported must remain readable through the 80%-opaque background alone.

The Google map explicitly remains in light color mode.

## Motion

Keep motion restrained:

- existing rail-width transition
- subtle role-row hover/focus background transition
- no entrance animation
- no new animation dependency
- no animated glass shimmer
- reduced-motion contract remains authoritative

## Component boundaries

### `DesktopWorkspace`

Owns the glass rail shell and result/detail width transition.

### `JobList`

Owns company grouping and transparent scroll composition.

### `CompanyFocusBanner`

Becomes the focused-company header band. It remains responsible for compact 3D preview activation and clear-company action.

### `JobCard`

Gains a grouped-row presentation for list usage while preserving semantic actions, highlight callbacks, and detail selection.

### `DesktopJobDetailPanel`

Becomes a transparent/glass-aware detail composition with reordered company/Aerial View/job hierarchy.

### `RelatedJobList`

Uses compact divider-separated rows within the detail panel.

No map, data-repository, URL-state, or mobile navigation interface changes are required.

## Accessibility

- Rail and grouped rows retain semantic `aside`, `section`, `article`, heading, button, and link structure.
- Every company group has an accessible name.
- Role title buttons retain full job titles.
- Canonical links remain independently focusable.
- Glass opacity and text tokens must pass axe serious/critical contrast checks.
- Focus-visible rings must remain visible over both glass and map-adjacent edges.
- Detail close/back restores focus to the originating job control.
- 320px mobile width must not overflow horizontally.

## Testing

### Unit/component

Cover:

- company group header and matching count
- focused header mounts exactly one compact preview only when enabled
- row surface and title activate details
- canonical link does not trigger detail selection
- keyboard-owned highlight survives pointer leave
- detail hierarchy places `[data-aerial-view-root]` after company identity
- related-list selection remains intact

### Browser

Verify:

- desktop rail computed background is approximately 80% opaque and has backdrop blur
- result and detail rail geometry remain within expected widths
- focused results and Back contain exactly one compact 3D root and no Aerial View root; detail contains exactly one Aerial View root and no 3D root
- compact preview is absent from mobile layout
- 320px layout has no horizontal overflow
- axe has no serious or critical findings in list and detail states
- fresh desktop/detail/mobile screenshots use the light Slate glass material

## Non-goals

- full-map overlay rail
- draggable or resizable rail
- accordion company groups
- new filters
- compensation or experience inference
- job-description ingestion
- mobile Aerial View preview
- map-provider changes
- backend or data-pipeline changes

## Acceptance criteria

- Desktop result and detail rails use an 80%-opaque light Slate background with backdrop blur.
- Company results read as grouped company sections with role rows, not isolated card stacks.
- Focused-company compact 3D and expanded-detail Aerial View placements match the approved compact/wide seams.
- Existing list, detail, related-job, map, Street View, and canonical-link flows still work.
- No unsupported job facts appear.
- Standard unit, lint, typecheck, build, Playwright, axe, and rendered geometry checks pass.
- Fresh screenshots show no clipping, unreadable contrast, or accidental dark-mode remnants.
