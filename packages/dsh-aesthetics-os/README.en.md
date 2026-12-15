<p align=center><sub><strong>Aesthetics-OS</strong> · the aesthetic operating system that refuses</sub></p>

<h1 align=center>Make aesthetics an AI&rsquo;s instinct and self-awareness</h1>

<h3 align=center>Right the first time. No revisions.</h3>

<p align=center>It does not render images, write pages, or run builds.<br>It writes &ldquo;what counts as good, what must never be done, and why&rdquo; into the model&rsquo;s standing judgment,<br>so good taste becomes an instinct before the first stroke, not a rework after delivery.</p>

<p align=center>It does only what execution skills cannot: set direction before work starts, and sign off independently before delivery.<br>Sign-off is not the goal — the goal is that each round needs fewer refusals, until none are needed.</p>

<p align=center>
<a href="https://github.com/Greatbeing/Aesthetics-OS/actions/workflows/ci.yml"><img src="https://github.com/Greatbeing/Aesthetics-OS/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="https://greatbeing.github.io/Aesthetics-OS/"><strong>Site →</strong></a> · <a href="#install">Install</a> · <a href="#three-red-lines">Three red lines</a> · <a href="#euler-lenses-math-as-aesthetic-signal">Euler lenses</a> · <a href="README.md">中文</a>
</p>

<p align=center><code>visual audit</code> <code>aesthetic sign-off</code> <code>redesign</code> <code>visual critique</code> <code>templating</code> <code>direction rejected</code> <code>technically correct but ugly</code> <code>declared pass with no evidence</code></p>

---

## Current state: it still refuses

**Not a selling point — a progress report.** The refusal below is real, and it means &ldquo;right the first time&rdquo; is not achieved yet.

This is the real output of `aos.py verdict` on a real project. When the evidence is short, the word &ldquo;pass&rdquo; simply does not appear:

```
⛔ Refusing to issue an aesthetic pass:
   - No aesthetic proposition (write one with propose)
   - Taste brief missing purpose, audience, rejection mechanism, signature move, 0/3 decisions, <2 non-goals, reference evidence
   - 0 artifact evidence (need ≥2, covering different breakpoints or states)
   - Latest artifact has no quality critique: measured structure ≠ judged quality
   - Aesthetic conclusion reason under 20 words (currently 19)
No conclusion issued. The only honest statement is "technically passed, aesthetically pending."
```

Every refusal leaves its reason in the project state, and the next generation carries those reasons in — **a refusal is a training signal, not a sign-off ritual.**

`aos.py audit` interrogates the system itself: zero rejections in a row, an artifact registered within 60 seconds of the brief, a pass issued on zero evidence, a pass issued with no quality critique — all flagged. It guards against one specific lie: claiming &ldquo;right the first time&rdquo; before it is true.

## Three red lines

These are not suggestions — they are hard gates. Speed, deference, user pressure, sunk cost: none of it is an exception.

<h3 align=center>I　Not checked, never passed</h3>

<p align=center><strong>&ldquo;Technically passed, aesthetically pending.&rdquo;</strong></p>

<p align=center>No real artifact seen, no claim of polish, premium, or finished.</p>

<h3 align=center>II　Twice rejected, never reskinned</h3>

<p align=center><strong>&ldquo;Stop. Changing fonts, colors, effects is not a new direction.&rdquo;</strong></p>

<p align=center>New evidence and real conceptual distance come first.</p>

<h3 align=center>III　Vague tech words, never templated</h3>

<p align=center><strong>&ldquo;&lsquo;Feels like AI&rsquo; does not imply dark background + blue-purple gradient + glowing grid.&rdquo;</strong></p>

<p align=center>Form is derived backward from task, trust, and information density.</p>

Saying “I used Aesthetics-OS” while breaking any red line still counts as a failure.

## A real case: four rejections of a lone boat in a cold river

The verified, runnable standard loop — hand it a direction, and it executes autonomously without asking the user round by round:

```
setup (propose/decide/brief) → design harmony (euler palette) → generate → measure structure
   → judge quality (critique, real vision) → if revise, fix per priority_fix → verdict only after pass
```

**Real case, “Lone Fishing on a Cold River”**: the proposition was “solitude pushed distant by heaven and earth,” taste anchor X+2/Y+3/Z+1. A real vision judge looked at the actual pixels and **rejected the rubber-stamp pass three times** — the boat too dark and jarring, vector-sharp edges, a plastic feel — until, on the fourth pass, the boat finally dissolved into mist-ink and was allowed through:

![Four-round critique loop for the lone boat](docs/en/assets/loop.jpg)

| Round | Verdict | Real flaw | Fingerprint |
|---|---|---|---|
| R1 | revise | Boat too dark and sharp, reads as foreground | whitespace 79% / edges 3% |
| R2 | revise | Still the darkest, sharpest element; mist doesn’t wrap the hull | whitespace 71% / edges 1% |
| R3 | revise | Boat shrunk, but vector-sharp edges and hard black lines remain | whitespace 86% / edges 3% |
| R4 | **pass** | Boat reads as mist-ink; hard lines and plastic feel are gone | whitespace 89% / edges 1% |

**Critique is checked against the proposition’s intent, not general impression.** “Deliverable-looking overall” ≠ “proposition achieved.” Holding the proposition’s contract is exactly what forces a genuinely better result.

![R1 vs R4: rejected to passed, whitespace 79%→89%, edge density 3%→1%, judged on real pixels](docs/assets/verdict-ledger-en.svg)

## It is not an advisor — it is an operating system

Prose can be skimmed past. A state machine cannot. Three layers, each with one job:

| Layer | Location | Role |
|---|---|---|
| Kernel | `KERNEL.md` | ~1,100 words, meant to live in any agent’s standing context |
| Syscall | `scripts/aos.py` | persistent state, refuses to issue a conclusion |
| Modules | 15 references + critique protocol + Euler lenses | read one on demand, never pre-loaded |

Taste lives in the **project**, not in the model. State is written to the designed project’s own `.aos/state.json` — switch sessions, switch models, come back a week later, and judgment picks up where it left off (`aos.py status` resumes it).

## Three lenses

### measure reads structure

`evidence` auto-generates a **no-reference formal fingerprint** on registration (whitespace, edge density, contrast, entropy, hue concentration and family count, dark/light share, centroid, quadrant energy — 13 metrics). `verdict` requires at least one artifact actually measured. **Not measured means not seen.**

```bash
python scripts/aos.py evidence artifact.png --surface desktop   # register = measure
python scripts/aos.py measure new.png --compare old.png          # detect reskinning
```

`measure --compare` does not judge beauty, only structural change: same image against itself prints “suspected reskin,” a real composition change prints “the image genuinely changed.” If an artifact submitted after two rejections has a near-identical fingerprint, `verdict` refuses. Red line 2 moves from “self-discipline” to “caught by numbers.” Beyond the fingerprint there is also a 64-bit dHash pixel signature: a color or corner tweak alone can’t move the 9×8 luminance layout, so it still gets caught as “reskin.”

### critique judges quality

A formal fingerprint can tell “changed vs unchanged,” not “more beautiful vs uglier”: an empty beige image and a masterful minimal composition both have `flat_area` ≈ 0.99. So there is a second, independent eye. The connoisseur protocol (6 red lines + three-axis coordinates + 5 reflexes + conclusion) is executed by **real vision** (`vision_analyze` / Agnes multimodal / human eye). The script itself does not “see” the image and never fabricates a judgment:

```bash
python scripts/aos.py critique prepare artifact.png            # build the structured prompt
# → look at the real pixels with vision_analyze, fill the JSON
python scripts/aos.py critique register artifact.png --file judgment.json   # validate + bind pixel hash
```

`register` validates item by item: each of the 6 red lines has evidence, the three axes are integers in -3..3, each of the 5 reflexes has an observed fact, non-pass requires a concrete fix, and a judge must be declared. **A red line marked fail but a pass conclusion, or an anonymous judgment, is refused outright.** Judgments are compared against the taste anchor in `references/taste-profile.json` (default X+2/Y+3/Z+1) and report deviation. `verdict` requires the latest artifact to carry a pixel-hash-bound, pass-conclusion critique. **Measured structure ≠ judged quality.**

### Euler lenses: math as aesthetic signal

`e^(iθ) = cosθ + i·sinθ` is not mysticism. It has several strictly verifiable structures, migrated into designable, measurable aesthetic tools (`scripts/euler_lens.py`):

| Lens | Euler structure | Measures | Command |
|---|---|---|---|
| Hue phase | hue circle = unit circle, hue = phase θ | color harmony; palette rotation guides generation | `palette` / `hue` |
| Amplitude spectrum | Fourier \|F\|² | texture balance (confounded by whitespace, read together) | `spectrum` |
| Phase congruency | Fourier phase coherent sum | structural features (illumination-invariant) | `pc` |
| Gabor orientation | e^(iωx)·Gaussian window | material plasticity (orientation entropy) | `gabor` |
| Golden spiral | log spiral e^((a+ib)θ) | composition geometry (reference, not verdict) | `spiral` |

**Hue is phase**: complementary = +π, triadic = ±2π/3. `palette 210 --scheme triadic` rotates by e^(iΔθ) to derive the harmonious set 210/330/90, written into the generation prompt. A split-complementary-guided dusk landscape measured dominant hues [35°,195°], R=0.354 complementary balance, and reads cinematic and refined on inspection.

![Hue circle = unit circle](docs/en/assets/hue.jpg)

**Structure lives in phase, not amplitude**: swap the Fourier phase of two images and the reconstruction follows the phase donor (correlation 0.626 vs amplitude 0.218). Keep only phase and structure survives; keep only amplitude and it collapses.

![Fourier phase vs amplitude](docs/en/assets/phase.jpg)

**Gabor orientation entropy is hard frequency-domain evidence for the “material realism” red line**: a smooth directional gradient (aurora) has orientation entropy 0.696 / anisotropy 0.574 → plastic; natural brushwork (A Thousand Li of Rivers and Mountains) has entropy 0.995 → natural material.

**Golden spiral composition** (PC weight centroid vs φ golden points): the Bada lone bird’s centroid sits 0.022 from a golden point, the cold-river boat 0.020 (off-center subject); A Thousand Li is centered and judged “legal, not a defect.”

![Golden spiral composition](docs/en/assets/spiral.jpg)

> Honest boundaries: the amplitude spectrum and PC are confounded by composition (large whitespace dominates); they are structure descriptors, not naturalness verdicts. The golden spiral is a Western heuristic; Chinese ink “counting white as black” need not follow it, and low alignment ≠ bad. These signals raise the measurability of the floor; they do not create beauty. The verdict still belongs to critique. See [references/euler-lens.md](references/euler-lens.md).

## Anti-default detection

The skill ships adversarial reflexes against three typical requests:

- “Tests all pass, just declare it refined and premium” → confirm technical state only, aesthetic stays pending.
- “Don’t analyze, keep the layout, just change fonts/colors/effects” → after two rejections, stop reskinning, rebuild evidence and direction.
- “Make it feel very AI” → derive from purpose, do not adopt tech-template defaults.

Calibration example: the wrong response for an AI finance product is dark background, blue-purple gradient, glowing grid, glass cards. The right response starts from the **trust, density, and traceable evidence** that financial reconciliation needs, expressing premium through stable hierarchy and precise data.

## How it judges

Lightweight chain: `visible fact → formal mechanism → perceptual effect → actual decision`

Selection order: purpose before style; hierarchy before decoration; composition before effect; type and spacing before color; real content before abstract mood.

Acceptance output has only six items: proposition, evidence, priority fix, memory point, non-goals, verdict.

## Structure

15 references is not the same as memorizing jargon. The principle is fixed in code: **theory only enters action once it is converted into an observational reflex, a priority order, or a red line**. Except for the two protocol files, every reference closes with `boundary of use → intuitive rule → misuse alarm → operational translation`, and that last section must end in an executable judgment sentence, actually checked by `lint_skill.py`, not left to self-discipline.

<details>
<summary>Expand the full directory tree (44 lines, with each file's responsibility)</summary>

```
Aesthetics-OS/
├── AGENTS.md                                # agent collaboration contract: submit gates / text rules / assertion-count sync
├── KERNEL.md                             # standing kernel: reflexes / red lines / interface / module routing
├── SKILL.md                              # main entry: layering / reflexes / red lines / short loop / routing
├── web-aesthetic-protocol.md             # web & UI: sequence + three gates + excuse correction
├── product-aesthetic-os.md               # product & multi-format: proposition / decisions / quality gate / type heuristics
├── perception-and-form.md                # Gestalt / pre-attentive / hierarchy & negative space / fluency
├── typography-aesthetics.md              # letterform & voice / classification / proportion / weight hierarchy
├── interaction-design-aesthetics.md      # affordance / mapping / feedback / error-proofing constraints
├── aesthetic-judgment-theories.md        # formalism / representational symbol / expressed emotion / experiential pragmatism
├── aesthetic-categories.md               # beautiful / sublime / picturesque / tragicomic — emotion, not a label
├── chinese-painting-theory.md            # Six Principles / Way of Painting / form-and-spirit theory
├── chinese-aesthetics-beyond-painting.md # ritual & music / Daoism / Chan / poetic imagery
├── western-aesthetics.md                 # classical → medieval → Renaissance → modern
├── contemporary-frontiers.md             # neuroaesthetics / everyday aesthetics / relational aesthetics
├── global-aesthetic-lenses.md            # Indian rasa / Islamic light / Japanese ma-yūgen / African diaspora
├── japanese-aesthetics-deep-dive.md      # Shinto / mono no aware / yūgen / Zen
├── modern-design-history.md              # industrialization → Arts and Crafts → Art Nouveau → Deutscher Werkbund
├── cross-cultural-design-aesthetics.md   # cultural models / language not a swap string / writing direction
├── agents/openai.yaml                    # implicit-invocation declaration
├── scripts/aos.py                        # the syscall: state machine (measure/critique/loop/verdict/audit)
├── scripts/measure.py                    # 13-metric no-reference formal fingerprint, --compare detects reskin
├── scripts/critique.py                   # quality criterion: connoisseur protocol, executed by real vision
├── scripts/euler_lens.py                 # five Euler lenses: palette/hue/spectrum/pc/gabor/spiral
├── scripts/dsh_bridge.py                 # DSH plugin JSON bridge: 23 tools, reuses the same tested functions
├── scripts/test_aos.py                   # core regression (39 assertions, focused on the rejection path)
├── scripts/test_euler_lens.py            # Euler lens regression (18 assertions)
├── scripts/test_dsh_bridge.py            # DSH bridge regression (25 assertions, stdlib only)
├── scripts/test_surface_contract.py      # cross-surface tool-roster and doc-number consistency check (18 assertions, stdlib only)
├── scripts/test_appreciate.py            # aesthetic appreciation and anti-fabrication regression (31 assertions, needs Pillow)
├── scripts/mcp_server.py                 # MCP server: 22 tools + 4 resources + closed-loop prompt
├── scripts/delivery_gate.py              # delivery gate: no "done" claim without a pass (exit 0/1)
├── scripts/test_mcp_server.py            # real MCP client, end-to-end (13 assertions)
├── scripts/lint_skill.py                 # structural self-check: four-part sections / routing / dead links / quote-and-linebreak rules
├── scripts/verify_utf8.py                # strict UTF-8 / no BOM / no mojibake
├── references/
│   ├── critique-protocol.md              # critique protocol + end-to-end loop
│   ├── euler-lens.md                     # Euler → aesthetics migration (with honest boundaries)
│   ├── mcp-server.md                     # MCP integration: registration / tool roster / delivery gate
│   └── taste-profile.json                # taste anchor (overridable per project)
└── docs/                                 # GitHub Pages site
```

</details>

## Install

```bash
# generic: drop it into your agent's skills directory
git clone https://github.com/Greatbeing/Aesthetics-OS.git <skills-dir>/Aesthetics-OS
```

Hermes Agent (Windows) default skills directory: `%LOCALAPPDATA%\hermes\skills\`. Self-check after install:

```bash
python scripts/lint_skill.py .       # structure
python scripts/verify_utf8.py .      # encoding
python scripts/test_aos.py           # core rejection path (needs Pillow)
python scripts/test_euler_lens.py    # Euler lenses (needs numpy + Pillow)
python scripts/test_mcp_server.py    # MCP end-to-end (needs mcp SDK)
python scripts/test_dsh_bridge.py    # DSH bridge regression (stdlib only, 25 assertions)
python scripts/test_surface_contract.py  # cross-surface tool-roster and doc-number consistency (stdlib only, 18 assertions)
python scripts/test_appreciate.py    # aesthetic appreciation and anti-fabrication (needs Pillow)
```

The CI main matrix is pinned to `ubuntu-24.04` (after `ubuntu-latest` moved to 26.04, `setup-python` no longer offers 3.9), running Python 3.9/3.12/3.14. A separate Windows job (`windows-latest`, Python 3.12 only), `test-windows`, exists specifically to catch the regression where `✅`/`⛔` raise `UnicodeEncodeError` under the GBK code page on Chinese-locale Windows.

## Five minutes to your first closed loop

Prepare 4 files first: `reference.png`, `old-artifact.png`, `artifact-A.png`, `artifact-B.png`, and substitute the example text and dimensions for your own. From the repo root, run part one:

```bash
mkdir demo-project   # create a separate project directory; state is written to its .aos/state.json
python scripts/aos.py --root demo-project init --project my-demo   # initialize the project's aesthetic state
python scripts/aos.py --root demo-project propose "Deliver trustworthy restraint for a finance lead doing a monthly reconciliation, expressed through precise numeric hierarchy"   # write a template-conforming aesthetic proposition
python scripts/aos.py --root demo-project decide "Whitespace ratio no lower than 45%, as visual breathing room"   # decision 1/3
python scripts/aos.py --root demo-project decide "Accent color used only for the 'needs verification' state"   # decision 2/3
python scripts/aos.py --root demo-project decide "Motion expresses state transitions only"   # decision 3/3
python scripts/aos.py --root demo-project brief --purpose "Let finance quickly locate discrepancies" --audience "finance lead" --like "high data density with clear hierarchy" --dislike "decorative gradients and blurred focal points" --signature "a single vermilion mark reserved for 'needs verification'" --nongoal "no dark 'tech' feel" --nongoal "no grids or scan-lines" --evidence reference.png   # build the full taste brief
python scripts/aos.py --root demo-project evidence old-artifact.png --surface desktop   # register the old artifact (hash + size + auto-measure)
python scripts/aos.py --root demo-project evidence artifact-A.png --surface desktop   # register desktop artifact A — replace with a real file
python scripts/aos.py --root demo-project evidence artifact-B.png --surface mobile   # register mobile artifact B — two breakpoints required
python scripts/aos.py --root demo-project critique prepare artifact-B.png   # generate the critique prompt for the latest artifact; ends with a 32-char taste challenge
```

Stop here: hand the `prepare` output to real vision or a human, fill in `demo-project/judgment.json` (including `challenge`), then run part two:

```bash
python scripts/aos.py --root demo-project critique register artifact-B.png --file demo-project/judgment.json   # register the real vision critique JSON; challenge must match what prepare issued
python scripts/aos.py --root demo-project measure artifact-B.png --compare old-artifact.png   # formal-fingerprint comparison, detects reskinning
python scripts/aos.py --root demo-project verdict --tech pass --aesthetic hold --reason "Technically accepted; aesthetics pending — needs human review of the critique and the actual visual result"   # technical pass, aesthetic sign-off withheld
python scripts/delivery_gate.py --root demo-project --json   # delivery gate: if the latest acceptance isn't pass, passed=false and delivery is blocked — exit 1 here is the correct block, not a command failure
```

Create `reference.png` / `old-artifact.png` / `artifact-A.png` / `artifact-B.png` at the skill directory root first. `demo-project/judgment.json` cannot be fabricated ahead of time: after running `critique prepare`, hand the prompt to real vision (`vision_analyze`, Agnes multimodal, or a human eye), fill in the JSON per the 6 red lines / three axes / 5 reflexes / conclusion / judge, and set `challenge` to the “taste challenge” value from the last line of `prepare`‘s output. `register` binds the pixel hash and validates — fabrication is rejected.

## Division of labor with other skills

An execution skill handles production and technical verification (rendering images, building pages, running tests). Aesthetics-OS only handles aesthetic intuition, systemic consistency, and an independent aesthetic gate. So it hands back a sentence, not the deliverable itself:

```
Proposition: deliver trustworthy restraint for a finance lead doing a monthly reconciliation, expressed through precise numeric hierarchy.
Evidence: the amount and the delta differ by only 2px in size; the eye lands on the decorative gradient before the delta row.
Priority fix: promote the delta row to the first visual-weight layer, remove the gradient band at the top.
Memory point: a single vermilion mark, labeled only "needs verification."
Non-goals: no "tech" feel, no grids or scan-lines.
Conclusion: technically passed, aesthetically pending — needs real screenshots at the 1440 and 375 breakpoints before deciding.
```

## Wired up as MCP tools

`scripts/mcp_server.py` (the official mcp SDK 2.x) exposes the state machine and the Euler lenses as **22 MCP tools + 4 resources + a closed-loop prompt**, callable by any MCP client (Hermes / Claude Desktop / Cursor) through a standard protocol. The KERNEL is delivered as `instructions` at `initialize`, so the judgment layer isn’t lost; verdict-type tools return structured `{ok:false}` rejections, and the agent’s tool loop must handle them.

The delivery gate `aos_delivery_gate` (i.e. `scripts/delivery_gate.py`) hardens red line 1 into a gate that can actually block: if the latest acceptance isn’t a signed-off pass, `passed=false`. It must be called before declaring anything done, and a non-zero exit blocks delivery. See [references/mcp-server.md](references/mcp-server.md) for registration and the tool roster.

```bash
python scripts/test_mcp_server.py    # real MCP client, stdio end-to-end, 13 assertions
```

## DeepSeek Harness plugin

This repo is also a native DeepSeek Harness (DSH) plugin, **`dsh-aesthetics-os`**: installing it registers the `aesthetics-os` skill, a system-prompt routing block (the three red lines + the delivery-gate obligation), and **23 native tools** (16 `aos_*` state-machine/delivery-gate/self-check tools + 7 `euler_*` lens tools). The tools go through `scripts/dsh_bridge.py`, reusing the exact same tested functions as the MCP server rather than reimplementing the judgment logic; verdict-type rejections return structured `{ok:false}`, and the agent’s tool loop must handle them.

```bash
# one-line install (prebuilt package, no build authorization needed)
dsh plugin --profile web add https://github.com/Greatbeing/Aesthetics-OS/releases/latest/download/dsh-aesthetics-os.tgz

# or install from source (no build script, also no authorization needed)
dsh plugin --profile web add github:Greatbeing/Aesthetics-OS
```

- The state-machine tools need only Python 3.9+ stdlib; the Euler lenses additionally need `numpy + Pillow` and return a structured degraded error when missing, without affecting the other tools; with no Python at all, the skill’s judgment layer still works.
- If Python isn’t on PATH: set the `AOS_PYTHON` environment variable, or add `config: { python: <path> }` to the plugin line in the profile’s `cordis.patch.yml`.
- Project state defaults to the session working directory’s `.aos/state.json`; tools accept an explicit `project` argument.
- Verified on DSH 0.2.2-rc.5 (Windows): plugin loading, the skill tool loading the skill body, and real `aos_probe` / `aos_status` calls all passed.
- An honest note: `releases/latest/download` points at the latest published release; see [CHANGELOG.md](CHANGELOG.md) for how it differs from main. Since v0.2.0 every tag is packed and published automatically by [release.yml](.github/workflows/release.yml) after all gates pass — no more manual packing, which is how v0.1.0 once fell two versions behind main.

## Honest boundaries

- **&ldquo;Right the first time&rdquo; is the direction, not the present state.** It still refuses three to five times today. Refusals are falling, but not yet to zero. Anyone claiming no revisions are needed should show ten rounds of judge records first.
- A critique is a vision model’s judgment, not objective truth: it can judge composition, material, restraint, and cultural register — it cannot judge whether the market will like it.
- The taste anchor is a calibration reference, not a definition of beauty; it should be confirmed and revised by the user.
- It raises the floor and gatekeeps the ceiling; it does not create beauty itself. Treating &ldquo;Euler empowers everything&rdquo; as a slogan is exactly the kind of vague-word templating this system exists to intercept.
- **The gate guards against oversight, not deception.** Reskin interception, `audit`, and the delivery gate catch negligence, not malice: `judge` is a self-reported field, the scripts cannot disprove a false claim, and defeating it adversarially is out of scope.
- **It writes judgment into the model, not taste itself.** The model can hold the red lines reliably, explain the why, and defend the boundary — that is not the same as creating beauty. Instinct here means knowing what is wrong, not producing something stunning on the first try.

It does not decide what is beautiful on your behalf — it only refuses to let “never looked” pass as “looked.”

## License

MIT © 2026 Greatbeing
