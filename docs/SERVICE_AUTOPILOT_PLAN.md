# Service Autopilot — plan (revised Nov 22, 2026)

## Why we're rethinking
The Android app (Sunday Sound 0.8.1-pilot, repo `oscarkflin/Qu-24_Simple_Sound`) turned out hard to use. It gave the volunteer simpler buttons, but the volunteer was still the operator: knowing when to switch, which mode to tap, plus connect / enable / calibrate steps. The hard part is the decisions and the timing, not the buttons.

## The idea
The assistant **runs the service from a plan**; a human **supervises**.

- Before Sunday, build a **cue sheet**: Countdown, Song 1, Song 2, Announcements, Sermon, Response, Benediction. Each cue bundles slides + mic mutes + OBS scene + lighting cue.
- During the service, the assistant tracks where we are, advances lyric slides, and proposes the next cue.
- The supervisor has three buttons on a phone/iPad: **Go** (fire next cue), **Hold** (freeze automation), **Back** (return to the previous cue's state).

### Autonomy by risk
| Action | Who |
|---|---|
| Advance lyric slides *within the current song* | Assistant, automatically (after it passes shadow testing) |
| Jump between song sections (chorus repeat, back to V1…) | Assistant after hearing the next section start; operator can tap the section to jump sooner |
| Section change (worship → sermon), incl. mic mutes | Assistant proposes; human can cancel during a 5-second countdown |
| Sermon slides | **Pastor only**, with his clicker. The assistant never sends slide commands during the sermon |
| Level nudges ("pastor got quieter") | Suggestion only |
| Mute all, gain, EQ | Human only |

## Booth equipment (as of Nov 2026)
- **Allen & Heath Qu-24** (firmware 1.97 reported). Network control via MIDI over TCP, port 51325.
- **Mac mini (Intel)**: OBS streaming + **QLC+** lighting. OBS gets its audio from a separate feed, which is the livestream mix.
- **MacBook (Intel)**: **Microsoft PowerPoint for Mac** slideshow. Lyrics and the pastor's sermon slides both run here; the pastor advances his slides with a clicker. Exact model/age to be evaluated later.

## Architecture
```
Phone/iPad (Go · Hold · Back · section pad) ──► MAC MINI (brain, light work only)
                                   • cue runner (deterministic script)
                                   • section detector (Qu-24 MIDI meters)
                                   • Haiku for judgment calls (optional, needs internet)
                                   ├─► Qu-24     MIDI over TCP: meters in, mutes out
                                   │             (port from Qu-24_Simple_Sound: sound-ui/lib/qu-protocol.ts,
                                   │              qu-session.ts, meter decoder)
                                   ├─► OBS       obs-websocket: scenes, source mutes
                                   ├─► QLC+      web/websocket API or OSC: cues/functions
                                   └─► MacBook   background helper → AppleScript → PowerPoint
                                                 (go to slide N, read current slide)

Livestream audio ──► LYRIC FOLLOWER (on the MacBook; see "Lyric follower")
                     speech recognition + match to the lyric map → "go to slide N"
```

Two "senses," with no new wiring for v1:
1. **Qu-24 MIDI meters → which part of the service we're in.** MIDI carries channel levels, not sound. That's enough to tell "pastor mic active, band quiet" or "music stopped," but not which lyric line is being sung.
2. **Livestream audio (the feed OBS already gets) → where we are in the lyrics.** macOS lets two apps read the same input; OBS is unaffected. Qu-24 USB to the Mac mini is optional, only needed if accuracy on the full stream mix is poor.

### Role of AI
1. **Planning (before Sunday, large model):** read the week's .pptx and song list, label song sections, write the cue sheet. A human reviews and approves it.
2. **Running (live, no AI):** Go fires a cue exactly as written. It's instant, repeatable, and works without internet.
3. **Judgment (live, Haiku, optional):** suggests transitions ("pastor said 'let's pray'") and turns typed requests into actions from a short approved list. A safety layer checks every proposal before anything reaches a device. Never send an LLM instruction straight to the mixer. If the internet drops, only suggestions are lost.

Meters, speech recognition and lyric matching are plain code and local models, not LLMs.

## PowerPoint setup
PowerPoint for Mac is sufficient: the system only needs **go to slide N**, **read the current slide**, and **read slide text/notes** (read from the .pptx file before the service). Song sections and arrangement logic live in our system, not in PowerPoint.

Rules for the deck:
- **One file for the whole service, sermon included.** The pastor's slides are merged into the same deck. There's no file switching, so the clicker always works and the projector never flashes the desktop.
- **Merge deadline.** If the pastor changes slides late, re-merge and re-read the deck before the service. Check formatting after merging, since pasted slides can lose their theme.
- **Buffer slides.** Put a blank/black slide after the pastor's last slide, so an extra clicker press doesn't land on the next song's lyrics.
- **Transitions set to "None"**, so jumps appear instantly.
- **No editing during the slideshow.** Edits break the lyric map; change before the service and re-read.
- **Section labels.** The system detects most sections from repeated slide text; for anything ambiguous, put V1 / C / V2 / B / Tag in the slide notes.
- **One-time setup:** allow macOS Automation for the helper to control PowerPoint.

### Sermon handoff (same deck, pastor's clicker)
| Moment | Operator | System |
|---|---|---|
| Into sermon | Press Go (Sermon) | Jump to the pastor's first slide, make sure the PowerPoint slideshow is the frontmost window, turn the lyric follower off, pastor mic on, OBS/lights to sermon |
| During sermon | Nothing | **Read-only.** May show "pastor on slide 5 / 20" on the phone. Sends no slide commands, even if speech sounds like a lyric |
| After sermon | Press Go (Response) | Jump to the response song's first slide, lyric follower back on |

Focus warning: the clicker sends keystrokes to the **frontmost window**. During the sermon:
- the MacBook helper runs in the background and never takes focus;
- nobody should click on other apps on the MacBook;
- the phone has a **"Bring slides to front"** button in case the clicker stops responding.

## Lyric follower

### Before Sunday: lyric map
- Read every slide's text from the .pptx.
- Mark which slides belong to which song and **section** (V1, C, V2, B, Tag). Mark title/blank/announcement/sermon slides as excluded from auto-advance.
- For each section, compute **how many opening words/characters are needed to tell it apart** from the other sections of the same song.
- Normalize Chinese to one script (OpenCC) for both slides and recognition output; the models usually output Simplified.

### Speech recognition model (Intel Macs)
- **Primary: SenseVoice-Small** (FunASR, open source). It handles Mandarin, Cantonese and English in one model, is fast on CPU, and is much more accurate than Whisper for Mandarin. Run via sherpa-onnx or the GGUF/llama.cpp build.
- **Fallback: sherpa-onnx streaming Zipformer zh-en.** Lighter, true streaming and lower latency, but less accurate.
- **Not Whisper.** It's slow and weaker for Chinese on Intel CPUs.
- Decide by running both on last Sunday's recording on the Intel MacBook, measuring CPU use, flip accuracy and timing.

### Timing
- **Recognize every 1 second, over the last ~3 seconds of audio** (overlapping windows). Average detection delay is about 1–1.5 s, versus about 2.5 s for plain 3-second chunks.
- The target is every flip within ±1 s of the ideal moment; the offline test reports this.

### Two-level flip logic
A song is **sections** (order can change live) made of **slides** (order fixed inside a section).

1. **Inside a section: predict and flip early.**
   - Measure line durations from earlier lines (the song's tempo).
   - Flip about 1 s before the last line of the slide ends, the way a good operator does.
2. **Between sections: listen, then jump.**
   - Hold on the section's last slide.
   - When the next section starts, match the opening words to a section and jump to that section's first slide, about 1–1.5 s after the singing starts.
   - The planned arrangement (e.g. V1 C V2 C B C) only gives a slight preference; what's heard decides.
   - Ambiguous openings wait for enough distinguishing words (computed in prep).
3. **Operator section pad** on the phone: `[V1] [C] [V2] [B] [Tag]`, plus "planned next: C". Tapping jumps immediately; recognition corrects it if it was wrong. This is where the supervisor adds the most value.
4. **Safety rules:**
   - never leave the current song (Go owns song-to-song moves);
   - no vocals on the meters (intro, instrumental) → don't move;
   - not sure → don't flip;
   - a manual flip by the operator always wins, and the follower re-syncs from PowerPoint's current slide;
   - the follower is off during the sermon range.
5. **Possible later addition:** spoken cues from the worship leader ("再一次", "chorus") during instrumentals.

### Operator phone screen (lyrics)
Shows:
- live status and an auto-advance on/off indicator;
- the current song and section;
- what was heard, with confidence;
- the current song's slide strip;
- the predicted next flip.

Buttons: Previous / Next, Pause auto-advance, the section pad, and Go for the next cue.

## Build order
1. **Connection checks** (scripts):
   - PowerPoint on the MacBook: go to slide N and read back the current slide;
   - sermon handoff: jump to the pastor's first slide, confirm the clicker works, jump back to the response song;
   - OBS scene switch;
   - QLC+ cue;
   - Qu-24: read meters, then one supervised mute with readback.
2. **Cue runner.** Cue sheet file + Go/Hold/Back web page. No AI, no detection. Try it at a rehearsal, then use it in a real service.
3. **Section detector (MIDI meters).**
   - Shadow mode for 1–2 services, logging proposals against what the human pressed.
   - Then turn on proposals with the 5-second cancelable countdown.
4. **Lyric follower.**
   - Offline: last Sunday's OBS recording + that week's deck on the Intel MacBook. Compare SenseVoice vs Zipformer: CPU, correct/wrong flips, average early/late seconds.
   - Shadow mode during a service: log intended flips vs the operator's actual flips (read from PowerPoint).
   - Then auto-advance inside sections, with listen-then-jump between sections and the section pad.
   - If accuracy is poor, add a vocal-only feed (spare Mix out or Qu-24 USB). If speed is poor, try cloud recognition or Apple Silicon hardware.
5. **Haiku helper.** Transition suggestions from speech plus typed requests mapped to approved actions.
6. **Weekly planner.** Setlist + deck in (including the merged sermon slides), section labels + cue sheet out, for approval.

## Open issues / risks
- **Intel-only hardware.** Recognition speed on the Intel MacBook is unproven; the step 4 offline test measures it. Evaluate the MacBook model.
- **Sung lyrics over a full band mix.** Accuracy is lower than for speech benchmarks; matching only needs a few words per line, but this must be measured.
- **PowerPoint scripting reliability.** AppleScript control can be fragile across PowerPoint updates; step 1 verifies it. If it keeps failing, consider dedicated worship software (ProPresenter, FreeShow), at the cost of changing the team's workflow.
- **Late sermon slides.** The merge needs a cutoff time, and someone has to re-merge late changes.
- **One control connection.** The Qu-24 allows only one TCP MIDI control client at a time. The brain holds it on Sunday, so decide what happens with Qu-Pad.
- **Real hardware writes are still unverified.** Oct 18 only confirmed discovery and reading the desk. The step 1 supervised mute is the gate.
- **Meter thresholds.** "Pastor talking" and "music stopped" levels must be tuned from real service logs (shadow mode).
- **Post-fader sends.** If the livestream (Mix 9-10) is post-fader, main fader moves also change the stream. Check at the desk.

## Reused from the Android project
The Qu-24 protocol code, readback checks, Undo rules, the meter decoder and the diagnostic-report approach (repo `oscarkflin/Qu-24_Simple_Sound`, folder `sound-ui/lib/`) carry over to the Mac mini as the safety layer under the cues. The phone app itself is shelved.
