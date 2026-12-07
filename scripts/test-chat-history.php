<?php
// Query-boundary and pagination tests with synthetic rows; no application database.
class HistoryStatement {
    public array $bound = [];
    public function __construct(public string $sql) {}
    public function bind_param($types, &...$values) { $this->bound = $values; }
    public function execute() {}
    public function get_result() { return $this; }
    public function fetch_all($mode) { return Database::$rows; }
}
class Database {
    public static array $rows = [];
    public static HistoryStatement $statement;
    public static function getInstance() { return new self(); }
    public function prepare($sql) { return self::$statement = new HistoryStatement($sql); }
}
set_include_path(__DIR__ . '/../src/controlls/php/classes' . PATH_SEPARATOR . get_include_path());
require 'ChatBot.php';
function expect($value, $message) { if (!$value) throw new RuntimeException($message); }
$bot = new ChatBot();
foreach (range(100, 50) as $id) {
    Database::$rows[] = ['id' => $id, 'message' => '&lt;script&gt;test&lt;/script&gt;', 'bot_response' => '<img src=x onerror=alert(1)>', 'created_at' => '2026-01-01'];
}
$page = $bot->getHistoryPage(7, 101);
expect(Database::$statement->bound === [7, 101], 'Owner/cursor not bound');
expect(str_contains(Database::$statement->sql, 'WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)'), 'Owner/age filter missing');
expect(str_ends_with(Database::$statement->sql, 'ORDER BY id DESC LIMIT 51'), 'Unbounded query');
expect(count($page['messages']) === 50 && $page['next_before'] === 51, 'Pagination boundary wrong');
expect($page['messages'][0]['id'] === 51 && $page['messages'][49]['id'] === 100, 'Chronology wrong');
expect($page['messages'][0]['message'] === '<script>test</script>', 'Legacy decoding wrong');
Database::$rows = [];
$page = $bot->getHistoryPage(8);
expect(Database::$statement->bound === [8], 'Account switch not scoped');
expect($page === ['messages' => [], 'next_before' => null], 'Empty history wrong');
echo "PASS history query scope, boundaries, chronology, legacy text and empty history\n";
