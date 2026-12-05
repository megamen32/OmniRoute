# Посторонние дефекты

## OpenCode free-tier endpoint expectation

- Симптом: `tests/unit/opencode-glm53-flash-free-context.test.ts` ожидает `https://opencode.ai/inference/openai/v1/chat/completions`, а ветка кандидата 3.8.54 возвращает `https://opencode.ai/inference/v1/chat/completions`.
- Расположение: `open-sse/executors/opencode.ts` и `tests/unit/opencode-glm53-flash-free-context.test.ts`.
- Воспроизведение: `node --import tsx/esm --test tests/unit/opencode-glm53-flash-free-context.test.ts` в ветке `fix/zcode-flash-routing-20261118`.
- Контекст: обнаружено при проверке кандидата GLM Flash. К текущему исправлению native ZCode hydration не относится.

## Native ZCode text-content fixture на 14fbe92ddc

- Симптом: три проверки возвращают 502. Тесты разборки Responses text parts и сохранения tool payload ждут 200, тест отклонения недопустимых частей ждёт 400.
- Расположение: `tests/unit/zcode-native-text-content.test.ts` и Start-dispatch в `open-sse/executors/zcode.ts`. Мок допускает `getView` и `generateWorkspaceText`, а Start входит в `NativeZcodeSessionBridge` с RPC для сессии.
- Воспроизведение: `env -u DATA_DIR -u OMNIROUTE_PLUGINS_DIR DISABLE_SQLITE_AUTO_BACKUP=true node --import tsx/esm --import ./open-sse/utils/setupPolyfill.ts --import ./tests/_setup/isolateDataDir.ts --test --test-force-exit tests/unit/zcode-native-text-content.test.ts`.
- Контекст: одинаковые статусы и ошибки в архиве live-базиса `14fbe92ddc` и в рабочем дереве с патчем видимого reasoning. Тесты не изменялись в рамках релиза.

## Локальный ZCode fixture с тегами reasoning после видимого текста

- Симптом: синтетический <think> после уже видимого текста остаётся в content, даже когда такой же фрагмент есть в structured reasoning. Начальный tagged блок с совпадающим structured reasoning может удваиваться.
- Расположение: open-sse/executors/zcode/responseText.ts и modelResponse в open-sse/executors/zcode.ts.
- Воспроизведение: запустить checks/think-leak-compiled.cjs из кейса omniroute-reasoning-20261123 на пакете fd21ae7b, проверить proseBeforeToolStructured и prefixedStructured.
- Контекст: отдельный синтетический результат. Реальный инцидент прошёл по прямому MiniMax M2.7.

## GigaChat через прокси возвращает SELF_SIGNED_CERT

- Симптом: в журнале omniroute@20128.service от 23 ноября 2026 года, 09:08:41 по Екатеринбургу, есть две ошибки SELF_SIGNED_CERT, одна в проверке здоровья GigaChat.
- Проверка: фильтр SELF_SIGNED_CERT в журнале за 04:08:40–04:08:43 UTC. Причина ошибки сертификата пока не установлена. Прямой MiniMax на том же сервере прошёл проверку сертификата и вернул ответ модели.

## Комбо agentmemory-glm53-minimax31 переведён на платный GLM API, MiniMax сдвинут на вторую позицию

- Симптом: живой приватный запрос к combo `agentmemory-glm53-minimax31` (id
  `56a82506-fa27-4bfe-a515-d7bb5dfe4a96`) обслуживается моделью `glm-5.3-flash`
  (платный GLM API), а не MiniMax M3.1 Flash. Состояние комбо: `updatedAt
2026-11-11T13:56:03.225Z`, version 2, порядок 1) `agentmemory-glm-api`
  `glm/glm-5.3-flash` («1 - GLM API»), 2) `am-7 minimax/MiniMax-M3.1-Flash`,
  3-4) `opencode-zen/glm-5.3-flash-free` x2. Ранее (07.11) платные цели
  `glm/glm-5.3-flash` (am-5) и `bigmodel/glm-5.3-flash` (am-6) были удалены из
  этого комбо намеренно, а MiniMax стоял первым.
- Расположение: запись комбо в live-базисе OmniRoute (`/api/combos/{id}`) на
  server-100; правка внесена через admin API, не скриптом
  `~/.omniroute/scripts/rebuild-combos.sh` (cron 06:00 МСК этот комбо не ведёт —
  он управляет только `subagent`, `orchestrator`, `subagent-free`,
  `subagent-cheap`, и строки про `agentmemory-glm53-minimax31` в нём нет).
- Воспроизведение: `GET /api/combos/56a82506-fa27-4bfe-a515-d7bb5dfe4a96` с
  админ-ключом; затем приватный chat completion с выделенным ключом
  `agentmemory-intelligence` — в ответе `"model":"glm-5.3-flash"`.
- Контекст: найдено 24.11.2026 при разборе счётчика отказов `mem::summarize` в
  AgentMemory 0.9.32 (server-88). Приоритет платного GLM API противоречит
  заданному владельцем правилу «только GLM/MiniMax, без GPT/Claude/OpenRouter»
  и прямому требованию «никаких платных GLM API» при выдаче комбо 07.11.2026.
  Приоритеты в этой сессии не менял (запрет на смену модели), решение — за
  владельцем.

## omniroute-rebuild: этап «orchestrator» ежедневно падает с «only 0 mapped»

- Симптом: `omniroute-rebuild.service` каждый день выходит с кодом 1
  (`FAILED rebuild-combos: часть комбо не перезаписана`). Три этапа из четырёх
  проходят (`subagent` обновлён, `subagent-free` → 34 модели, `subagent-cheap`
  → 16 моделей), этап `build_orch` падает: `WARNING: unmapped` на весь топ-15
  Arena ELO (`gemini-4-carbon-high`, `gemini-4-neon-high`, `claude-opus-5.5`,
  `claude-opus-5.5-high`, `gemini-4-argon`, …) и `ERROR: only 0 mapped`.
- Расположение: `~/.omniroute/scripts/rebuild-combos.sh` — словарь
  соответствия `M` (строки 38–84) и `build_orch()` (строки 146–202); логи
  `~/.omniroute/scripts/rebuild-combos.log` и `rebuild-combos.cron.log`.
- Воспроизведение (только чтение):
  `grep -n 'only 0 mapped' ~/.omniroute/scripts/rebuild-combos.cron.log` —
  есть за 02 и 03.12.2026, итог `FAILED` также за 01.12.2026.
- Контекст: найдено 04.12.2026 при ответе на вопрос владельца «что он делает».
  Ручная таблица соответствия отстала от текущего рейтинга Arena, поэтому
  комбо `orchestrator` скриптом не обновляется. Два попутных дефекта там же:
  (1) двойной запуск в 06:00 — и cron (`0 6 * * *` в crontab), и
  `omniroute-rebuild.timer`; `flock` в скрипте нет, два процесса одновременно
  копируют базу 5,78 ГБ и пишут в `combos` (в `rebuild-combos.log` за
  03.12.2026 06:06 строки задвоены); (2) в `[Unit]` таймера стоит
  `Requires=omniroute-rebuild.service` вместо `Unit=` в `[Timer]`, из-за чего
  служба дополнительно запускается при каждом старте пользовательского
  менеджера (03.12.2026 20:25:00, сразу после загрузки; роутер ещё не был
  готов — `only 0 free models`). Не чинилось.

## omniroute-sqlite-backup: копии не создаются с 16.11.2026 — приёмник на server-44 отказывает из-за symlink

- Симптом: `omniroute-sqlite-backup.service` выходит с кодом 1 примерно через
  8 минут после старта (последний запуск 04.12.2026 03:43:54 → 03:52:02).
  Последняя успешная копия на server-44 —
  `omniroute-storage-20261116T001905Z.sqlite` (5,96 ГБ, 16.11.2026 03:24).
- Расположение: `~/.local/libexec/omniroute-sqlite-backup/backup.py`,
  `REMOTE_RECEIVER`: `root = Path('/home/roomhacker/.local/share/omniroute-standby-backups')`
  и защита `if root.is_symlink(): raise SystemExit('destination path is a symlink')`.
  На server-44 с 16.11.2026 18:22 этот путь — символическая ссылка на
  `/srv/storage/backups/server44/omniroute-standby`.
- Воспроизведение (только чтение):
  `ssh roomhacker@192.168.2.5 'python3 -c "from pathlib import Path; print(Path(\"/home/roomhacker/.local/share/omniroute-standby-backups\").is_symlink())"'`
  → `True`.
- Контекст: найдено 04.12.2026. Прочие предусловия проверены и в порядке: ssh
  в BatchMode проходит, `node` и `node:sqlite` есть локально (v22.22.2) и на
  server-44 (v22.23.1), в staging свободно 80 ГБ (нужно 11,1), на целевой
  файловой системе server-44 свободно 5,4 ТБ, каталог принадлежит roomhacker
  (0700). Код ошибки скрипт пишет только в журнал systemd, который на этом
  хосте для user-юнитов не читается (`journalctl --user` пуст), поэтому причина
  установлена проверкой шагов; полный прогон ради точного кода не делался.
  Возможное исправление (не внесено, решение за владельцем): указать в приёмнике
  реальный путь `/srv/storage/backups/server44/omniroute-standby` и проверять
  свободное место на этой файловой системе (сейчас preflight смотрит
  `/home/roomhacker`). Попутно: в целевом каталоге остались временные файлы от
  09.11.2026 (`.omniroute-storage-20261109T003842Z.sqlite.partial-*`,
  `.restore-check-*`).
