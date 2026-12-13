# Design doc: <name>

<!--
How to use this template: copy it, keep the sections in this order, and replace every italic prompt with your own
words. Delete each prompt once its section is written. If a section doesn't apply, say so in one line instead of
removing it.
-->

| | |
|---|---|
| Status | Draft, In review, Approved, Building or Shipped |
| Author | |
| Reviewers | |
| Last updated | YYYY-MM-DD |
| Links | Tracker item, PRs, related docs |

## Exec summary

_Five sentences or fewer, for someone who reads nothing else. Say what the problem is, what we'll do about it, and
what it costs in effort and risk. End with what you need from the reader: approval, or a list of decisions, each with a
recommended answer._

## Background

_Describe what exists today and why it isn't enough. Quote the request in the asker's own words, with its date. Link
the code, data or past decisions a reader needs, and explain any term a newcomer wouldn't know._

## Scope

**In scope**

- _Each thing this design delivers, one bullet each, written as an outcome someone could check._

**Out of scope**

- _Each thing a reader might expect that this design doesn't do, and where it goes instead: later, another doc, or
  never._

## High-level proposal

_Describe the design in a few paragraphs a non-engineer can follow: the main parts, how they fit together, and what
changes for the person using the app._

_Include at least one diagram showing the parts and how data or the person moves between them. In Markdown, use a
Mermaid block. In a Claude Doc, use its diagram block. Label every arrow with what moves along it._

```mermaid
flowchart LR
  person[Person] -->|"taps, types"| app[App on the device]
  app -->|"changes, when online"| server[(Sync server)]
  server -->|"other devices' changes"| app
```

## Detailed design

_Give enough detail for someone else to build it. Cover each of these that applies, under its own heading:_

- _**Data:** what's stored, where, and how it syncs, and how older app versions treat it._
- _**Behaviour:** each flow step by step, including errors, offline use and Undo._
- _**Interfaces:** the APIs, components and settings this adds or changes, by name._
- _**Security and privacy:** who can see what. Nothing secret goes in the repo._
- _**Performance:** the cost on a five-year history, and the budget it must meet ([performance.md](performance.md))._
- _**Testing:** the unit, browser, iPhone and staging tests that prove it, written before the code._
- _**Rollout:** the PRs in merge order with their effort, and how to undo the change._

## Mocks and screenshots

_Show every screen that changes, drawn with the app's design system ([design.md](design.md), `tokens.css`): phone and
desktop, light and dark. Show the states that matter, such as empty, typical, full, an error, and the largest text
size. Once it's built, use screenshots of the real app instead. Give each image a one-line caption saying what to look
at, and put it next to the text it illustrates._

## Alternatives considered

_List each real option you weighed, including doing nothing. Give each one this shape:_

### Alternative 1: <name>

**High-level proposal.** _How it would work, in a few sentences. Add a diagram or mock if that's the quickest way to
see the difference._

**Why not.** _The specific reason it lost to the proposal: cost, risk, a worse experience, or a scope it can't meet._
