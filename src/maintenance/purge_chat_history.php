<?php
declare(strict_types=1);

// Maintenance entry point: never expose deletion through HTTP.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('display_errors', '0');
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
try {
    $settings = [];
    foreach (['DB_HOST', 'DB_USER', 'DB_PASS', 'DB_NAME'] as $name) {
        $value = getenv($name);
        if ($value === false || $value === '') throw new RuntimeException('Configuration missing');
        $settings[] = $value;
    }
    $db = mysqli_init();
    $db->options(MYSQLI_OPT_CONNECT_TIMEOUT, 5);
    $db->real_connect(...$settings);
    $db->query('SET SESSION innodb_lock_wait_timeout = 15');
    // Use the same database clock as the history API, fixed for the whole run.
    $cutoff = $db->query('SELECT DATE_SUB(NOW(), INTERVAL 30 DAY)')->fetch_row()[0];
    $queries = [
        'messages' => 'DELETE FROM chat_messages WHERE created_at < ? ORDER BY id LIMIT 1000',
        // Keep other audit events. Old duplicated chat text expires with the chat.
        'logs' => "DELETE FROM logs WHERE action IN ('login', 'chat_message') AND created_at < ? ORDER BY id LIMIT 1000",
    ];
    $deleted = [];
    foreach ($queries as $name => $sql) {
        $statement = $db->prepare($sql);
        $statement->bind_param('s', $cutoff);
        $deleted[$name] = 0;
        do {
            $statement->execute();
            $count = $statement->affected_rows;
            $deleted[$name] += $count;
        } while ($count === 1000);
    }
    echo 'Chat retention completed; messages=', $deleted['messages'], '; logs=', $deleted['logs'], PHP_EOL;
} catch (Throwable $e) {
    // Do not log credentials, message contents or database exception details.
    fwrite(STDERR, "Chat retention failed; inspect database availability and permissions.\n");
    exit(1);
}
