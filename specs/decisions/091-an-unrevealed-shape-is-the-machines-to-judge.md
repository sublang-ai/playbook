<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-091: An Unrevealed Shape Is the Machine's to Judge

## Status

Accepted (2026-10-12); revised (2026-12-09).
Amends [DR-089](089-judge-replies-take-the-machines-shapes.md).
Amended by [DR-123](123-check-the-outcome-before-delivery.md).

## Context

- Before this decision, the runtime enforced a string before delivery when its probe of the compiled machine revealed no shape for a semantic field.
- The probe's record could not tell a field the machine admits as a string from a field no sample revealed: both were left out, and both were enforced as strings.
- A guard that reads context the probe's sample does not satisfy, throws, or sits beyond the probe's field limit reveals nothing, so the runtime refused the judge's list, corrected it into a string, and delivered a string the machine itself refuses: the step failed as a runtime defect after its commit stood.
- A run of the ten-team simulation failed with exactly these symptoms at a list-typed `committed` outcome; its installed artifact bundled an engine from before DR-089 that enforced a string everywhere, and DR-089's fallback reproduces them wherever the probe reveals nothing.

## Decision

- The probe records the shape it finds for every semantic field, a string included.
- A field whose shape the probe does not reveal has no recorded shape: any JSON value there passes the shape check, leaving admission to the machine's own guard under [DR-123](123-check-the-outcome-before-delivery.md).
- A recorded shape, a string included, stays enforced with DR-089 §1's validation error and correction; the judge prompt names each recorded non-string shape and otherwise shows the authored placeholder, or `<value>` where none was authored and no shape is recorded, never `<string>` for a shape it does not know.

## Consequences

- A reply the machine admits is delivered on the first judge reply even where the probe could not read the machine.
- An artifact whose registry module bundles an earlier engine keeps that engine's rule until it is rebuilt.
