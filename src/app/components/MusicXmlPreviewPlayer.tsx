import { useEffect, useMemo, useRef, useState } from "react";
import * as Tone from "tone";
import { Pause, Play, Square, Volume2 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Progress } from "@/app/components/ui/progress";

type PreviewNote = { time: number; pitch: string; duration: number; velocity: number };

function textOf(parent: Element, selector: string, fallback = "") {
  return parent.querySelector(selector)?.textContent?.trim() || fallback;
}

function parseMusicXml(xml: string): { notes: PreviewNote[]; tempo: number } {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("The recognized MusicXML is invalid.");
  const tempoNode = doc.querySelector("sound[tempo]");
  const perMinute = textOf(doc, "per-minute");
  const tempo = Math.max(30, Math.min(240, Number(tempoNode?.getAttribute("tempo") || perMinute) || 80));
  const notes: PreviewNote[] = [];
  const parts = [...doc.querySelectorAll("score-partwise > part")];
  if (!parts.length) throw new Error("No playable score parts were found in the MusicXML.");

  for (const part of parts) {
    let divisions = 1;
    let partCursor = 0;
    for (const measure of [...part.querySelectorAll(":scope > measure")]) {
      let cursor = 0;
      let previousOnset = 0;
      for (const child of [...measure.children]) {
        if (child.tagName === "attributes") {
          const nextDivisions = Number(textOf(child, "divisions"));
          if (nextDivisions > 0) divisions = nextDivisions;
        } else if (child.tagName === "backup") {
          cursor = Math.max(0, cursor - Number(textOf(child, "duration", "0")) / divisions);
        } else if (child.tagName === "forward") {
          cursor += Number(textOf(child, "duration", "0")) / divisions;
        } else if (child.tagName === "note") {
          const durationBeats = Number(textOf(child, "duration", "0")) / divisions;
          const isChordTone = Boolean(child.querySelector("chord"));
          const onset = isChordTone ? previousOnset : cursor;
          const rest = Boolean(child.querySelector("rest"));
          const pitchNode = child.querySelector("pitch");
          if (!rest && pitchNode && durationBeats > 0) {
            const step = textOf(pitchNode, "step", "C");
            const alter = Number(textOf(pitchNode, "alter", "0"));
            const octave = Number(textOf(pitchNode, "octave", "4"));
            const midi = (octave + 1) * 12 + ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as Record<string, number>)[step] + alter;
            const pitch = Tone.Frequency(midi, "midi").toNote();
            notes.push({ time: (partCursor + onset) * 60 / tempo, pitch, duration: durationBeats * 60 / tempo, velocity: 0.72 });
          }
          if (!isChordTone) {
            previousOnset = cursor;
            cursor += durationBeats;
          }
        }
      }
      partCursor += Math.max(cursor, Number(textOf(measure, "attributes > time > beats", "0")) * 4 / Number(textOf(measure, "attributes > time > beat-type", "4")) || 0);
    }
  }
  return { notes: notes.sort((a, b) => a.time - b.time), tempo };
}

export function MusicXmlPreviewPlayer({ musicXml, previewSeconds = 30 }: { musicXml: string; previewSeconds?: number }) {
  const parsed = useMemo(() => {
    try { return { value: parseMusicXml(musicXml), error: "" }; }
    catch (error) { return { value: null, error: error instanceof Error ? error.message : "Could not read this score." }; }
  }, [musicXml]);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const synths = useRef<Tone.PolySynth[]>([]);
  const partRef = useRef<Tone.Part<PreviewNote> | null>(null);
  const stopTimer = useRef<number | null>(null);

  const stop = () => {
    Tone.Transport.stop();
    Tone.Transport.cancel(0);
    partRef.current?.dispose();
    partRef.current = null;
    synths.current.forEach((synth) => synth.dispose());
    synths.current = [];
    if (stopTimer.current !== null) window.clearTimeout(stopTimer.current);
    stopTimer.current = null;
    setPlaying(false);
    setProgress(0);
  };

  useEffect(() => () => stop(), [musicXml]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setProgress(Math.min(100, (Tone.Transport.seconds / previewSeconds) * 100));
    }, 150);
    return () => window.clearInterval(timer);
  }, [playing, previewSeconds]);

  const start = async () => {
    if (!parsed.value) return;
    setError("");
    try {
      await Tone.start();
      stop();
      const synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "triangle" },
        envelope: { attack: 0.015, decay: 0.12, sustain: 0.45, release: 0.35 },
      }).toDestination();
      synth.volume.value = -9;
      synths.current = [synth];
      const events = parsed.value.notes
        .filter((note) => note.time < previewSeconds)
        .map((note) => ({ ...note, duration: Math.min(note.duration, previewSeconds - note.time) }));
      if (!events.length) throw new Error("No pitched notes were recognized in the first 30 seconds.");
      const part = new Tone.Part<PreviewNote>((time, note) => {
        synth.triggerAttackRelease(note.pitch, Math.max(0.08, note.duration), time, note.velocity);
      }, events).start(0);
      part.loop = false;
      partRef.current = part;
      Tone.Transport.seconds = 0;
      setPlaying(true);
      Tone.Transport.start("+0.05");
      stopTimer.current = window.setTimeout(() => stop(), previewSeconds * 1000 + 150);
    } catch (err) {
      stop();
      setError(err instanceof Error ? err.message : "Audio preview could not start.");
    }
  };

  if (!parsed.value) return <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700">{parsed.error}</div>;

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-primary/10 p-2 text-primary"><Volume2 className="size-4" /></span>
          <div><p className="text-sm font-semibold">30-second score preview</p><p className="text-xs text-muted-foreground">{parsed.value.notes.length} recognized notes · {parsed.value.tempo} BPM</p></div>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => playing ? stop() : void start()}>{playing ? <><Pause className="mr-2 size-4" />Pause</> : <><Play className="mr-2 size-4" />Play 30s</>}</Button>
          <Button type="button" size="icon" variant="ghost" aria-label="Stop preview" onClick={stop}><Square className="size-4" /></Button>
        </div>
      </div>
      <Progress value={progress} />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">All recognized score parts play together in sync. Review the notation before using this as a final performance reference.</p>
    </section>
  );
}

export default MusicXmlPreviewPlayer;
