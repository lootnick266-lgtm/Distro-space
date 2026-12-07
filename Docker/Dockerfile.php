FROM php:8.2-fpm

RUN docker-php-ext-install mysqli pdo pdo_mysql \
 && pecl install redis-6.3.0 \
 && docker-php-ext-enable redis \
 && printf '%s\n' \
    'session.save_handler = redis' \
    'session.save_path = "tcp://redis:6379?database=0&prefix=distro_space_session:&timeout=2.5&read_timeout=2.5"' \
    'session.gc_maxlifetime = 86400' \
    'session.use_strict_mode = 1' \
    'session.use_only_cookies = 1' \
    'session.use_trans_sid = 0' \
    'redis.session.locking_enabled = 1' \
    > /usr/local/etc/php/conf.d/redis-session.ini

WORKDIR /var/www/localhost

COPY src/       /var/www/localhost/src/
COPY public/    /var/www/localhost/public/

RUN sed -i 's/^listen = .*/listen = 0.0.0.0:9000/' /usr/local/etc/php-fpm.d/www.conf

EXPOSE 9000