# Wiki проекта Distro-space

Эта Wiki разбирает проект снизу вверх: сначала то, что видит посетитель, затем обработку запросов, хранение данных, Kubernetes, мониторинг и доставку изменений. Она описывает текущие файлы репозитория и не заменяет конфигурацию окружения.

В документе намеренно нет реальных адресов, значений секретов и числовых портов. Ссылки на файлы ведут к исходникам, где описаны соответствующие компоненты.

## Карта проекта

~~~mermaid
flowchart TD
    B["Браузер"] --> CF["Cloudflare: внешний прокси"]
    CF --> TR["Traefik: вход в кластер"]
    TR --> ING["Kubernetes Ingress"]
    ING --> NG["Nginx"]
    NG --> UI["HTML, CSS, JavaScript"]
    NG --> PHP["PHP-FPM и PHP API"]
    UI --> PHP
    PHP --> DB[("MySQL")]
    PHP --> REDIS[("Redis: PHP-сессии")]
    PHP --> CHAT["ChatBot и KnowledgeBase"]
    CHAT --> DB
    PHP -->|успешный вход администратора| BOT["Telegram bot"]
    DB --> LOG["logs: история действий"]
    PR["Prometheus"] -->|сбор метрик| EX["Экспортёры и проверки доступности"]
    EX --> PR
    PR -->|правила оповещений| AM["Alertmanager"]
    PR -->|источник данных| GF["Grafana"]
    TR --> GATE["Фильтр доступа и PHP ForwardAuth"]
    GATE --> GF
    AM --> BOT
    BOT --> TG["Telegram Bot API"]

    GH["GitHub Actions"] --> CHECK["Checks"]
    CHECK --> DEP["Deploy job"]
    DEP --> ANS["Ansible"]
    ANS --> BUILD["Buildah: образы по fingerprint исходников"]
    BUILD --> REG["GHCR"]
    ANS --> K3S["k3s: Kubernetes-ресурсы"]
    REG --> K3S
~~~

## Страницы Wiki

| Раздел | Что объясняет |
| --- | --- |
| [Браузер и frontend](01-frontend.md) | HTML, CSS, JavaScript, страницы сайта и авторизация в интерфейсе |
| [Входящий трафик](02-edge-and-routing.md) | Cloudflare, Traefik, Ingress и Nginx |
| [PHP и данные](03-application-and-data.md) | PHP-FPM, API, сессии, чат, MySQL и связи таблиц |
| [Kubernetes](04-kubernetes.md) | k3s, объекты приложения, сети, хранилище и ограничения |
| [Мониторинг](05-monitoring.md) | Prometheus, Grafana, Alertmanager, экспортёры и Telegram bot |
| [Сборка и доставка](06-build-and-deploy.md) | проверки, GitHub Actions, Ansible, Buildah и образы |
| [Эксплуатация и разбор ошибок](07-operations.md) | как читать симптомы, проверять слой сбоя и планировать изменения |

## Как читать схему

Запрос страницы идёт от браузера через внешний прокси, Traefik и Ingress к Nginx. Nginx отдаёт статические файлы либо передаёт PHP-запрос PHP-FPM. PHP работает с MySQL, хранит серверные сессии в Redis и при необходимости вызывает чат-логику или Telegram bot.

Отдельно работает контур наблюдаемости: Prometheus собирает метрики, Grafana показывает их, Alertmanager направляет сработавшие правила боту, а бот отправляет сообщения в Telegram. Успешный вход администратора также попадает в базу и становится событием для бота.

GitHub Actions проверяет изменения и запускает Ansible Deploy для подходящего commit. Ansible собирает только образы, чьи исходники изменились, и обновляет Kubernetes-ресурсы. Первичная установка и обычный update — разные сценарии.

## Что в проекте не является текущим runtime

Docker Compose сохранён как материал раннего этапа, но активная среда развёртывания — k3s. Redis используется как серверное хранилище PHP-сессий. Terraform, ORM и RabbitMQ не входят в текущий стек.

Папка docs содержит также иллюстрации и примеры конфигураций. Если картинка и текст расходятся с исходниками, ориентируйся на актуальные манифесты и Ansible-шаблоны.

- [Проверки безопасности и runtime-защита](08-security-scanning.md)
- [План обновления k3s](09-k3s-upgrade-plan.md)
