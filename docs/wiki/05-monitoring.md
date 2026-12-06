# Мониторинг и оповещения

## Компоненты наблюдаемости

| Компонент | Что делает |
| --- | --- |
| Prometheus | Собирает метрики и вычисляет правила оповещений |
| Grafana | Показывает метрики Prometheus в дашбордах |
| Alertmanager | Группирует, маршрутизирует и отправляет сработавшие алерты |
| kube-state-metrics | Экспортирует состояние объектов Kubernetes |
| Node Exporter | Экспортирует показатели узла |
| cAdvisor | Даёт метрики контейнеров через интеграцию кластера |
| Nginx Exporter | Отдаёт метрики веб-сервера |
| MySQL Exporter | Отдаёт метрики базы |
| Blackbox Exporter | Проверяет доступность веб-целей и сервисов |

Prometheus собирает данные из экспортёров и выполняет проверки доступности. Grafana читает Prometheus как источник данных; она не собирает метрики самостоятельно.

Основные Kubernetes-компоненты мониторинга устанавливаются через Helm chart kube-prometheus-stack. Дополнительные экспортёры и правила проекта описаны отдельно в k3s/monitoring/ и шаблонах Ansible.

## Поток алерта

~~~mermaid
flowchart LR
    Prometheus -->|scrape request| Exporters
    Exporters -->|metrics response| Prometheus
    Exporters -->|probe| Workloads
    Grafana -->|query metrics| Prometheus
    Prometheus -->|сработавшее правило| Alertmanager["Alertmanager"]
    Alertmanager -->|внутренний webhook| Bot["Telegram bot"]
    Bot -->|HTTPS| Telegram["Telegram Bot API"]

    Admin["Администратор"] --> Cloudflare["Cloudflare"]
    Cloudflare --> Traefik["Traefik"]
    Traefik --> ForwardAuth["PHP ForwardAuth"]
    ForwardAuth --> Session["PHP проверяет сессию в Redis"]
    Session -->|разрешение| Grafana
~~~

1. Prometheus собирает метрики и вычисляет правило.
2. При выполнении условия Prometheus передаёт событие Alertmanager.
3. Alertmanager применяет маршрутизацию и вызывает внутренний webhook Telegram bot.
4. Telegram bot формирует русское сообщение и отправляет его через Telegram Bot API.

Бот также отправляет сообщение **«Бот запущен!»** при старте процесса. Это сигнал о старте конкретного процесса, а не отдельная проверка доставки каждого будущего алерта.

PHP передаёт боту отдельное событие после успешного входа администратора. Это событие сначала записывается в журнал приложения, затем отправляется в Telegram.

## Доступ к Grafana

Графический интерфейс Grafana закрыт несколькими слоями:

- Cloudflare proxy и список допустимых источников;
- Traefik middleware с PHP ForwardAuth;
- проверка действующей сессии администратора сайта;
- отдельная авторизация внутри Grafana.

Поэтому ссылка на Grafana не делает её публично доступной сама по себе. Ошибка доступа может возникнуть на Cloudflare-фильтре, ForwardAuth, маршрутизации Ingress или при входе в самой Grafana.

## Защита и логи

Traefik access log настраивается так, чтобы дать Fail2ban данные о неуспешных входах в Grafana, не сохраняя все заголовки подряд. Fail2ban использует Cloudflare API для блокировки источников, нарушающих правило. Хостовая защита также включает firewall и Fail2ban для SSH.

Фактические адресные диапазоны Cloudflare и секреты API хранятся в настройках окружения и в Wiki не публикуются.

Ansible меняет отдельный Pod только при изменении его образа или Pod template. Для Blackbox Exporter в Pod template включён fingerprint его ConfigMap: изменение probe-настроек запускает его rollout, неизменная конфигурация не трогает Pod.
