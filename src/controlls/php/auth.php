<?php
//   1. Обработка авторизации и регистрации (отдельный файл)

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/csrf.php';
require_once __DIR__ . '/classes/User.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

$user = new User();
$action = isset($_GET['action']) ? $_GET['action'] : '';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    echo json_encode(['success' => false, 'message' => 'Method not allowed']);
    exit;
}
requireCsrfToken();

$input = json_decode(file_get_contents('php://input'), true);

switch ($action) {
    case 'register':
        $result = $user->register(
            $input['email'] ?? '',
            $input['password'] ?? '',
            $input['name'] ?? ''
        );
        echo json_encode($result);
        break;
        
    case 'login':
        $result = $user->login(
            $input['email'] ?? '',
            $input['password'] ?? ''
        );
        if (!empty($result['success'])) {
            if (!session_regenerate_id(true)) {
                error_log('Session ID regeneration failed after login.');
            }
            $result['csrf_token'] = rotateCsrfToken();
        }
        echo json_encode($result);
        break;
        
    case 'logout':
        $result = $user->logout();
        echo json_encode($result);
        break;
        
    default:
        http_response_code(400);
        echo json_encode(['success' => false, 'message' => 'Неверное действие']);
}
?>