# Church Media Assistant

A Mac-based assistant that runs a Sunday worship service from a plan while a human supervises. It drives:
- PowerPoint lyric slides, following the singing;
- the Allen & Heath Qu-24 mixer;
- OBS scenes;
- QLC+ lighting.

The volunteer watches and presses **Go / Hold / Back** on a phone instead of operating every system by hand.

- Design and build order: [docs/SERVICE_AUTOPILOT_PLAN.md](docs/SERVICE_AUTOPILOT_PLAN.md)
- Notes for Claude Code: [CLAUDE.md](CLAUDE.md)

**Status:** planning. Next is build step 1, the connection-check scripts for PowerPoint, OBS, QLC+ and the Qu-24.

This project replaces the earlier Android app ([Qu-24_Simple_Sound](https://github.com/oscarkflin/Qu-24_Simple_Sound)). That app's Qu-24 protocol code will be reused here.
