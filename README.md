# Boss Arena 3D

Мобильная 3D-арена на Three.js (ES Modules + importmap, без сборки) с боссом в 3 фазы,
оглушением и ультой в слоу-мо. Вся геометрия, свет и звук генерируются процедурно.

**Играть:** https://grenkagamerik-droid.github.io/boss-arena-3d/

## Управление

| Действие | Телефон | ПК |
|---|---|---|
| Движение | виртуальный стик в левой части экрана | WASD / стрелки |
| Атака | кнопка **HIT** | Space |
| Рывок | кнопка **DASH** | F |
| Ульта | зажать **ULT**, навести пальцем, отпустить | зажать Q, мышь, отпустить |
| Debug-оверлей | кнопка **DBG** | ` (тильда) |
| Рестарт | кнопка RETRY | R |

## Структура

- `src/sim.js` — чистая симуляция (без DOM/Three.js), гоняется в Node
- `src/render.js` — сцена, модели, телеграфы, `InstancedMesh`-пулы частиц/шлейфов/волн
- `src/audio.js` — процедурные звуки на Web Audio API
- `src/input.js` — тач + клавиатура/мышь
- `src/ui.js` — HUD и debug-оверлей
- `src/main.js` — фиксированный шаг симуляции, хитстоп, цикл

## Проверки

```bash
node --check src/*.js          # синтаксис
node tests/sim.test.mjs        # 896 проверок чистой симуляции
```

Браузерный смок (`tests/smoke.mjs`) требует `puppeteer-core` + Chrome и локальный сервер:
```bash
python3 -m http.server 8099 &
node tests/smoke.mjs
```
