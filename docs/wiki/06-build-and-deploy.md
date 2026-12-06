# Проверки, сборка и Deploy

## GitHub Actions

Workflow Checks выполняет проверки проекта на push и pull request. Помимо обычных тестов, отдельный job security запускает Semgrep с community-набором security-audit по активному PHP/JavaScript/Go-коду, а Checkov — по Kubernetes-манифестам и Ansible playbooks/задачам роли. Локальный inventory и Kubernetes Secret-манифест не входят в область Checkov. Версии CLI закреплены в scripts/requirements-security.txt, а pip-кэш job привязан к этому файлу.

Первый запуск сканеров служит базовой линией: найденные правила показываются в Actions, но пока не блокируют deploy. Ошибка установки или запуска сканера блокирует security job и deploy. После разбора существующих находок можно отдельно включить блокировку по выбранным правилам.

Telegram-бот получает restart, если изменился односторонний fingerprint токена и ID чата. Fingerprint хранится в metadata Kubernetes Secret; значения Telegram credentials Ansible не выводит. При первом деплое после добавления fingerprint он записывается как baseline без дополнительного restart.

После успешной проверки push в основную ветку workflow может перейти к job Deploy. Для commit только с README и docs/ шаги развёртывания пропускаются. Если GitHub API не может определить изменённые файлы, workflow безопасно продолжает Deploy, чтобы не потерять реальное изменение. Запуски продакшен-деплоя выполняются последовательно.

Проверки можно запускать локально через scripts/check.sh. Проверка работающего кластера описана отдельно в scripts/health.py; интеграционная проверка NetworkPolicy находится в scripts/security.py.

## Ansible: первичная установка и обновление

Ansible описывает сервер и развёртывание в коде:

- ansible/site.yml — bootstrap нового выделенного сервера: firewall, Fail2ban, k3s, Helm, приложение, мониторинг и runtime-проверки;
- ansible/deploy.yml — update-only сценарий для уже управляемого сервера; он не запускает первичный bootstrap и не выполняет миграцию БД;
- ansible/validate.yml — проверка и рендер Kubernetes-шаблонов без подключения к целевому серверу.

Роль ansible/roles/distro/ содержит задачи, значения по умолчанию, шаблоны и файлы, необходимые этим сценариям.

## Образы

Buildah собирает PHP, Nginx и Telegram bot из очищенного build context и публикует образы в GHCR. Скрипт scripts/prepare-build-context.py строит этот контекст по allowlist и считает отдельный fingerprint для каждого образа.

Redis использует официальный образ `redis:8.10.4-alpine3.23`, который k3s загружает из registry; Buildah его не собирает. PHP-образ включает закреплённую стабильную версию расширения PhpRedis.

Входы образов различаются:

- PHP: PHP-контроллеры и классы, runtime-конфигурационный шаблон и Dockerfile PHP;
- Nginx: публичные страницы, CSS, JavaScript, изображения и конфигурация Nginx;
- Telegram bot: Go-исходник, Go-модульные файлы и Dockerfile бота.

Если fingerprint совпадает с текущим образом, этот образ переиспользуется. Если меняется fingerprint, Kubernetes меняет ссылку образа в Deployment и делает rollout соответствующего компонента. Например, изменение только CSS меняет Nginx-образ; изменение обработчика успешного входа администратора меняет PHP и Telegram bot, потому что обе стороны этого обмена меняются.

Скрипт сборки перечисляет Git-файлы только из src/ и public/, затем копирует оттуда разрешённые типы файлов и необходимые Docker-конфигурации. docs/wiki/ и остальные каталоги не попадают в build context и не передаются на VPS. Ansible копирует манифесты только из списка resources базового Kustomization. Локальные секреты, env-файлы, дампы базы и README также исключены. Runtime credentials передаются отдельно средствами GitHub Actions, Ansible и Kubernetes Secret.

Для Redis задайте `distro_redis_password` в вашем внешнем зашифрованном Ansible Vault-файле: случайная URL-safe строка длиной не менее 32 символов. Не добавляйте пароль в репозиторий. Deploy применяет отдельный Kubernetes Secret до StatefulSet и PHP Deployment; Redis остаётся в `protected-mode`, а пароль не попадает в аргументы процесса Redis.

При автоматическом deploy пароль передаётся из GitHub Actions Secret `REDIS_PASSWORD`. Для ручного запуска Ansible значение хранится только во внешнем зашифрованном Vault-файле.

## Из чего состоит обычный deploy

~~~mermaid
flowchart TD
    Push["Push или pull request"] --> Checks["GitHub Actions: Checks"]
    Checks -->|ошибка| Stop["Deploy не запускается"]
    Checks -->|успешный push в основную ветку| DocsOnly{"Изменились только README и docs?"}
    DocsOnly -->|Да| Skip["Deploy пропускается"]
    DocsOnly -->|Нет| Ansible["Ansible Deploy"]
    Ansible --> Context["Allowlist build context"]
    Context --> Fingerprint{"Изменился fingerprint образа?"}
    Fingerprint -->|Да| Build["Buildah собирает нужный образ"]
    Build --> Registry["GHCR"]
    Fingerprint -->|Нет| Reuse["Текущий образ переиспользуется"]
    Registry --> Apply["Ansible обновляет Kubernetes-ресурсы"]
    Reuse --> Apply
    Apply --> Ready["Ожидание MySQL и Redis, затем health-check"]
~~~

1. GitHub Actions проверяет commit.
2. Ansible проверяет, что целевой сервер уже управляется проектом.
3. Изменившиеся образы собираются и публикуются в GHCR.
4. Обновляются необходимые приложения, конфигурации и правила мониторинга.
5. Ansible ждёт готовности MySQL и Redis до завершения обновления веб-компонентов.
6. Runtime health-check проверяет, что компоненты поднялись и основные сценарии доступны.

Обычный Deploy не очищает данные MySQL, не заменяет постоянный том и не применяет изменения схемы автоматически. Изменение БД требует отдельной миграции с планом совместимости и резервным копированием.

Docker Compose и ранние Compose-файлы не являются текущим способом запуска приложения. Dockerfiles остаются рецептами образов; на VPS сборкой управляет Ansible через Buildah. Terraform в текущем репозитории не используется.
