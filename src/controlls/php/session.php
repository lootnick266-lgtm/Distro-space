<?php
declare(strict_types=1);

function sessionFailure(): void {
    error_log('SESSION_STORAGE_ERROR');
    http_response_code(503);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    exit(json_encode(['success' => false, 'code' => 'SESSION_STORAGE_UNAVAILABLE']));
}

// PHP can emit a storage warning even when session_write_close returns true.
function sessionOperation(callable $operation): void {
    $warning = false;
    set_error_handler(static function () use (&$warning): bool { $warning = true; return true; });
    try { $ok = $operation(); }
    catch (Throwable $e) { $ok = false; }
    finally { restore_error_handler(); }
    if (!$ok || $warning) sessionFailure();
}

function sessionCookie(int $expires): void {
    $p = session_get_cookie_params();
    if (!setcookie(session_name(), session_id(), [
        'expires' => $expires, 'path' => '/', 'domain' => $p['domain'],
        'secure' => $p['secure'], 'httponly' => true, 'samesite' => 'Lax'
    ])) sessionFailure();
}

function destroyAppSession(): void {
    $_SESSION = [];
    sessionCookie(time() - 3600);
    sessionOperation(static fn() => session_destroy());
}

function startSession(): void {
    header('Cache-Control: no-store');
    if (session_status() !== PHP_SESSION_ACTIVE) {
        ini_set('session.gc_maxlifetime', '86400');
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        ini_set('session.use_trans_sid', '0');
        session_set_cookie_params([
            'lifetime' => 0, 'path' => '/',
            'secure' => getenv('SESSION_COOKIE_SECURE') !== '0',
            'httponly' => true, 'samesite' => 'Lax'
        ]);
        sessionOperation(static fn() => session_start());
    }
    if (!isset($_SESSION['user_id'])) return;
    $now = time();
    $admin = ($_SESSION['user_role'] ?? '') === 'admin';
    $idle = $admin ? 1800 : 86400;
    $absolute = $admin ? 28800 : 604800;
    if (!isset($_SESSION['created_at'], $_SESSION['last_activity']) ||
        $now - (int)$_SESSION['last_activity'] >= $idle ||
        $now - (int)$_SESSION['created_at'] >= $absolute) {
        destroyAppSession();
        http_response_code(401);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        exit(json_encode(['success' => false, 'code' => 'SESSION_EXPIRED']));
    }
}

function updateSessionActivity(): void {
    startSession();
    if (!isset($_SESSION['user_id'])) return;
    $_SESSION['last_activity'] = time();
    if (($_SESSION['user_role'] ?? '') !== 'admin') {
        sessionCookie(min(time() + 86400, (int)$_SESSION['created_at'] + 604800));
    }
}

function persistSession(): void {
    if (session_status() === PHP_SESSION_ACTIVE) sessionOperation(static fn() => session_write_close());
}
