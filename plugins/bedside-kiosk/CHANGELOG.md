# Changelog — bedside-kiosk

## 1.0.4 — 2026-12-23

- Návrh „Signál“ dokončený, plugin je označený jako synced.

## 1.0.3 — 2026-12-23

- Vzhled Signál: okna a nastavení podle nového návrhu.

## 1.0.2 — 2026-12-23

- Nový vzhled „Signál“: místo v menu a prvky v horní liště podle nového návrhu.

## 1.0.1

- The settings group "Druhý monitor" is composed from `k.ui` (setting, switch, text).
  Its switch is now a real `role="switch"`; it looks the same.

## 1.0.0
- Ported from KC 1.0.23 (monitor.js, /api/monitor, the Controller's "Druhý monitor" group, public/js/ui/screenlock.js + the #screenLock header button).
- New: service `monitor.v1`, event `bedside-kiosk.monitor` (the settings group repaints without waiting for the poll), health line.
