/**
 * The 9:16 preview of S-08, drawn like the video will be (product.md §3.7, mockup `vart`, 180 × 320 units): palette
 * background · sound wave in the middle (Bars / Line / Circle / Blob, from the clip's peaks) · title · voice name pill ·
 * "Made with Warblebox" · thin progress bar at the bottom. While the preview plays, the wave follows the position.
 */
import Svg, { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import type { VideoPalette, VideoStyle } from '@/engine/video';

/** [background, wave, text] per palette — mockup code (design/DOI-CHIEU.md "Bảng màu video"). */
export const PALETTE_COLORS: Record<VideoPalette, readonly [string, string, string]> = {
  sunset: ['#F2603A', '#FFE7C2', '#3A1208'],
  ocean: ['#0C4A63', '#BFEEE4', '#FFFFFF'],
  neon: ['#0F1012', '#C9FF3B', '#FFFFFF'],
  mono: ['#F3F0EA', '#1D1916', '#1D1916'],
  candy: ['#FFD0E2', '#C81F62', '#4A0B25'],
  forest: ['#1E3A2B', '#F2C14E', '#FDF6E3'],
};

const W = 180;
const H = 320;
const CY = 150;

/** `n` values from `peaks` (any length), 0…1; a gentle made-up wave until the engine answers. */
export function resample(peaks: readonly number[], n: number): number[] {
  if (!peaks.length) return Array.from({ length: n }, (_, i) => 0.3 + 0.35 * Math.abs(Math.sin(i * 0.7)) * (0.6 + 0.4 * Math.sin(i * 0.23)));
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((i / n) * peaks.length);
    const b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
    let m = 0;
    for (let k = a; k < b && k < peaks.length; k++) m = Math.max(m, peaks[k]!);
    return Math.min(1, m);
  });
}

function blobPath(cx: number, cy: number, r: number, amp: number, lobes: number, phase: number, values: readonly number[]): string {
  let d = '';
  const steps = 96;
  for (let s = 0; s <= steps; s++) {
    const q = (s / steps) * Math.PI * 2;
    const v = values.length ? values[Math.floor((s / steps) * (values.length - 1))]! : 0.5;
    const rr = r + amp * (0.5 + v) * Math.sin(lobes * q + phase) * (0.6 + 0.4 * Math.sin(q + phase));
    d += `${s ? 'L' : 'M'}${(cx + rr * Math.cos(q)).toFixed(1)} ${(cy + rr * Math.sin(q)).toFixed(1)}`;
  }
  return `${d}Z`;
}

/** The wave alone, in `color` (also the small pictures of the Style buttons). */
export function WaveShape({ style, peaks, color, progress = 1, level = 1 }: { style: VideoStyle; peaks: readonly number[]; color: string; progress?: number; level?: number }) {
  if (style === 'bars') {
    const v = resample(peaks, 29);
    return (
      <G>
        {v.map((a, k) => {
          const h = Math.max(4, a * 110);
          return <Rect key={k} x={18 + k * 5} y={CY - h / 2} width={3} height={h} rx={1.5} fill={color} opacity={k / 29 <= progress ? 1 : 0.4} />;
        })}
      </G>
    );
  }
  if (style === 'line') {
    const v = resample(peaks, 38);
    let d = '';
    v.forEach((a, k) => {
      const x = 14 + (k / (v.length - 1)) * 152;
      const env = Math.sin((Math.PI * k) / (v.length - 1));
      const y = CY + (k % 2 ? -1 : 1) * a * 46 * (0.35 + 0.65 * env);
      d += k ? ` L${x.toFixed(1)} ${y.toFixed(1)}` : `M${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    return <Path d={d} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />;
  }
  if (style === 'circle') {
    const v = resample(peaks, 48);
    return (
      <G>
        {v.map((a, k) => {
          const q = (k / v.length) * Math.PI * 2 - Math.PI / 2;
          const r = 36;
          const e = r + 4 + a * 26 * (0.5 + 0.5 * level);
          return <Line key={k} x1={90 + r * Math.cos(q)} y1={CY + r * Math.sin(q)} x2={90 + e * Math.cos(q)} y2={CY + e * Math.sin(q)} stroke={color} strokeWidth={3} strokeLinecap="round" />;
        })}
      </G>
    );
  }
  const v = resample(peaks, 24);
  const grow = 0.85 + 0.25 * level;
  return (
    <G>
      <Path d={blobPath(90, CY, 56 * grow, 9, 5, 0.6, v)} fill={color} opacity={0.3} />
      <Path d={blobPath(90, CY, 46 * grow, 8, 6, 2, v)} fill={color} />
    </G>
  );
}

export interface VideoArtProps {
  style: VideoStyle;
  palette: VideoPalette;
  peaks: readonly number[];
  width: number;
  title: string | null;
  voiceLabel: string | null;
  watermark: boolean;
  watermarkText: string;
  /** 0…1 position of the preview. */
  progress?: number;
  /** Shapes faint (creating). */
  ghost?: boolean;
}

export function VideoArt({ style, palette, peaks, width, title, voiceLabel, watermark, watermarkText, progress = 0.38, ghost }: VideoArtProps) {
  const [bg, fg, tx] = PALETTE_COLORS[palette];
  const v = resample(peaks, 60);
  const level = v[Math.min(v.length - 1, Math.floor(progress * v.length))] ?? 0.5;
  const pill = voiceLabel ? Math.min(160, 24 + voiceLabel.length * 6.2) : 0;
  return (
    <Svg width={width} height={(width * H) / W} viewBox={`0 0 ${W} ${H}`} accessible={false}>
      <Rect width={W} height={H} fill={bg} />
      <G opacity={ghost ? 0.16 : 1}>
        <WaveShape style={style} peaks={peaks} color={fg} progress={progress} level={level} />
      </G>
      {ghost ? null : (
        <>
          {title ? (
            <SvgText x={90} y={46} textAnchor="middle" fontSize={13} fontWeight="700" fill={tx}>
              {title.length > 26 ? `${title.slice(0, 25)}…` : title}
            </SvgText>
          ) : null}
          {voiceLabel ? (
            <G>
              <Rect x={90 - pill / 2} y={236} width={pill} height={22} rx={11} fill={fg} />
              <SvgText x={90} y={251} textAnchor="middle" fontSize={11} fontWeight="600" fill={bg}>
                {voiceLabel}
              </SvgText>
            </G>
          ) : null}
          {watermark ? (
            <SvgText x={90} y={296} textAnchor="middle" fontSize={8.5} fontWeight="600" fill={tx}>
              {watermarkText}
            </SvgText>
          ) : null}
          <Rect y={316} width={W} height={4} fill={fg} opacity={0.3} />
          <Rect y={316} width={W * Math.max(0, Math.min(1, progress))} height={4} fill={fg} />
        </>
      )}
    </Svg>
  );
}

/** Small picture of a style for its button (mockup: the Mono wave in the current text colour). */
export function StyleIcon({ style, color, size = 42 }: { style: VideoStyle; color: string; size?: number }) {
  return (
    <Svg width={size} height={size * 0.72} viewBox="10 80 160 140" accessible={false}>
      <WaveShape style={style} peaks={[]} color={color} />
    </Svg>
  );
}
