"use client";

/**
 * What a powered bench shows and says, drawn on the drawing from the lab's run state only:
 * sound rings on a buzzer that is sounding, a servo horn at the commanded angle, the lines a
 * display is told to show. Nothing is drawn for an output the lab did not compute, and no part is
 * named: the lab's maps (buzzers, servos, displays) say which parts they are.
 */
import { useEffect, useRef, useState } from "react";
import type { RunState } from "../../src/lab";
import { bodyBox } from "../../src/render/breadboard/breadboard-view";
import type { Box } from "../../src/render/breadboard/geometry";
import type { BuildGuide, PartPlacement } from "../../src/render/guide";
import type { Library } from "../../src/parts";

/** True while a beep pattern is in its "on" half; always true for a steady tone or no pattern. */
export function useBeat(pattern: { on_ms: number; off_ms: number } | null): boolean {
  const [on, setOn] = useState(true);
  const on_ms = pattern?.on_ms;
  const off_ms = pattern?.off_ms;
  useEffect(() => {
    if (on_ms === undefined || off_ms === undefined || on_ms <= 0 || off_ms <= 0) return;
    let live = true;
    let timer = 0;
    const step = (next: boolean) => {
      if (!live) return;
      setOn(next);
      timer = window.setTimeout(() => step(!next), next ? on_ms : off_ms);
    };
    step(true);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [on_ms, off_ms]);
  return pattern === null ? true : on;
}

/**
 * A tone through WebAudio while `sounding`. The audio context is made on the first tap anywhere on the page
 * (browsers refuse sound before one), so nothing ever plays by itself.
 */
export function useTone(sounding: boolean, muted: boolean): { armed: boolean } {
  const ctx = useRef<{ ac: AudioContext; gain: GainNode } | null>(null);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const arm = () => {
      if (ctx.current !== null) return;
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC === undefined) return;
      try {
        const ac = new AC();
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = "square";
        osc.frequency.value = 2700;
        gain.gain.value = 0;
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start();
        void ac.resume();
        ctx.current = { ac, gain };
        setArmed(true);
      } catch {
        // No audio here: the rings still show.
      }
    };
    window.addEventListener("pointerdown", arm, { once: true });
    return () => window.removeEventListener("pointerdown", arm);
  }, []);
  useEffect(() => {
    const c = ctx.current;
    if (c === null) return;
    c.gain.gain.setTargetAtTime(sounding && !muted ? 0.04 : 0, c.ac.currentTime, 0.01);
  }, [sounding, muted, armed]);
  useEffect(() => () => {
    const c = ctx.current;
    ctx.current = null;
    if (c !== null) void c.ac.close();
  }, []);
  return { armed };
}

export function OutputMarks({ parts, guide, library, run, beat }: { parts: readonly PartPlacement[]; guide: BuildGuide; library: Library; run: RunState; beat: boolean }) {
  return (
    <g pointerEvents="none" data-testid="output-marks">
      {parts.map((p) => {
        const box = bodyBox(p, guide, library);
        if (box === null) return null;
        const bz = run.buzzers.get(p.ref);
        if (bz?.sounding === true) return <Rings key={p.ref} ref_={p.ref} box={box} beat={beat} />;
        const sv = run.servos.get(p.ref);
        if (sv !== undefined && sv.angle_deg !== null) return <Horn key={p.ref} ref_={p.ref} box={box} angle={sv.angle_deg} />;
        const ds = run.displays.get(p.ref);
        if (ds !== undefined) return <Screen key={p.ref} ref_={p.ref} box={box} lines={ds.lines} />;
        return null;
      })}
    </g>
  );
}

function Rings({ ref_, box, beat }: { ref_: string; box: Box; beat: boolean }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const r0 = Math.max(box.w, box.h) * 0.5;
  return (
    <g data-testid={`rings-${ref_}`} opacity={beat ? 1 : 0.25}>
      <circle cx={cx} cy={cy} r={r0 * 0.9} fill="#ff9d1f" opacity={0.18} />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={cx} cy={cy} r={r0} fill="none" stroke="#ff9d1f" strokeWidth={2.6}>
          <animate attributeName="r" values={`${r0};${r0 * 2.1}`} dur="1.1s" begin={`${i * 0.36}s`} repeatCount="indefinite" />
          <animate attributeName="opacity" values="1;0" dur="1.1s" begin={`${i * 0.36}s`} repeatCount="indefinite" />
        </circle>
      ))}
    </g>
  );
}

function Horn({ ref_, box, angle }: { ref_: string; box: Box; angle: number }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const len = Math.min(box.w, box.h) * 0.9;
  // 0 degrees points left along the body, 180 points right: the horn sweeps the top half.
  const a = Math.PI - (angle / 180) * Math.PI;
  return (
    <g data-testid={`horn-${ref_}`} data-angle={angle}>
      <line x1={cx} y1={cy} x2={cx + Math.cos(a) * len} y2={cy - Math.sin(a) * len} stroke="#f3efe4" strokeWidth={3.2} strokeLinecap="round" />
      <circle cx={cx} cy={cy} r={3.2} fill="#f3efe4" stroke="#1b211e" strokeWidth={1} />
    </g>
  );
}

function Screen({ ref_, box, lines }: { ref_: string; box: Box; lines: readonly string[] }) {
  const pad = 2;
  const h = (box.h - 2 * pad) / Math.max(4, lines.length);
  const size = Math.min(h * 0.85, (box.w - 2 * pad) / 14);
  return (
    <g data-testid={`screen-${ref_}`}>
      <rect x={box.x + pad} y={box.y + pad} width={box.w - 2 * pad} height={box.h - 2 * pad} rx={1.5} fill="#05080a" stroke="#3a443f" strokeWidth={0.6} />
      {lines.slice(0, 4).map((line, i) => (
        <text key={i} x={box.x + pad + 2} y={box.y + pad + (i + 0.85) * h} fontSize={size} fontFamily="ui-monospace, monospace" fill="#bfe9ff">{line}</text>
      ))}
    </g>
  );
}
