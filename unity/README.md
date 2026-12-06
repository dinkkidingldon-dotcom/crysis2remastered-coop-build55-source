# VIRIT на Unity

Порт игры из `virit/` (Three.js + Capacitor) на Unity 6 LTS для Android и iOS.

## Статус: что проверено, а что нет

| Часть | Где | Проверено |
|---|---|---|
| Симуляция и ИИ (карта, рельеф, пути, мир, бой, экономика, паутина, ИИ) | `Assets/Virit/Core` | **Да.** C# повторяет JS бит в бит. Тесты сравнивают карты, рельеф, пути и 6 полных матчей ИИ против ИИ с эталоном из JS. |
| Графика, HUD, меню, ввод, звук | `Assets/Virit/Game`, `Assets/Virit/Resources/Shaders` | **Только компиляция** (через `dotnet` с эталонными сборками UnityEngine). В редакторе Unity **ещё не запускалось**. |
| Настройка проекта и сборка | `Assets/Virit/Editor` | **Не компилировалось** (в облаке нет UnityEditor.dll). |

При первом запуске в Unity возможны ошибки. Если что-то не так, пришлите текст из окна Console. Скорее всего могут подвести:

- импорт анимаций glTFast (Legacy или Mecanim);
- компиляция шейдеров;
- поворот моделей;
- масштаб интерфейса.

## Как открыть

1. Установите **Unity Hub** и в нём **Unity 6 LTS** (6000.0.x) с модулями:
   - **Android Build Support** (OpenJDK, Android SDK & NDK Tools);
   - **iOS Build Support** (если есть Mac).

   Проект создан под 6000.0.23f1; Hub предложит открыть его в установленной версии 6000.0.x.
2. Откройте в Hub папку `unity/` **внутри этого репозитория**. Модели копируются из соседней папки `../virit/public`.
3. При первом открытии настройка запускается сама (её же делает меню **VIRIT → Setup project**):
   - ставит пакет `com.unity.meshopt.decompress`: модели сжаты meshopt, а glTFast читает их только с этим пакетом. Потом скрипты перезагружаются;
   - копирует 40 моделей (`*.glb`, около 280 МБ) в `Assets/Virit/Resources/Models` и `credits.json` для экрана авторов. Импорт занимает несколько минут;
   - создаёт сцену `Assets/Scenes/Main.unity` и добавляет её в сборку;
   - выставляет Player Settings: Linear, IL2CPP, ARM64, Android 7.0+, ландшафтная ориентация, `com.virit.game`.

   Если модели остались без мешей, запустите **VIRIT → Reimport models**.
4. Откройте `Assets/Scenes/Main.unity` и нажмите **Play**. Сцена пустая: игра собирает всё сама из кода (`GameRoot`). В редакторе управление мышью и клавиатурой, на телефоне — касаниями.

## Сборка

- **Android:** **VIRIT → Build Android APK** → `unity/Builds/Android/virit.apk`.
- **iOS:** **VIRIT → Build iOS (Xcode project)** → `unity/Builds/iOS`, дальше в Xcode на Mac.
- **Из командной строки:** запустите два раза. В первый раз ставится пакет, во второй идёт сборка.

  ```
  Unity -batchmode -quit -projectPath unity -executeMethod Virit.EditorTools.ViritSetup.Setup
  Unity -batchmode -quit -projectPath unity -executeMethod Virit.EditorTools.ViritSetup.BuildAndroid
  ```

- **GitHub Actions:** `.github/workflows/virit-unity.yml`.
  - Всегда гоняет тесты ядра и проверку компиляции.
  - APK собирает через GameCI, только когда в репозитории есть секреты `UNITY_LICENSE`, `UNITY_EMAIL`, `UNITY_PASSWORD` (Settings → Secrets and variables → Actions). Как получить файл лицензии, написано в документации GameCI (game.ci, раздел Activation).
- **Google Play:** нужен AAB, а базовый модуль ограничен 150 МБ. Модели больше, так что для Play придётся настроить Play Asset Delivery. Это ещё не сделано.

## Устройство

- **`Assets/Virit/Core`** — симуляция без зависимостей от движка (asmdef `Virit.Core`, `noEngineReferences`):
  - фиксированный шаг 60 Гц;
  - мир на плоскости в пикселях JS-версии;
  - ИИ.
- **`Assets/Virit/Game`** — всё, что видно и слышно:
  - `GameRoot`: загрузка, цикл матча, выделение, команды;
  - `Ground` (рельеф, текстура земли, туман войны), `CityView` (руины), `VeinsView` (жилы и кристаллы вирита);
  - `Models` / `ModelAnim` / `Views` (модели юнитов и зданий, анимации, цвет команды);
  - `Effects` (выстрелы, взрывы, дым), `RtsCamera`, `InputController`;
  - `Hud` (боковая панель, радар), `Menu`;
  - `Sfx` (звуки синтезируются при запуске, как в WebAudio-версии);
  - `Strings` (тексты, генерируются из `virit/src/i18n.js`).
- **`Assets/Virit/Resources/Shaders`** — шейдеры Built-in RP:
  - `World`: земля и здания, туман войны, паутина заражённых;
  - `Veins`, `Water`, `Unlit`, `Additive`.
- **`Assets/Virit/Editor`** — настройка проекта и сборка.

Если модели нет, вместо неё рисуется простая фигура, так что игра запускается и без моделей.

## Тесты

Из корня репозитория:

```
dotnet test unity/Tests/Virit.Core.Tests       # ядро против эталона из JS
dotnet build unity/Tests/Virit.Game.Compile    # компиляция игровых скриптов
node unity/Tests/parity/dump.mjs               # пересоздать эталон после правок в virit/src
node unity/Tests/parity/strings.mjs            # пересоздать Strings.cs из virit/src/i18n.js
```

## Модели и авторы

Модели взяты с Sketchfab (CC-BY / CC0) и Poly Haven (CC0). Список авторов есть в игре (меню **Авторы**) и в `virit/CREDITS.md`.
