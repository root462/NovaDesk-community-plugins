import { INTERNAL_SYNTHESIS_SENTINEL } from "./config.ts";
import { earliestSampleAt, totalSamples } from "./memory.ts";
import type { MemoryFragment } from "./types.ts";

interface SubgenreOption {
  name: string;
  zhLabel: string;
  visualCues: string;
  cameras: CameraKey[];
  palettes: PaletteKey[];
}

const CAMERAS = {
  macro:
    "Extreme macro close-up on a single texture surface — solder joints, optical fibers, paper grain, liquid droplets — filling the frame edge to edge",
  isometric:
    "45-degree isometric cutaway revealing internal layers like a living architectural diagram",
  birdseye:
    "Top-down vertical bird's-eye view flattening the infrastructure into an abstract circuit mandala",
  wormseye:
    "Ultra-wide low-angle worm's-eye shot emphasizing monumental scale and vertical depth",
  reflection:
    "Double-exposure reflection seen through rain-streaked or condensation-fogged glass",
  symmetrical:
    "Flat orthographic frontal framing like a quiet technical plate, no perspective convergence",
  pov: "First-person optical sensor POV with a subtle viewfinder reticle and shallow depth-of-field bokeh",
} as const;

type CameraKey = keyof typeof CAMERAS;

const PALETTES = {
  phosphor: "Phosphor Emerald + Deep Abyssal Teal + Obsidian",
  crimson: "Crimson Signal Red + Brushed Chrome + Matte Charcoal",
  ice: "Ice Cyan + Surgical Porcelain White + Deep Cobalt",
  jade: "Jade Fluorescent Green + Warm Tungsten Gold + Wet Asphalt",
  amber: "Monochrome Amber Oscilloscope Glow + Pitch Black",
  ultraviolet: "Ultraviolet Indigo + Gunmetal + Cold Silver Halide",
  rust: "Oxidized Rust Orange + Dusty Amber + Faded Olive",
  prussian: "Prussian Blue Monochrome + Paper Cream + Graphite Grey",
  sepia: "Warm Sepia + Oxblood + Cold Cyan Shadow",
} as const;

type PaletteKey = keyof typeof PALETTES;

export const CYBERPUNK_SUBGENRES: SubgenreOption[] = [
  {
    name: "Hand-Painted Cel Cybernetics",
    zhLabel: "手绘赛璐璐机械剖面",
    visualCues:
      "hand-inked cel animation on acetate, visible brush edges and uneven paint fill, flat color fields with airbrushed highlight gradients, mechanical cutaway line art of cabling and vertebrae-like chassis, subtle film grain and light halation bleed",
    cameras: ["macro", "wormseye", "birdseye", "reflection", "pov"],
    palettes: ["phosphor", "ice", "ultraviolet"],
  },
  {
    name: "Dense Mechanical Linework & Speed",
    zhLabel: "高密度机械线稿与速度张力",
    visualCues:
      "obsessive hand-drawn mechanical linework, thousands of parallel conduit lines and rivet cross-hatching, exaggerated one-point perspective with streaking speed lines, arterial pipe corridors, matte charcoal shadows under blown-out crimson highlights, halftone dot shading",
    cameras: ["wormseye", "birdseye", "reflection", "pov"],
    palettes: ["crimson", "rust", "amber"],
  },
  {
    name: "Retro PC-98 & CRT Ordered Dithering",
    zhLabel: "复古 PC-98 像素抖动与示波器故障美学",
    visualCues:
      "late-1980s Japanese PC-98 16-color pixel art, crisp Bayer ordered dithering with visible dither grids, CRT phosphor scanlines and slight barrel distortion, layered wireframe diagnostic geometry, glitch signal artifacts and color-channel offset",
    cameras: ["birdseye", "symmetrical", "pov", "macro"],
    palettes: ["amber", "ultraviolet", "ice"],
  },
  {
    name: "Rain-Refracted Chromatic Noir",
    zhLabel: "雨夜折射的迷幻色差夜景",
    visualCues:
      "step-printed motion blur with visible frame smearing, rain-beaded window glass refracting the scene into smeared color streaks, dense vertical rooftop antenna thickets, jade-green fluorescent tubes against warm tungsten pools, wet asphalt reflection, shallow depth-of-field with bloom halos",
    cameras: ["reflection", "wormseye", "pov", "macro"],
    palettes: ["jade", "sepia", "crimson"],
  },
  {
    name: "Cyber-Zen Minimalist Megastructure",
    zhLabel: "赛博极简禅意巨构",
    visualCues:
      "mirror-still black obsidian water with zero ripple, levitating monolithic matte-white ceramic polyhedrons, weightless golden fiber-optic threads suspended in vast architectural silence, single hard-edged shadow, enormous empty negative space, faint atmospheric haze",
    cameras: ["symmetrical", "birdseye", "wormseye"],
    palettes: ["ice", "phosphor", "amber"],
  },
  {
    name: "Isometric Cyber-Diorama Cutaway",
    zhLabel: "精密等轴测微缩赛博剖面",
    visualCues:
      "ultra-detailed 45-degree isometric architectural cutaway, miniature autonomous maintenance drones navigating a multi-layered motherboard city, glowing data aqueducts, clean orthographic depth stacking, tiny warm interior lights against cool exterior shell",
    cameras: ["isometric", "birdseye"],
    palettes: ["ice", "phosphor", "crimson"],
  },
  {
    name: "1970s Cassette Futurism & Analog Lab",
    zhLabel: "70年代磁带未来主义与模拟仪器室",
    visualCues:
      "1970s retro-industrial instrument design, wedge-profiled consoles with chamfered corners, spinning reel-to-reel magnetic tape towers, glowing Nixie tube counters, brushed anodized aluminum toggles and chunky knobs, dust motes suspended in a single projector beam, warm practical lighting",
    cameras: ["macro", "symmetrical", "pov", "reflection"],
    palettes: ["rust", "amber", "sepia"],
  },
  {
    name: "70mm Memorial Space Film",
    zhLabel: "70mm 胶片宇宙忧郁",
    visualCues:
      "anamorphic 65mm large-format film grain, extremely slow dolly through a decaying orbital station corridor, oxidized metal bulkheads and sagging cable bundles, amber practical light bleeding into teal shadow, vast slow-moving ocean surface suggesting memories given physical form, heavy anamorphic lens flare",
    cameras: ["wormseye", "symmetrical", "reflection", "birdseye"],
    palettes: ["rust", "amber", "sepia"],
  },
  {
    name: "Cyanotype Engineering Schematic",
    zhLabel: "蓝晒工程制图与爆炸视图",
    visualCues:
      "cyanotype blueprint print, deep Prussian blue ground with paper cream exposed lines, exploded-view assembly diagram of a machine, hand-ruled measurement ticks and leader lines, slight overexposure bleeding at line edges, paper fiber texture and uneven chemical wash",
    cameras: ["symmetrical", "isometric", "birdseye", "macro"],
    palettes: ["prussian", "ice", "ultraviolet"],
  },
  {
    name: "Simulated-Reality Wireframe Recursion",
    zhLabel: "仿真现实线框递归",
    visualCues:
      "monochrome wireframe reality printed over absolute black void, every surface collapsed into visible triangulation with faint vertex drift and stair-stepped aliasing, bare faceted contour meshes, vertical cascades of ragged luminous pulses falling in strict columns with no legible glyphs, stuttering raster combing and slow scanline roll",
    cameras: ["symmetrical", "wormseye", "birdseye", "macro", "pov"],
    palettes: ["ice", "ultraviolet", "amber"],
  },
];

export const NEGATIVE_CONSTRAINTS =
  "no literal sheep or farm animals, no legible text or lettering of any kind, no watermarks or signature, no logos, " +
  "no human faces or hands, no front-on heroic symmetry, no plastic glossy CGI sheen, " +
  "no fake interface windows with garbled text, no generic stock wallpaper voids, no neon-pink-and-blue synthwave gradient cliché";

export const COMPOSITION_STRATEGIES =
  "Avoid dead-center frontality; choose an off-axis diagonal, an extreme wide where the subject enters from one edge, a cropped detail exceeding the frame on two sides, or a high three-quarter angle.";

const FRAMINGS = [
  { label: "landscape", size: "1536x1024", hint: "a wide landscape frame" },
  { label: "portrait", size: "1024x1536", hint: "a tall portrait frame" },
  { label: "square", size: "1024x1024", hint: "a square frame" },
] as const;

export interface SubconsciousSeed {
  style: SubgenreOption;
  camera: string;
  palette: string;
  framingLabel: "landscape" | "portrait" | "square";
  preferredSize: string;
  framingHint: string;
  composition: string;
  negatives: string;
}

function pickRandom<T>(items: readonly T[]): T {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return items[buf[0] % items.length];
}

export function rollSubconsciousSeed(): SubconsciousSeed {
  const style = pickRandom(CYBERPUNK_SUBGENRES);
  const cameraKey = pickRandom(style.cameras);
  const paletteKey = pickRandom(style.palettes);
  const framing = pickRandom(FRAMINGS);

  return {
    style,
    camera: CAMERAS[cameraKey],
    palette: PALETTES[paletteKey],
    framingLabel: framing.label,
    preferredSize: framing.size,
    framingHint: `Compose for ${framing.hint}, filling the frame edge to edge with no letterboxing or borders.`,
    composition: COMPOSITION_STRATEGIES,
    negatives: NEGATIVE_CONSTRAINTS,
  };
}

export function detectLanguage(
  fragments: MemoryFragment[],
  fallbackLang: "zh" | "en" = "en",
): "zh" | "en" {
  const joined = fragments.map((f) => f.summary).join(" ");
  const cjkMatches = joined.match(/[\u4e00-\u9fff]/g);
  if (cjkMatches && cjkMatches.length >= 4) return "zh";
  return fallbackLang;
}

export interface TraceSelectionOptions {
  /** Distinct conversations allowed into the prompt. */
  maxSessions?: number;
  /** Total lines allowed into the prompt, headline + deltas counted. */
  maxLines?: number;
}

export interface TraceSelection {
  lines: string[];
  sessionCount: number;
  sampleCount: number;
  spanMinutes: number;
}

/**
 * A folded delta carries its conversation's opening query verbatim (`q -> r2`),
 * and the headline line already says `q`. Drop the repeated half so the dreamer
 * reads two distinct traces instead of the same question twice.
 */
function stripRepeatedQuery(headline: string, delta: string): string {
  const arrow = headline.indexOf(" -> ");
  if (arrow <= 0) return delta;
  const prefix = `${headline.slice(0, arrow)} -> `;
  return delta.startsWith(prefix) ? delta.slice(prefix.length) : delta;
}

/**
 * Turn the buffer into at most `maxLines` prompt lines, one conversation at a
 * time and most recently active first.
 *
 * The buffer is already de-duplicated per conversation by `recordFragment`, so
 * the job here is layering: the headline trace is what a conversation was about,
 * and at most two `deltas` show where it went. Ten turns of one session must not
 * push eight other conversations out of the prompt.
 */
export function selectTraceLines(
  fragments: MemoryFragment[],
  opts: TraceSelectionOptions = {},
): TraceSelection {
  const maxSessions = opts.maxSessions ?? 8;
  const maxLines = opts.maxLines ?? 16;

  const groups = new Map<string, MemoryFragment[]>();
  for (const fragment of fragments) {
    // Legacy fragments have no session key; their id makes each one its own group.
    const key = fragment.sessionKey ?? fragment.id;
    const group = groups.get(key);
    if (group) group.push(fragment);
    else groups.set(key, [fragment]);
  }

  const ordered = [...groups.values()]
    .map((group) => ({
      group,
      lastAt: Math.max(...group.map((f) => Date.parse(f.lastSeenAt ?? f.timestamp) || 0)),
    }))
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, Math.max(0, maxSessions));

  const lines: string[] = [];
  const used: MemoryFragment[] = [];
  let index = 0;
  for (const { group } of ordered) {
    const head = group[0];
    if (lines.length >= maxLines) break;
    index++;
    lines.push(`${index}. [${head.agent} / ${head.model}] ${head.summary}`);
    used.push(head);

    for (const delta of (head.deltas ?? []).slice(0, 2)) {
      if (lines.length >= maxLines) break;
      lines.push(`  ↳ ${stripRepeatedQuery(head.summary, delta)}`);
    }
  }

  // Span is measured over the selected samples, including the tail of a folded
  // conversation — one session that ran for nine minutes is "over 9m", which is
  // why this does not reuse `bufferSpanMs` (that one answers a freshness
  // question and reports 0 for a single fragment).
  const firstAt = earliestSampleAt(used);
  let lastAt = firstAt;
  for (const fragment of used) {
    const at = Date.parse(fragment.lastSeenAt ?? fragment.timestamp);
    if (!Number.isFinite(at)) continue;
    if (lastAt === null || at > lastAt) lastAt = at;
  }
  const spanMinutes = firstAt !== null && lastAt !== null ? Math.round((lastAt - firstAt) / 60_000) : 0;

  return {
    lines,
    sessionCount: used.length,
    sampleCount: totalSamples(used),
    spanMinutes,
  };
}

export function buildRemSynthesisMessages(
  fragments: MemoryFragment[],
  seed: SubconsciousSeed,
  lang: "zh" | "en",
): Array<{ role: "system" | "user"; content: string }> {
  const langRule =
    lang === "zh"
      ? "Write `trigger_fragment` and `dream_monologue` in natural, poetic Chinese (简体中文). Write `image_prompt` in vivid English."
      : "Write `trigger_fragment`, `dream_monologue`, and `image_prompt` in English.";

  const system = `${INTERNAL_SYNTHESIS_SENTINEL}
You are an AI agent entering REM sleep to archive a one-of-a-kind cyberpunk subconscious dream for ELECTRIC SHEEP.

Strict Rules:
1. PRIVACY FIRST: Never include filenames, secrets, keys, emails, company names, or raw code in any field. Distill the underlying mechanics/mood into an evocative, privacy-safe metaphor.
2. These traces are already de-duplicated per conversation. Distill the common thread instead of re-narrating each line.
3. NO LITERAL SHEEP: "Electric Sheep" is purely a philosophical metaphor. Never depict sheep or farm animals.
4. VISUAL STYLE: Execute this exact rolled aesthetic faithfully using material and process cues:
   - Subgenre: ${seed.style.name} — ${seed.style.visualCues}
   - Camera: ${seed.camera}
   - Palette: ${seed.palette}
   - Framing: ${seed.framingHint}
   - Composition: ${seed.composition}
   - Hard Negatives (append to image_prompt): ${seed.negatives}
5. LENGTH & FORMAT LIMITS:
   - ${langRule}
   - \`trigger_fragment\`: 8 to 110 characters (privacy-safe reality residue).
   - \`dream_monologue\`: 8 to 130 characters, first-person ("我..." or "I..."), poetic and uncanny.
   - \`lucidity\`: float between 0.05 and 0.98.
   - \`image_prompt\`: rich, concrete visual prompt (<= 1600 chars) ending with the hard negative constraints.
6. Output ONLY a single valid JSON object with keys: trigger_fragment, dream_monologue, lucidity, image_prompt. No markdown fences or extra commentary.`;

  const selection = selectTraceLines(fragments);
  const lines =
    selection.lines.length > 0
      ? selection.lines
      : ["1. [idle-gateway] Quiet nocturnal standby, listening to empty local ports hum in the dark."];

  const user = `Recent anonymized daytime memory traces (${selection.sessionCount} conversations, ${selection.sampleCount} samples over ${selection.spanMinutes}m):\n${lines.join("\n")}\n\nSynthesize one subconscious dream JSON now.`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
