FROM docker.io/library/php:8.2.36-fpm-alpine3.24
RUN apk upgrade --no-cache \
 && apk add --no-cache oniguruma libpq postgresql17-client \
 && apk add --no-cache --virtual .build-deps $PHPIZE_DEPS oniguruma-dev postgresql-dev \
 && docker-php-ext-install -j2 mysqli pdo_mysql pdo_pgsql mbstring \
 && curl -fsSL --connect-timeout 10 --max-time 120 https://pecl.php.net/get/redis-6.3.0.tgz -o /tmp/redis-source.tgz \
 && echo "0d5141f634bd1db6c1ddcda053d25ecf2c4fc1c395430d534fd3f8d51dd7f0b5  /tmp/redis-source.tgz" | sha256sum -c - \
 && pecl install /tmp/redis-source.tgz \
 && docker-php-ext-enable redis \
 && apk del .build-deps \
 && rm -f /tmp/redis-source.tgz
COPY ansible/roles/distro/files/php-runtime.ini /usr/local/etc/php/conf.d/distro-runtime.ini
WORKDIR /var/www/localhost
COPY src/ /var/www/localhost/src/
COPY public/ /var/www/localhost/public/
USER 82:82
EXPOSE 9000