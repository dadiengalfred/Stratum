import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, Math.round(width)] as const;
}

/** Monotone cubic path through the points, so lines never overshoot the data. */
export function smoothPath(xs: number[], ys: number[]): string {
  const n = xs.length;
  const xAt = (i: number) => xs[i] ?? 0;
  const yAt = (i: number) => ys[i] ?? 0;
  if (n === 0) return "";
  let p = `M${xAt(0).toFixed(1)},${yAt(0).toFixed(1)}`;
  if (n === 1) return p;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((yAt(i + 1) - yAt(i)) / (xAt(i + 1) - xAt(i) || 1));
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0] ?? 0;
  m[n - 1] = d[n - 2] ?? 0;
  for (let i = 1; i < n - 1; i++) {
    const a = d[i - 1] ?? 0;
    const b = d[i] ?? 0;
    m[i] = a * b <= 0 ? 0 : (a + b) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    const h = (xAt(i + 1) - xAt(i)) / 3;
    p += `C${(xAt(i) + h).toFixed(1)},${(yAt(i) + (m[i] ?? 0) * h).toFixed(1)} ${(xAt(i + 1) - h).toFixed(1)},${(yAt(i + 1) - (m[i + 1] ?? 0) * h).toFixed(1)} ${xAt(i + 1).toFixed(1)},${yAt(i + 1).toFixed(1)}`;
  }
  return p;
}

/** A plain trend line beside the number it explains, so hidden from assistive tech. */
export function Spark({
  values,
  color = "var(--muted)",
  height = 22,
}: {
  values: number[];
  color?: string;
  height?: number;
}) {
  if (values.length < 2) return <div style={{ height }} />;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const xs = values.map((_, i) => (i / (values.length - 1)) * 100);
  const ys = values.map((v) => height - 2 - ((v - lo) / span) * (height - 4));
  return (
    <svg
      viewBox={`0 0 100 ${height}`}
      preserveAspectRatio="none"
      className="ov-spark"
      style={{ height }}
      aria-hidden="true"
    >
      <path
        d={smoothPath(xs, ys)}
        style={{ fill: "none", stroke: color, strokeWidth: 1.25 }}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export interface Series {
  label: string;
  values: number[];
  color: string;
  dashed?: boolean;
}

/**
 * Lines over evenly spaced categories. The parent owns the highlighted column, so the figures
 * beside the chart can follow the pointer.
 */
export function CategoryChart({
  series,
  labels,
  active,
  onActive,
  format,
  height = 190,
  label,
}: {
  series: Series[];
  labels: string[];
  active: number;
  onActive: (i: number | null) => void;
  format: (v: number) => string;
  height?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const pad = { t: 8, r: 12, b: 26, l: 52 };
  const n = labels.length;
  const iw = Math.max(10, width - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const lowest = Math.min(-0.01, ...series.flatMap((s) => s.values));
  const x = (i: number) => pad.l + (n > 1 ? (i / (n - 1)) * iw : iw / 2);
  const y = (v: number) => pad.t + (v / lowest) * ih;
  const ticks = [0, lowest / 2, lowest];
  const step = n > 1 ? iw / (n - 1) : iw;
  return (
    <div ref={ref} className="ov-chart">
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          onPointerLeave={() => onActive(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="ov-grid" />
              <text x={pad.l - 10} y={y(t)} dy="0.32em" textAnchor="end" className="ov-axis">
                {format(t)}
              </text>
            </g>
          ))}
          <line x1={x(active)} x2={x(active)} y1={pad.t} y2={pad.t + ih} className="ov-cursor" />
          {series.map((s) => (
            <path
              key={s.label}
              d={smoothPath(
                s.values.map((_, i) => x(i)),
                s.values.map((v) => y(v)),
              )}
              style={{
                fill: "none",
                stroke: s.color,
                strokeWidth: s.dashed ? 1.5 : 2,
                strokeDasharray: s.dashed ? "4 4" : undefined,
              }}
            />
          ))}
          {series.map((s) => {
            const v = s.values[active];
            return v === undefined ? null : (
              <circle
                key={s.label}
                cx={x(active)}
                cy={y(v)}
                r={s.dashed ? 3 : 4}
                style={{ fill: s.color, stroke: "var(--panel)", strokeWidth: 2 }}
              />
            );
          })}
          {labels.map((l, i) => (
            <text
              key={l}
              x={x(i)}
              y={height - 6}
              textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
              className={`ov-axis${i === active ? " on" : ""}`}
            >
              {l}
            </text>
          ))}
          {labels.map((l, i) => (
            <rect
              key={`hit-${l}`}
              x={x(i) - step / 2}
              y={0}
              width={step}
              height={height}
              fill="transparent"
              onPointerEnter={() => onActive(i)}
            />
          ))}
        </svg>
      )}
    </div>
  );
}

export interface TimePoint {
  t: number;
  v: number;
}

/** A value over time against a dashed reference level, with a readout under the pointer. */
export function TimeChart({
  points,
  reference,
  referenceLabel,
  format,
  height = 140,
  label,
}: {
  points: TimePoint[];
  reference: number;
  referenceLabel: string;
  format: (v: number) => string;
  height?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { t: 10, r: 8, b: 20, l: 64 };
  const vals = [...points.map((p) => p.v), reference];
  const lo0 = Math.min(...vals);
  const hi0 = Math.max(...vals);
  const spread = hi0 - lo0 || Math.abs(hi0) * 0.001 || 1;
  const lo = lo0 - spread * 0.2;
  const hi = hi0 + spread * 0.2;
  const t0 = points[0]?.t ?? 0;
  const t1 = points[points.length - 1]?.t ?? 1;
  const iw = Math.max(10, width - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const x = (t: number) => pad.l + ((t - t0) / (t1 - t0 || 1)) * iw;
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * ih;
  const line = smoothPath(
    points.map((p) => x(p.t)),
    points.map((p) => y(p.v)),
  );
  const at = hover === null ? null : points[hover];
  const clock = (t: number) =>
    new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p.t) - px) < Math.abs(x(points[best]?.t ?? 0) - px)) best = i;
    });
    setHover(best);
  };

  return (
    <div ref={ref} className="ov-chart">
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {[hi0, lo0].map((v) => (
            <text key={v} x={pad.l - 10} y={y(v)} dy="0.32em" textAnchor="end" className="ov-axis">
              {format(v)}
            </text>
          ))}
          <line
            x1={pad.l}
            x2={width - pad.r}
            y1={y(reference)}
            y2={y(reference)}
            className="ov-ref"
          />
          <text x={width - pad.r} y={y(reference) - 5} textAnchor="end" className="ov-axis">
            {referenceLabel}
          </text>
          <path d={line} style={{ fill: "none", stroke: "var(--text)", strokeWidth: 1.5 }} />
          <text x={pad.l} y={height - 4} className="ov-axis">
            {clock(t0)}
          </text>
          <text x={width - pad.r} y={height - 4} textAnchor="end" className="ov-axis">
            {clock(t1)}
          </text>
          {at && (
            <g>
              <line x1={x(at.t)} x2={x(at.t)} y1={pad.t} y2={pad.t + ih} className="ov-cursor" />
              <circle
                cx={x(at.t)}
                cy={y(at.v)}
                r={3.5}
                style={{ fill: "var(--text)", stroke: "var(--panel)", strokeWidth: 2 }}
              />
            </g>
          )}
        </svg>
      )}
      {at && (
        <div
          className="ov-tip"
          style={{ left: Math.min(Math.max(x(at.t), 70), Math.max(70, width - 70)) }}
        >
          <b>{format(at.v)}</b> {clock(at.t)}
        </div>
      )}
    </div>
  );
}
