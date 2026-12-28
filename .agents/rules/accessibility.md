# Accessibility

## Purpose

Build in accessibility as you work on the feature.

Target WCAG 2.2 AA behavior for Web UI.

CLI output should also remain understandable without relying on color alone.

## Native Semantics

Prefer native elements:

- button for actions
- link for navigation
- labels for form fields
- meaningful headings/landmarks/lists

ARIA supplements semantics; it does not repair the wrong interaction model.

## Keyboard and Focus

Every meaningful Web action must work without a pointer.

Text fields show focus with the caret and a stronger soft edge. Never add a focus ring to a text field. Keep the keyboard focus ring on all other controls.

Verify:

- logical tab order
- visible focus
- Escape/dismiss behavior
- focus containment/restoration for overlays
- no keyboard traps
- no hover-only functionality

## Names and State

Controls need accessible names.

Expose important selected/expanded/invalid/busy/disabled state semantically.

Do not rely only on color/icon/motion.

## Motion

Respect `prefers-reduced-motion`.

No important state or navigation may require animation to understand.

## Zoom/Reflow

Changed UI should remain usable at narrow mobile widths and 200% zoom/reflow.

## CLI/Terminal

Terminal UI must degrade without color.

Diffs/warnings/success/failure need textual markers/labels in addition to color.

Do not use animation/spinners as the only indication of important state.

## Testing

Automated tests are useful but do not prove keyboard/focus/screen-reader behavior.

When interaction warrants it, perform runtime/manual checks and state what was actually verified.

## Principle

Users must be able to perceive, reach, understand, and operate the feature without perfect vision or pointer input.
