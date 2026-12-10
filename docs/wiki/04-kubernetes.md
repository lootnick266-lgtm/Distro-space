# Kubernetes и k3s

## Зачем здесь k3s

k3s — облегчённый дистрибутив Kubernetes для управления приложением на сервере. Kubernetes следит за желаемым состоянием: какие Pod должны работать, как их находить и что делать после сбоя процесса.

Текущая установка обслуживается одним выделенным сервером. Несколько реплик Nginx повышают устойчивость процесса веб-сервера, но не создают отказоустойчивость между узлами: отказ единственного сервера затронет весь кластер.

## Пространства имён

- distro-space — сайт, PHP, MySQL и Telegram bot;
- monitoring — Prometheus, Grafana, Alertmanager и экспортёры;
- kube-system — системные компоненты k3s, включая Traefik и DNS.

Разделение namespace упрощает политику доступа и поиск ресурсов. Оно само по себе не является сетевым межсетевым экраном — это делают NetworkPolicy.

## Объекты приложения

| Объект | Задача в Distro-space |
| --- | --- |
| Deployment | Управляет заменяемыми Pod Nginx, PHP и Telegram bot |
| StatefulSet | Управляет MySQL и Redis с устойчивой идентичностью и хранилищем |
| Service | Находит Pod по label и предоставляет стабильное внутреннее имя |
| Ingress | Описывает, куда направлять входящие веб-запросы |
| PersistentVolumeClaim | Запрашивает постоянное хранилище для MySQL и Redis |
| NetworkPolicy | Ограничивает, какие Pod могут обмениваться трафиком |
| Kustomization | Собирает базовые YAML-ресурсы и подстановки образов |

В базовых манифестах предусмотрены две реплики Nginx и по одной реплике PHP, MySQL, Redis и Telegram bot. Это состояние манифестов, а не обещание высокой доступности на случай отказа узла.

## Ресурсы приложения в k3s

Это ER-схема Kubernetes-ресурсов в namespace `distro-space`.

~~~mermaid
erDiagram
    NAMESPACE ||--o{ DEPLOYMENT : "содержит"
    NAMESPACE ||--o{ STATEFULSET : "содержит"
    NAMESPACE ||--o{ SERVICE : "содержит"
    NAMESPACE ||--o{ INGRESS : "содержит"
    NAMESPACE ||--o{ SECRET : "содержит"

    DEPLOYMENT ||--o{ REPLICASET : "управляет"
    REPLICASET ||--o{ POD : "создаёт"
    STATEFULSET ||--o{ POD : "управляет"
    POD ||--|{ CONTAINER : "содержит"
    CONTAINER }o--|| IMAGE : "запускает"

    SERVICE }o--o{ POD : "выбирает"
    INGRESS ||--|| SERVICE : "направляет к"
    STATEFULSET ||--o{ PVC : "создаёт запрос"
    POD }o--o{ PVC : "монтирует"
    POD }o--o{ SECRET : "использует"

    NAMESPACE {
        string name "distro-space"
    }
    DEPLOYMENT {
        string names "nginx, php, telegrambot"
        int nginxReplicas "2"
        int phpReplicas "1"
        int telegrambotReplicas "1"
    }
    STATEFULSET {
        string names "db, redis"
        int replicas "1 each"
    }
    POD {
        string names "nginx, php, telegrambot, db-0, redis-0"
    }
    CONTAINER {
        string names "nginx, php-fpm, telegrambot, mysql, redis"
    }
    SERVICE {
        string names "nginx, php, db, redis, telegrambot"
        string type "ClusterIP"
    }
    INGRESS {
        string name "distro-space"
        string class "traefik"
        string backend "nginx"
        string host "задаётся при развёртывании"
    }
    SECRET {
        string names "mysql credentials, telegram bot credentials"
    }
    PVC {
        string names "db-data-db-0, redis-data-redis-0"
        string size "5Gi MySQL, 1Gi Redis"
        string storageClass "local-path"
    }
    IMAGE {
        string release "локальный тег или src-<content fingerprint>"
    }
~~~

В локальных манифестах и на VPS могут использоваться разные имена образов: локальная VM работает с подготовленными локальными образами, а Deploy собирает и публикует для VPS образы с тегом на основе fingerprint исходников.

## Как применяются манифесты

В k3s/base/kustomization.yaml перечислены ресурсы приложения. Ansible формирует отдельный runtime Kustomization, подставляет целевые образы и применяет набор ресурсов. Базовые файлы остаются понятным источником конфигурации, а различия между локальной средой и VPS задаются при развёртывании.

Образы для VPS получают content fingerprint: если изменились только публичные страницы, выбирается Nginx-образ; если изменился PHP-код — PHP-образ; если изменился код Go-бота или его сборочные файлы — образ бота. Изменение одного компонента не должно менять fingerprint другого.

## Сеть внутри кластера

~~~mermaid
flowchart LR
    subgraph App["Namespace приложения"]
        Nginx["Nginx"]
        PHP["PHP"]
        DB[("MySQL")]
        Redis[("Redis")]
        Bot["Telegram bot"]
        DNS["DNS-запросы приложений"]
        Deny["default-deny"]
        DBPVC[("PVC MySQL")]
        RedisPVC[("PVC Redis")]
        Nginx --> PHP
        PHP --> DB
        PHP --> Redis
        PHP --> Bot
        Bot --> PublicHTTPS
        DB --- DBPVC
        Redis --- RedisPVC
        Deny -. "остальные входящие и исходящие связи запрещены" .-> Nginx
        Deny -.-> PHP
        Deny -.-> DB
        Deny -.-> Redis
        Deny -.-> Bot
    end
    CoreDNS["CoreDNS в kube-system"]
    DNS -. "DNS-запросы для Pod" .-> CoreDNS
    PublicHTTPS["Публичный HTTPS"]
    Traefik["Traefik"] --> Nginx
    NginxExporter["Nginx Exporter"] --> Nginx
    Blackbox --> Nginx
    Blackbox --> DB
    MySQLExporter["MySQL Exporter"] --> DB
    Alertmanager["Alertmanager"] -->|webhook| Bot
~~~

## Сетевые ограничения приложения

NetworkPolicy в `distro-space` по умолчанию закрывают входящий и исходящий трафик подов. В таблице перечислены разрешённые связи внутри кластера; DNS разрешён всем подам, а для Telegram bot отдельно открыт исходящий HTTPS.

| Источник | Назначение | Тип связи |
| --- | --- | --- |
| kube-system / Traefik | distro-space / Nginx | Входящий веб-трафик |
| monitoring / Nginx Exporter | distro-space / Nginx | Сбор метрик |
| monitoring / Blackbox Exporter | distro-space / Nginx | Проверка доступности |
| distro-space / Nginx | distro-space / PHP-FPM | Обработка PHP-запросов |
| distro-space / PHP-FPM | distro-space / MySQL | Работа с данными |
| distro-space / PHP-FPM | distro-space / Redis | Серверные сессии |
| monitoring / MySQL Exporter | distro-space / MySQL | Сбор метрик |
| monitoring / Blackbox Exporter | distro-space / MySQL | Проверка доступности |
| monitoring / Alertmanager | distro-space / Telegram bot | Webhook алертов |
| distro-space / PHP-FPM | distro-space / Telegram bot | События приложения |
| distro-space / все поды | CoreDNS в kube-system | Разрешение имён |

Telegram bot может отправлять HTTPS-запросы на публичные IPv4-адреса; локальные, частные и служебные диапазоны исключены. NetworkPolicy не фильтрует это соединение по доменному имени Telegram и не задаёт отдельные разрешения IPv6.

NetworkPolicy ограничивает трафик подов приложения, но не заменяет firewall узла и правила доступа к NodePort. Namespace `monitoring` и `kube-system` этими политиками не изолируются. Исходящая почта из PHP сейчас не настроена.

Файлы политик включены в [k3s/base/kustomization.yaml](../../k3s/base/kustomization.yaml). Если применять их вручную, сначала добавь разрешающие правила, затем default deny:

~~~bash
kubectl apply -f k3s/base/networkpolicy-allow.yaml
kubectl apply -f k3s/base/networkpolicy-default-deny.yaml
~~~

Удаление этих двух наборов правил возвращает namespace к прежнему состоянию без изоляции:

~~~bash
kubectl delete --ignore-not-found=true \
  -f k3s/base/networkpolicy-default-deny.yaml \
  -f k3s/base/networkpolicy-allow.yaml
~~~

## Хранилище и перезапуски

MySQL хранит данные на постоянном томе. Удаление или пересоздание Pod базы не должно само по себе означать удаление PVC. Не удаляй PVC при диагностике обычного сбоя.

Redis работает как StatefulSet с отдельным PVC `redis-data` и сохраняет изменения в AOF с `appendfsync everysec`. При отказе узла можно потерять до последней секунды записей; `local-path` привязан к узлу и не обеспечивает отказоустойчивую репликацию. Redis не публикуется наружу: NetworkPolicy разрешает входящие подключения только от PHP. Не удаляй PVC Redis при обычном обновлении приложения.

Мониторинг в новой установке по умолчанию использует временное хранилище, если отдельно не включена персистентность. Это означает, что история метрик и состояние Grafana не равны постоянной резервной копии.

Readiness-проба показывает, готов ли Pod принимать запросы; liveness-проба помогает Kubernetes перезапустить зависший процесс. Перезапуск Pod — восстановление процесса, а не устранение первопричины.

Для приложений Ansible отключает автоматическое монтирование токена ServiceAccount в шаблоне Pod. Приложение не должно обращаться к Kubernetes API напрямую без отдельной необходимости.
