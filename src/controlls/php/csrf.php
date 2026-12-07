<?php
require_once __DIR__ . "/session.php";
function ensureCsrfSession(): void {
    startSession();
}

function csrfToken(): string {
    ensureCsrfSession();
    if (!isset($_SESSION["csrf_token"]) || !is_string($_SESSION["csrf_token"]) || strlen($_SESSION["csrf_token"]) !== 64) {
        $_SESSION["csrf_token"] = bin2hex(random_bytes(32));
    }
    return $_SESSION["csrf_token"];
}

function rotateCsrfToken(): string {
    ensureCsrfSession();
    $_SESSION["csrf_token"] = bin2hex(random_bytes(32));
    return $_SESSION["csrf_token"];
}

function requireCsrfToken(): void {
    ensureCsrfSession();
    $expected = $_SESSION["csrf_token"] ?? null;
    $provided = $_SERVER["HTTP_X_CSRF_TOKEN"] ?? ($_POST["csrf_token"] ?? "");
    if (!is_string($expected) || !is_string($provided) || !hash_equals($expected, $provided)) {
        http_response_code(403);
        header("Content-Type: application/json; charset=utf-8");
        header("Cache-Control: no-store");
        exit(json_encode(["success" => false, "code" => "CSRF_INVALID", "message" => "CSRF token validation failed"]));
    }
}
?>
