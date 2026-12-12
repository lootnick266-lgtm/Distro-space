<?php
declare(strict_types=1);

// Maintenance entry point: never expose deletion through HTTP.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('display_errors', '0');
try {
    $settings = [];
    foreach (['DB_HOST', 'DB_USER', 'DB_PASS', 'DB_NAME'] as $name) {
        $value = getenv($name);
        if ($value === false || $value === '') throw new RuntimeException('Configuration missing');
        $settings[$name] = $value;
    }
    $driver = getenv('DB_DRIVER') ?: 'mysql';
    $options = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false];
    if ($driver === 'mysql') {
        $port = getenv('DB_PORT') ?: '3306';
        $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $settings['DB_HOST'], $port, $settings['DB_NAME']);
        $options[PDO::ATTR_TIMEOUT] = 5;
    } elseif ($driver === 'pgsql') {
        $port = getenv('DB_PORT') ?: '5432';
        $dsn = sprintf('pgsql:host=%s;port=%s;dbname=%s;connect_timeout=5', $settings['DB_HOST'], $port, $settings['DB_NAME']);
    } else {
        throw new RuntimeException('Unsupported database driver');
    }
    $db = new PDO($dsn, $settings['DB_USER'], $settings['DB_PASS'], $options);
    // Use the same database clock as the history API, fixed for the whole run.
    if ($driver === 'pgsql') {
        $db->exec("SET lock_timeout = '15s'");
        $cutoff = $db->query("SELECT CURRENT_TIMESTAMP - INTERVAL '30 days'")->fetchColumn();
        $queries = [
            'messages' => 'DELETE FROM chat_messages WHERE id IN (SELECT id FROM chat_messages WHERE created_at < ? ORDER BY id LIMIT 1000)',
            'logs' => "DELETE FROM logs WHERE id IN (SELECT id FROM logs WHERE action IN ('login', 'chat_message') AND created_at < ? ORDER BY id LIMIT 1000)",
        ];
    } else {
        $db->exec('SET SESSION innodb_lock_wait_timeout = 15');
        $cutoff = $db->query('SELECT DATE_SUB(NOW(), INTERVAL 30 DAY)')->fetchColumn();
        $queries = [
            'messages' => 'DELETE FROM chat_messages WHERE created_at < ? ORDER BY id LIMIT 1000',
            'logs' => "DELETE FROM logs WHERE action IN ('login', 'chat_message') AND created_at < ? ORDER BY id LIMIT 1000",
        ];
    }
    if ($cutoff === false || $cutoff === null) throw new RuntimeException('Database cutoff unavailable');
    $deleted = [];
    foreach ($queries as $name => $sql) {
        $statement = $db->prepare($sql);
        $deleted[$name] = 0;
        do {
            $statement->execute([$cutoff]);
            $count = $statement->rowCount();
            $deleted[$name] += $count;
        } while ($count === 1000);
    }
    echo 'Chat retention completed; messages=', $deleted['messages'], '; logs=', $deleted['logs'], PHP_EOL;
} catch (Throwable $e) {
    // Do not log credentials, message contents or database exception details.
    fwrite(STDERR, "Chat retention failed; inspect database availability and permissions.\n");
    exit(1);
}
