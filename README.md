# Français · Socratic Tutor v2

Сайт: **`https://yodenzel.github.io/french-tutor/`**

Личный мобильный PWA-тутор по французскому (`A1 → A2 → B1+`): интерактивные уроки, отдельный Anki-раздел на алгоритме **FSRS (`ts-fsrs`)**, озвучка `fr-FR`, офлайн-очередь IndexedDB и синхронизация с AI-тутором через **Supabase**.

## Как устроен цикл

1. **На телефоне (PWA «На экран Домой»):** открываешь `Сегодня` → повторяешь карточки FSRS или проходишь урок (теория, тап по немым буквам, сборка фраз, ввод с панелью акцентов, мини-диалоги). На любом шаге жмёшь `?` — вопрос прикрепляется прямо к текущему заданию.
2. **В чате с тутором:** пишешь **«обсудим урок»** — агент сам читает из Supabase твои попытки, открытые вопросы и проблемные карточки, разбирает вопросы и проверяет слабые места без подсказок.
3. **Мгновенный апдейт без `git push`:** агент вызывает `apply_debrief` → на телефоне появляются ответы на вопросы, обновлённый путь, новые карточки и следующий адаптивный урок.

## Настройка Supabase (один раз)

1. Создай проект на [supabase.com](https://supabase.com) → выполни `supabase/migrations/001_init.sql` в SQL Editor.
2. В Authentication → Providers → Email включи Email OTP (6-значный код), создай свой аккаунт, затем выключи **Allow new users to sign up**.
3. Пропиши `SUPABASE_URL` и `SUPABASE_ANON_KEY` в `src/config.js` и запушь в `main`.
4. Для авто-пинга (чтобы бесплатный проект не засыпал) добавь `SUPABASE_URL` и `SUPABASE_ANON_KEY` в GitHub Repo Secrets (`Settings → Secrets → Actions`).
5. Для локального доступа агента положи `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LEARNER_USER_ID` в `~/.french-tutor.env` (или подключи Supabase MCP).
