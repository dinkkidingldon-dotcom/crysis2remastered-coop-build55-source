# VIRIT

Мобильная стратегия в реальном времени для Android и iOS. Люди из закрытых городов и Сплетение заражённых воюют за вирит — фиолетовые кристаллы, которые растут в зелёных зонах. Инопланетяне появятся во второй фазе.

Игра написана на JavaScript с Three.js: PBR-материалы, HDRI-освещение, тени, фотограмметрический ландшафт и анимированные модели. Нативные приложения собираются через Capacitor 9.

Лор, баланс, план развития и монетизации описаны в [docs/DESIGN.md](docs/DESIGN.md).

## Что внутри

| Путь | Что там |
|---|---|
| `src/world.js`, `src/ai.js`, `src/config.js` | Симуляция: экономика, бой, паутина Сплетения, подъём трупов, ИИ противников, баланс |
| `src/three/` | 3D-рендер: ландшафт, модели, эффекты, туман войны |
| `src/hud.js`, `src/input.js`, `src/main.js` | Командная панель, управление (тач, мышь, клавиатура), меню |
| `assets/manifest.json` | Список сторонних моделей и текстур с лицензиями |
| `scripts/fetch-assets.mjs` | Скачивает и сжимает ассеты, пишет `CREDITS.md` |
| `scripts/icons.mjs` | Рисует иконку и заставки для Android, iOS и веба |
| `public/` | Готовые ассеты (модели glb, текстуры webp, небо hdr) |
| `android/`, `ios/` | Нативные проекты Capacitor |

## Сборка

Нужны Node.js 24+ и npm.

```bash
npm ci
npm run build        # собирает www/
npm run serve        # http://localhost:5173
```

### Android (APK)

Нужны JDK 21 и Android SDK (платформа 37, build-tools 37).

```bash
npm run apk          # = build + cap sync + gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Для Google Play и RuStore соберите подписанный AAB: `cd android && ./gradlew bundleRelease` с ключом в `android/keystore.properties`.

GitHub Actions собирает отладочный APK при каждом пуше в `virit/` (см. `.github/workflows/virit-android.yml`).

### iOS

Нужен Mac с Xcode 26+.

```bash
npm run ios          # build + cap sync + открывает Xcode
```

В Xcode выберите команду разработчика (Signing & Capabilities) и запустите на устройстве или отправьте в App Store Connect.

### Ассеты

Модели и текстуры уже лежат в `public/`. Чтобы скачать их заново (нужен токен Sketchfab, подставляется прокси):

```bash
node scripts/fetch-assets.mjs            # всё
node scripts/fetch-assets.mjs --only tank,hq --force
```

Скрипт принимает только лицензии CC BY и CC0 и обновляет `CREDITS.md` и `public/credits.json`. Экран «Авторы» в главном меню показывает этот список.

## Управление

- **Тач:** тап — выбрать, тап по земле — приказ, перетаскивание — камера, щипок — зум, кнопка «Рамка» — выделение рамкой.
- **Мышь:** ЛКМ — выбрать или выделить рамкой, ПКМ — приказ (на карточке войск — отменить заказ), колесо — зум, средняя кнопка или стрелки — камера.
- **Клавиши:** `A` — атака с ходу, `S` — стоп, `B` / `T` — вкладки «Строения» / «Войска», `1–9` — карточки открытой вкладки, `Q` — вся армия, `I` — инженер без дела, `R` — точка сбора, `Пробел` — к выбранному.

## Лицензии

Код игры принадлежит автору проекта. Сторонние модели, текстуры и HDRI распространяются по CC BY 4.0 и CC0; авторы и ссылки перечислены в [CREDITS.md](CREDITS.md) и в игре.
