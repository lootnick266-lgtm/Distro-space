# Эксплуатация и разбор ошибок

Диагностику начинай с определения слоя. Браузерный симптом не всегда означает, что неисправен сам PHP или Kubernetes.

## Быстрая схема диагностики инфраструктуры

~~~mermaid
flowchart TD
    Symptom{"Какой симптом?"}
    Symptom -->|Bad Gateway| Gateway["Ingress и маршрут"]
    Gateway --> GatewaySvc["Service и готовые endpoints"]
    GatewaySvc --> GatewayPod["Готовность Nginx или PHP Pod"]
    GatewayPod --> GatewayPolicy["Разрешает ли NetworkPolicy нужный поток?"]

    Symptom -->|Grafana Forbidden| Source["Cloudflare: допустим ли источник?"]
    Source --> Forward["Traefik: прошёл ли PHP ForwardAuth?"]
    Forward --> Session["Есть ли действующая admin-сессия?"]
    Session --> GrafanaLogin["Отдельная авторизация Grafana"]

    Symptom -->|Prometheus TargetDown| Target["Состояние target в Prometheus"]
    Target --> ExporterSvc["Service, selector и endpoints экспортёра"]
    ExporterSvc --> ExporterPod["Готовность Pod и процесс"]
    ExporterPod --> TargetPolicy["Разрешает ли NetworkPolicy путь сбора?"]

    Symptom -->|Повторный старт бота| Rollout["Изменился ли образ или Pod template?"]
    Rollout --> Credentials["Изменились ли credentials fingerprint?"]
    Rollout --> Events["Проверить Pod events и логи"]
~~~

## CSS или изображение возвращает 404

Проверь:

1. URL ассета в HTML и регистр имени файла;
2. существует ли этот файл в репозитории и входит ли он в публичную директорию;
3. не устарел ли путь в Nginx-образе или кэш браузера;
4. обслуживает ли запрос нужный Nginx Ingress и Service.

Статические файлы находятся в Nginx-образе. Пересборка PHP не добавит отсутствующий CSS в Nginx.

## Сайт возвращает Bad Gateway

Последовательно проверь:

1. выбрал ли Traefik правильный Ingress;
2. есть ли у Nginx Service готовые endpoints;
3. готовы ли Nginx Pod и его readiness-проверки;
4. если запрос PHP-страницы — доступен ли PHP Service и готов ли PHP-FPM;
5. разрешает ли NetworkPolicy нужное направление.

Ошибка на границе Cloudflare может скрывать исходный ответ от Traefik, поэтому полезно сопоставить внешний симптом с access log и состоянием ресурсов внутри кластера.

## Grafana отвечает Forbidden или недоступна

- Forbidden обычно указывает на ограничение источника или отказ PHP ForwardAuth. Проверь, что авторизация сайта действует и роль соответствует требованиям.
- Ошибка входа после прохождения ForwardAuth относится к учётной записи Grafana.
- Gateway-ошибка требует проверить Ingress, middleware, Service и готовность Grafana Pod.

Не отключай защитный middleware для диагностики на публичном окружении. Сначала установи, какой слой отказал.

## Prometheus сообщает TargetDown

Проверь состояние конкретной цели в Prometheus, затем:

- существует ли Service экспортёра;
- совпадают ли его селектор и labels готового Pod;
- готов ли Pod и слушает ли ожидаемый процесс;
- допускает ли NetworkPolicy путь от Prometheus до цели;
- если цель Blackbox — отвечает ли сам проверяемый сервис.

TargetDown описывает неработающую цель сбора метрик; он не всегда означает, что пользователи не могут открыть сайт.

## В Telegram повторяется «Бот запущен!»

Это сообщение отправляется при запуске Go-процесса. Новый образ бота или изменение его credentials закономерно запускают Pod заново. Перезапуск также возможен после сбоя процесса или по решению kubelet.

В Deploy-логе проверь, какие образы выбраны по fingerprint. Если бот не менялся, проверь результат применения Deployment и события Pod: причины могут быть вне сборки образа. Повторное сообщение само по себе не означает, что бот получил алерт от Prometheus.

## Изменение схемы MySQL

Обычный Deploy не является миграцией базы. Перед изменением таблиц нужно определить:

- совместимы ли старая и новая версии приложения во время rollout;
- как сохранить и проверить резервную копию;
- как применить миграцию и что делать при частичном отказе;
- как подтвердить данные после обновления.

Файл начальной схемы применяется при создании пустой БД. Изменение этого файла не меняет уже существующие таблицы.

## Безопасные первые команды

Перед командами убедись, что kubectl подключён к нужному кластеру. Следующие команды только читают состояние:

~~~bash
kubectl get pods -A
kubectl get deployments,statefulsets,services,ingress -n distro-space
kubectl get events -n distro-space --sort-by=.lastTimestamp
kubectl logs deployment/nginx -n distro-space
~~~

Не удаляй Pod, PVC, Secret или namespace как первый диагностический шаг. Перезапуск может скрыть симптом, а удаление постоянного тома способно привести к потере данных.
