# 1. Media: data channels only, no audio or video

## Context

Groups already meet in Zoom, Meet or Teams. Audio/video in this app would need an SFU,
TURN capacity we cannot afford on the free tier, and a second place for people to mute
themselves badly.

## Decision

The app moves **data** over WebRTC data channels and nothing else. Voice and video stay in
the meeting tool the group already uses.

## Consequences

- Group sizes in the dozens are realistic and no SFU is needed.
- The UI has to work as a companion to a call (see the "companion mode" in the roadmap),
  not as a standalone call app.
- Any future audio/video goes through the backlog rule of a mesh of six or fewer peers.
