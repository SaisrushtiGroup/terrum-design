# Pascal Editor

The standalone web editor and AI-assisted building workspace built on `@pascal-app/editor`.

## Language

**Chat Column**:
The persistent, resizable sidebar column alongside the side menu where the active conversation is displayed whenever no tool panel is open.
_Avoid_: Chat drawer, chat modal

**Chat Thread**:
A named conversation listed under Chat in the side menu and opened in the Chat Column.
_Avoid_: Session, room, channel

**Agent Run**:
A single assistant execution inside a Chat Thread, carrying its Mode, Effort, step summary, duration or stopped status, and credit usage.
_Avoid_: Job, completion, inference

**Mode**:
The agent persona or workflow selected in the composer and shown on each Agent Run (for example, `Architect`).
_Avoid_: Model, agent type

**Effort**:
The reasoning or depth level paired with a Mode (for example, `Medium`).
_Avoid_: Quality, tier
