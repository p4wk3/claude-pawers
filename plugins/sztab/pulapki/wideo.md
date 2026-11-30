# Video tooling (DaVinci Resolve scripting)

## vd-1 — Resolve scripting API traps
Symptom: endless title rippling the timeline; stills ignore endFrame; PNG with leading digit = media offline; `AddTake` returns False; re-render with same name not refreshed.
Cause: `InsertFusionTitleIntoTimeline` on populated timeline; PNG digit prefix = sequence; Deliver page active; `CloseProject` always saves; 21.1.2 `SetPosition`/`MoveItems` broken, `SetLeftOffset` destroys clip.
Fix: `ExportProject` to .drp before mutating; titles only on empty timeline with in/out; `clip.SetMarkInOut` for stills, no leading digits; `OpenPage('edit')` before `AddTake`; render under new name + `ReplaceClip`.
Tags: davinci-resolve, video, python, scripting · verified: 2026-11
