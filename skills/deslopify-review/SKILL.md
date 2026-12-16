---
name: deslopify-review
description: Аудит сайту чи сторінки за скілом deslopify-ui без правок у коді: що на ньому створює враження ШІ-бурди, зі скріншотами, у звіті-артефакті. Використовуй коли користувач каже "/deslopify-review", "deslopify review", "ревʼю на ШІ-вигляд", "оціни сайт на ШІ-бурду", "аудит deslopify" і дає url.
---

# Deslopify: review

Режим review скіла `deslopify-ui`: лише оцінка, код не змінюється, рішень звіт не пропонує. Усі правила, скрипти й формат звіту — у `~/.claude/skills/deslopify-ui/SKILL.md`; прочитай його перед роботою.

1. Перевір сайт за всіма розділами скіла: скрипти `check_fonts.py`, `check_headings.mjs`, `check_heading_text.mjs`, `check_clickables.mjs`, `check_contrast.mjs`, `check_consistency.mjs` (з `--shots`), решту (тексти, повтори, кнопки, CTA, іконки) — очима по скріншотах. Банери cookie й попапи ховай через `--hide`.
2. Збери `deslopify-audit.json` з `"mode": "review"` за розділом «Звіт»: статус кожного правила з `report/rules.json`, факти в `problem`, скріншот у кожній претензії, для шрифтів — зразок тексту кожним шрифтом (`"tight": true`).
3. Збери звіт `report/build_report.mjs` і опублікуй артефактом (повторний review того самого сайту — у той самий артефакт). Дай посилання й одним рядком головне.
