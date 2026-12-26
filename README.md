# Revify

Interactive supercar engine sound & gearbox simulator with a Spotify-inspired dark studio UI, real-time 48 kHz `AudioWorklet` physical waveguide synthesis, real-world exhaust pipe metallurgy modeling, and live mechanical cutaway visualizers.

## Included Engines
- **Porsche 911 GT3 (992)** — 4.0L Naturally Aspirated Boxer-6 (`1-6-2-4-3-5`, 9,000 RPM, 7-Speed PDK / 6-Speed Manual)
- **Ferrari 12Cilindri (F140HD)** — 6.5L 65° Naturally Aspirated V12 (`1-7-5-11-3-9-6-12-2-8-4-10` with alternating 65°/55° intervals, 9,500 RPM, 8-Speed F1 DCT / 6-Speed Gated)
- **Lamborghini Temerario (L411)** — 4.0L Hot-V Twin-Turbo Flat-Plane V8 (`1-8-3-6-4-5-2-7`, 10,000 RPM, 2.5 bar twin-turbo spool + BOV flutter, 8-Speed Graziano DCT / 6-Speed Gated)
- **Toyota Supra MK4 (2JZ-GTE)** — 3.0L Built Big Single Turbo Inline-6 (`1-5-3-6-2-4`, 8,500 RPM, 2.4 bar boost, Getrag V160 ratios, and No-BOV `STUTUTU` compressor surge flutter)

## Real-World Exhaust Pipe Systems
- OEM Valved Stainless (T304, 1.4mm)
- H-Pipe Touring Stainless (1.2mm)
- Akrapovič Slip-On Titanium (Grade 5, 1.0mm)
- Kline Innovation Inconel 625 X-Pipe (0.65mm)
- Novitec Race Straight-Pipe

## Keyboard Controls
- `R` / `Enter` — Start / Stop Engine
- `W` / `↑` — Rev / Throttle
- `S` / `↓` — Brake
- `E` / `→` — Upshift
- `Q` / `←` — Downshift
- `N` — Neutral
- `Space` — Clutch (Manual mode)

## Run Locally
```bash
npm install
npm run dev
```
