# Джерела списків шрифтів

Зібрано 2026-12-15. Біля кожного джерела вказано, наскільки воно надійне.

## Виміри

- [AGI Hunt: аналіз 11 442 сайтів Lovable](https://agihunt.info/en/p/1a2770c5e908c4669e8aa8340f1). Переказ статті Varun Peru (дані HTTP Archive, жовтень 2026): Inter 25,6 % проти 1,5 % по вебу (×17) і ×1,8 від дизайнерських сайтів. Перекоси щодо дизайнерських сайтів: JetBrains Mono ×6,0, Fraunces ×5,0, Space Grotesk ×3,8. Roboto і Open Sans у вибірці Lovable не перепредставлені. Оригінал статті перевірити не вдалося.
- [DIXI: Why AI websites all look the same](https://www.dixi.agency/blog/why-ai-websites-look-the-same). Дані Krebs по ~500 сайтах: центрований hero на Inter або generic sans у 23,5 %.

## Заяви вендорів

- [Anthropic: Prompting Claude Opus 4.8, розділ «Design and frontend defaults»](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-4-8). Описує house style: кремовий фон ~#F4F1EA, серифний дисплей (Georgia, Fraunces, Playfair), курсивні слова-акценти, теракотовий або бурштиновий акцент. Список уникання: Inter, Roboto, Arial, system fonts. Попереджає, що загальні заборони зсувають модель на інший фіксований дефолт.
- [Anthropic: Improving frontend design through Skills](https://claude.com/blog/improving-frontend-design-through-skills) (листопад 2025). Never use: Inter, Roboto, Open Sans, Lato, системні шрифти. Модель усе одно сходиться на Space Grotesk. Рекомендовані альтернативи (JetBrains Mono, Fira Code, Space Grotesk, Playfair Display, Crimson Pro, IBM Plex, Source Sans 3, Bricolage Grotesque, Newsreader) стали наступним шаром дефолтів.
- [anthropics/skills, frontend-design SKILL.md](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md). Конкретних шрифтів не називає. Маркери: одне акцентне слово в заголовку, капс-лейбли, моно для дрібних лейблів даних, кремовий фон із серифом і теракотою (~#D97757).
- [OpenAI: Designing delightful frontends with GPT-5.4](https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5-4). Уникати стеків Inter, Roboto, Arial, system.
- [OpenAI: frontend prompt guide (GPT-5.5)](https://developers.openai.com/api/docs/guides/frontend-prompt). Шрифтів не називає, обмежує фіолетові градієнти, беж/крем, темно-синій і коричневий. Трекінг 0.
- [OpenAI Codex: frontend designs](https://developers.openai.com/codex/use-cases/frontend-designs). Модель тяжіє до найчастотніших патернів, конкретних шрифтів не називає.

## Думки й списки без методики

- [Squareblack: AI Slop Typography](https://squareblack.com/slop-typography.html). Inter 56 %, Fraunces 50 %, DM Sans 19 %, Instrument Serif 12 %, Playfair Display 6 % (методика не вказана). Також перелічує Plus Jakarta Sans, Manrope, Outfit, Poppins, Montserrat, Raleway, Nunito, Figtree, Oswald, Bebas Neue, Merriweather, Rubik, General Sans, Satoshi, Clash Display, Cabinet Grotesk.
- [Sailop: Anti-slop prompt template 2026](https://sailop.com/blog/anti-slop-prompt-template-2026). Geist і Geist Mono як дефолт create-next-app. Space Grotesk над Inter як маркер. Рекомендації GPT-5: Inter, Geist, Mona Sans, IBM Plex Sans, Manrope (переказ, не перевірено).
- [Wright Mode: Everything Claude Design makes looks the same](https://wrightmode.substack.com/p/everything-claude-design-makes-looks). Список: Inter, Roboto, Poppins, Montserrat, Open Sans, системні шрифти. Кремовий фон Claude, теракота.
- [DevDigest: AI Design Slop, 16 patterns](https://www.developersdigest.tech/blog/ai-design-slop-and-how-to-spot-it). Inter, Geist, комбінація Space Grotesk + Instrument Serif + Geist.
- [Medium: AI slop has a uniform](https://medium.com/@seems.legit/ai-slop-has-a-uniform-and-i-found-it-on-a-site-i-built-8f2d44897a46), [prg.sh](https://prg.sh/ramblings/Why-Your-AI-Keeps-Building-the-Same-Purple-Gradient-Website), [khalidbuilds](https://khalidbuilds.com/guides/deslop-ai-website).

## Пошук: title, назва сайту, сніпет

Зібрано 2026-12-16.

- [Google Search Central: Influencing your title links](https://developers.google.com/search/docs/appearance/title-link). Google переписує title, що не описує сторінку: шаблонні, застарілі, з повтором ключових слів, лише назва сайту.
- [Google Search Central: Site names](https://developers.google.com/search/docs/appearance/site-names). Назву сайту над результатом Google бере з JSON-LD `WebSite` (`name`, `alternateName`) на головній, а також з title, заголовків і `og:site_name`. Без цих даних показує домен.
- [Google Search Central: Control your snippets](https://developers.google.com/search/docs/appearance/snippet). Сніпет береться з тексту сторінки або з meta description. `data-nosnippet` виключає частину сторінки зі сніпета і працює на `span`, `div`, `section`.
- Видача prettif.ai (скріншот користувача, 2026-12-16): назва написана трьома способами (prettif.ai, Prettifai, Prettif.ai), назва стоїть на початку чи посередині title, розділювачі «|», «—», «·» змішані. Title головної замінено на «prettif.ai», а сніпет узято з прихованого меню зі злиплим текстом «done for youSeven».
