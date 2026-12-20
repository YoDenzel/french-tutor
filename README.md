# Français · Socratic Tutor Tracker

Личный трекер прогресса и программа обучения французскому (A1 → A2 → B1+) для занятий с `socratic-tutor`.

Без сборки и зависимостей: открывается локально в браузере и деплоится как чистая статика на GitHub Pages или Vercel.

## Структура

- `index.html`, `styles.css`, `app.js` — интерфейс (прогресс, программа, повторение со спойлерами, история и экспорт `resume from:`)
- `data/state.js` — единый источник истины: карта навыков (0–5), программа по веткам, открытые ошибки/пробелы, шпаргалка и история сессий
- `AGENTS.md` — правила автоматического обновления `data/state.js` для агента

## Как открыть локально

```bash
open ~/french-tutor/index.html
```

## Деплой (чтобы открывать с телефона)

### Вариант 1: GitHub Pages
1. Создай репозиторий на GitHub (публичный или приватный с Pro) и запушь этот каталог:
   ```bash
   cd ~/french-tutor
   git remote add origin <repo-url>
   git push -u origin main
   ```
2. В настройках репозитория: **Settings → Pages → Deploy from a branch → `main` / `/ (root)`**.
3. После каждого обновления прогресса достаточно `git commit && git push`, и сайт обновится за ~30 секунд.

### Вариант 2: Vercel
```bash
cd ~/french-tutor
npx vercel --prod
```
Или подключи GitHub-репозиторий в Vercel (Framework Preset: `Other`, Output Directory: `.`).
