<?php
require __DIR__ . '/../src/controlls/php/session.php';
putenv('SESSION_COOKIE_SECURE=0');
ini_set('session.save_handler', 'files');
ini_set('session.save_path', sys_get_temp_dir());
$case = $argv[1] ?? '';
if (in_array($case, ['storage-read', 'storage-write'], true)) {
    session_set_save_handler(new class($case) extends SessionHandler {
        public function __construct(private string $mode) {}
        public function read(string $id): string|false { return $this->mode === 'storage-read' ? false : ''; }
        public function write(string $id, string $data): bool { return false; }
    }, true);
    register_shutdown_function(static function () {
        if (http_response_code() !== 503) throw new RuntimeException('Storage failure did not fail closed');
    });
    startSession();
    $_SESSION['probe'] = true;
    persistSession();
    throw new RuntimeException('Storage failure ignored');
}
startSession();
$now = time();
$_SESSION = ['user_id' => 1, 'user_role' => 'user', 'created_at' => $now - 100, 'last_activity' => $now - 100];
register_shutdown_function(static function () use ($case) {
    if (str_starts_with($case, 'expire-')) {
        if (http_response_code() !== 401 || isset($_SESSION['user_id'])) throw new RuntimeException('Expiration failed');
    }
});
switch ($case) {
case 'background':
    startSession();
    if ($_SESSION['last_activity'] !== $now - 100) throw new RuntimeException('Background extended idle');
    break;
case 'activity':
    updateSessionActivity();
    if ($_SESSION['last_activity'] !== $now || $_SESSION['created_at'] !== $now - 100) throw new RuntimeException('Activity changed wrong deadline');
    break;
case 'expire-idle': $_SESSION['last_activity'] = $now - 86400; startSession(); throw new RuntimeException('Idle allowed');
case 'expire-absolute': $_SESSION['created_at'] = $now - 604800; startSession(); throw new RuntimeException('Absolute allowed');
case 'expire-admin-idle': $_SESSION['user_role'] = 'admin'; $_SESSION['last_activity'] = $now - 1800; startSession(); throw new RuntimeException('Admin idle allowed');
case 'expire-admin-absolute': $_SESSION['user_role'] = 'admin'; $_SESSION['created_at'] = $now - 28800; startSession(); throw new RuntimeException('Admin absolute allowed');
case 'expire-legacy': unset($_SESSION['created_at']); startSession(); throw new RuntimeException('Legacy allowed');
case 'logout': destroyAppSession(); if ($_SESSION !== [] || session_status() === PHP_SESSION_ACTIVE) throw new RuntimeException('Logout failed'); break;
case 'rotation':
    $_SESSION = ['__session_obsolete_at' => $now];
    $old = session_id();
    if (!session_regenerate_id(false)) throw new RuntimeException('Rotation failed');
    $_SESSION = ['user_id' => 1];
    persistSession();
    session_id($old); startSession();
    if (isset($_SESSION['user_id'])) throw new RuntimeException('Old ID authenticated');
    break;
default: throw new RuntimeException('Unknown test');
}
if (session_status() === PHP_SESSION_ACTIVE) destroyAppSession();
echo 'PASS ', $case, PHP_EOL;
