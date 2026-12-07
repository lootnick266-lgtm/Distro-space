<?php
require_once __DIR__ . '/csrf.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');

ensureCsrfSession();

echo json_encode([
    'logged_in' => isset($_SESSION['user_id']),
    'user_id' => isset($_SESSION['user_id']) ? (int)$_SESSION['user_id'] : null,
    'user_name' => $_SESSION['user_name'] ?? null,
    'user_role' => $_SESSION['user_role'] ?? null,
    'csrf_token' => csrfToken()
]);