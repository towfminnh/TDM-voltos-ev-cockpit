# DESIGN.md — TDM Precision Instrument Design System

> **Brand:** **TDM** (Zero legacy brand names permitted anywhere in UI, config, code, or docs.)  
> **Direction:** Industrial Hardware EV Instrument Cluster — inspired by **Polestar, Porsche Taycan, BMW CE 04, and Braun (Dieter Rams)** functional minimalism.  
> **Anti-Slop Contract (Taste Principles):**
> - NO neon glows, NO `<feGaussianBlur>` SVG filters, NO ambient `radial-gradient` blobs.
> - NO purple/violet accents, NO generic navy+neon-green (`#00E676`) palettes.
> - NO emoji icons in instrument chrome — use crisp geometric monochrome SVG icons.
> - NO nested card-in-card-in-card soup — use a flat **single-plane fascia** divided by crisp `1px` architectural hairlines.
> - NO decorative pulsing dots or redundant eyebrow pills.

---

## 1. Color Tokens

### Night Mode — Matte Anodized Graphite (Cockpit Default & Mobile App)
| Token | Hex | Role |
| :--- | :---: | :--- |
| `--bg-canvas` | `#0E1013` | Outer anodized bezel / screen canvas |
| `--bg-surface` | `#14171C` | Primary instrument bay surface |
| `--bg-elevated` | `#1B1F26` | Interactive button / segmented control surface |
| `--border-hairline` | `#262B34` | Structural `1px` divider rules |
| `--text-primary` | `#F2F1EC` | Warm optical white (reduces halation at night) |
| `--text-secondary` | `#9CA3AF` | Instrument labels & units |
| `--text-muted` | `#626975` | Inactive scale ticks & secondary metadata |

### Daylight Mode — Matte Paper LCD (Vietnam Noon Sun Legibility)
| Token | Hex | Role |
| :--- | :---: | :--- |
| `--bg-canvas` | `#ECEBE6` | Matte anti-glare LCD frame |
| `--bg-surface` | `#F7F6F2` | High-contrast paper reading plane |
| `--bg-elevated` | `#E6E4DD` | Interactive control surface |
| `--border-hairline` | `#D1CFC6` | Crisp printed-scale divider rules |
| `--text-primary` | `#111317` | Jet ink high-contrast numerals |
| `--text-secondary` | `#4A4F59` | Clear secondary labels |
| `--text-muted` | `#6F747E` | Scale ticks & subtle captions |

### TDM Brand & Drive Mode Accents (Restrained Industrial Discipline)
| Token | Night | Day | Usage |
| :--- | :---: | :---: | :--- |
| **TDM Vermilion (`SPORT` / Brand Mark)** | `#E8501A` | `#C83F0E` | TDM emblem accent, SPORT power arc, primary CTA |
| **Sage Teal (`ECO` & Regen)** | `#18A97C` | `#0D7A58` | ECO power arc, regenerative braking arc, Hanoi LEZ |
| **Slate Optical (`NORMAL`)** | `#E6E8EC` | `#16191F` | Clean neutral white/black precision arc (Polestar style) |

### ISO 2575 Mandatory Safety Tell-Tales (Never Altered)
- **Red (Critical / Stop):** `#DC2626` (BMS Overheat, Cell Imbalance, Kickstand, Theft)
- **Amber (Warning / Caution):** `#D97706` (Low Battery <15%, AI Degraded Fallback, BMS Warning)
- **Green (Active / Normal):** `#16A34A` (Turn Signals, READY)
- **Blue (High Beam):** `#2563EB` (High Beam)

---

## 2. Typography
- **Display & UI:** `'Inter', 'Space Grotesk', system-ui, -apple-system, sans-serif`
- **Numeric / Instrument Scales:** `'IBM Plex Mono', 'JetBrains Mono', ui-monospace, monospace` with `font-variant-numeric: tabular-nums`.
- **Hero Speedometer:** `clamp(4.75rem, 11vw, 7.25rem)`, weight `600`, tracking `-0.045em`, line-height `0.95`.
- **Micro Scale Labels:** `11px–12px`, weight `600`, uppercase, tracking `0.09em`.

---

## 3. Structural Rules
1. **Cockpit (`cockpit-kiosk/`):** Unified 3-bay automotive fascia (`[25% Battery/AI] | [50% Mechanical Gauge] | [25% Nav/LEZ]`) divided strictly by `1px` vertical hairlines under a `56px` ISO 2575 top strip. Zero floating shadow cards.
2. **Mobile App (`mobile-app/`):** Matching matte obsidian `#0E1013` canvas with flat hairline rows, `#E8501A` Vermilion TDM monogram & active markers, crisp rectangular radius (`4px–10px`, no chunky bubbly `18px` pills), high-contrast numeric telemetry, and clean 4-tab bottom bar.
3. **Brand Purity:** Every vehicle ID (`TDM-VN-2027-XXXX`), model (`TDM Nova S1` / `TDM Nova Pro`), VIN prefix (`RLVTD2027HN...`), station (`TDM Swap Station`), service center (`TDM Service Center`), and UI label strictly uses **TDM**.
