<?php
// Run with php -n: synthetic database only, never connect to the application DB.
if (extension_loaded('mysqli')) throw new RuntimeException('Run this test with php -n');
define('MYSQLI_REPORT_ERROR', 1);
define('MYSQLI_REPORT_STRICT', 2);
define('MYSQLI_OPT_CONNECT_TIMEOUT', 0);
function mysqli_report($flags) {}
function mysqli_init() { return new RetentionDatabase(); }
foreach (['DB_HOST', 'DB_USER', 'DB_PASS', 'DB_NAME'] as $name) putenv($name . '=fixture');
class RetentionStatement {
    public int $affected_rows = 0;
    public static array $calls = [];
    public function __construct(private string $kind) {}
    public function bind_param($types, &$cutoff) {
        if ($types !== 's' || $cutoff !== 'synthetic-cutoff') throw new RuntimeException('Cutoff not bound');
    }
    public function execute() {
        self::$calls[$this->kind] = (self::$calls[$this->kind] ?? 0) + 1;
        $this->affected_rows = self::$calls[$this->kind] === 1 ? 1000 : ($this->kind === 'messages' ? 7 : 3);
    }
}
class RetentionDatabase {
    public function options(...$args) {}
    public function real_connect(...$args) {}
    public function query($sql) {
        if ($sql === 'SET SESSION innodb_lock_wait_timeout = 15') return true;
        if ($sql !== 'SELECT DATE_SUB(NOW(), INTERVAL 30 DAY)') throw new RuntimeException('Unexpected SQL');
        return new class { public function fetch_row() { return ['synthetic-cutoff']; } };
    }
    public function prepare($sql) {
        $queries = [
            'DELETE FROM chat_messages WHERE created_at < ? ORDER BY id LIMIT 1000' => 'messages',
            "DELETE FROM logs WHERE action IN ('login', 'chat_message') AND created_at < ? ORDER BY id LIMIT 1000" => 'logs',
        ];
        if (!isset($queries[$sql])) throw new RuntimeException('Deletion scope changed');
        return new RetentionStatement($queries[$sql]);
    }
}
ob_start();
require __DIR__ . '/../src/maintenance/purge_chat_history.php';
$output = ob_get_clean();
if (RetentionStatement::$calls !== ['messages' => 2, 'logs' => 2] || !str_contains($output, 'messages=1007; logs=1003')) throw new RuntimeException('Batch loop failed');
echo "PASS chat/login scope, legacy chat logs, shared 30-day cutoff and batched deletion\n";