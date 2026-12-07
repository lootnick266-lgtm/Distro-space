<?php
// Часть 1. REST API для работы с заявками и чатом

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/csrf.php';
require_once __DIR__ . '/classes/ChatBot.php';

header('Content-Type: application/json');

$method = $_SERVER['REQUEST_METHOD'];
$path = isset($_GET['route']) ? $_GET['route'] : '';

// Часть 2. Открытые эндпоинты
if ($path === 'health') {
    echo json_encode(['status' => 'ok', 'timestamp' => date('Y-m-d H:i:s')]);
    exit;
}

if ($path === 'knowledge_base') {
    try {
        $kb = new KnowledgeBase();
        $rules = $kb->getAll();
        echo json_encode($rules);
    } catch (Exception $e) {
        echo json_encode(['error' => $e->getMessage()]);
    }
    exit;
}

// Часть 3. Проверка сессии
if ($path === 'session') {
    echo json_encode([
        'logged_in' => isset($_SESSION['user_id']),
        'user_name' => $_SESSION['user_name'] ?? null,
        'user_role' => $_SESSION['user_role'] ?? null
    ]);
    exit;
}

if (!isset($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Не авторизован']);
    exit;
}

if ($path === 'admin_database') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    require_once __DIR__ . '/classes/Database.php';
    function adminDatabaseReply(int $status, array $data): void {
        http_response_code($status);
        echo json_encode($data, JSON_INVALID_UTF8_SUBSTITUTE | JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_AMP | JSON_HEX_QUOT);
        exit;
    }

    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
        header('Allow: GET');
        adminDatabaseReply(405, ['error' => 'Method not allowed']);
    }
    if (!isset($_SESSION['user_id']) || ($_SESSION['user_role'] ?? '') !== 'admin') {
        adminDatabaseReply(isset($_SESSION['user_id']) ? 403 : 401, ['error' => 'Доступ запрещён']);
    }

    $tables = [
        'users' => [
            'label' => 'Пользователи',
            'list' => ['id', 'name', 'email', 'role', 'created_at'],
            'detail' => ['id', 'name', 'email', 'role', 'created_at'],
            'search' => ['name', 'email'],
            'sort' => ['id', 'name', 'email', 'role', 'created_at'],
            'filters' => ['role' => ['values' => ['user', 'admin']]],
            'labels' => ['id' => 'ID', 'name' => 'Имя', 'email' => 'Email', 'role' => 'Роль', 'created_at' => 'Создан']
        ],
        'support_requests' => [
            'label' => 'Обращения',
            'list' => ['id', 'user_id', 'message', 'status', 'created_at'],
            'detail' => ['id', 'user_id', 'message', 'admin_response', 'status', 'created_at', 'updated_at'],
            'search' => ['message', 'admin_response'],
            'sort' => ['id', 'user_id', 'status', 'created_at', 'updated_at'],
            'filters' => ['status' => ['values' => ['new', 'in_progress', 'completed']], 'user_id' => ['integer' => true]],
            'labels' => ['id' => 'ID', 'user_id' => 'ID пользователя', 'message' => 'Сообщение', 'admin_response' => 'Ответ администратора', 'status' => 'Статус', 'created_at' => 'Создано', 'updated_at' => 'Обновлено']
        ],
        'chat_messages' => [
            'label' => 'Сообщения чата',
            'list' => ['id', 'user_id', 'message', 'created_at'],
            'detail' => ['id', 'user_id', 'message', 'bot_response', 'created_at'],
            'search' => ['message', 'bot_response'],
            'sort' => ['id', 'user_id', 'created_at'],
            'filters' => ['user_id' => ['integer' => true]],
            'labels' => ['id' => 'ID', 'user_id' => 'ID пользователя', 'message' => 'Сообщение', 'bot_response' => 'Ответ бота', 'created_at' => 'Создано']
        ],
        'bot_knowledge_base' => [
            'label' => 'База знаний бота',
            'list' => ['id', 'keywords', 'priority', 'created_at'],
            'detail' => ['id', 'keywords', 'question_pattern', 'answer_text', 'priority', 'created_at'],
            'search' => ['keywords', 'question_pattern', 'answer_text'],
            'sort' => ['id', 'priority', 'created_at'],
            'filters' => ['priority' => ['integer' => true]],
            'labels' => ['id' => 'ID', 'keywords' => 'Ключевые слова', 'question_pattern' => 'Шаблон вопроса', 'answer_text' => 'Ответ', 'priority' => 'Приоритет', 'created_at' => 'Создано']
        ],
        'logs' => [
            'label' => 'Журнал действий',
            'list' => ['id', 'user_id', 'action', 'created_at'],
            'detail' => ['id', 'user_id', 'action', 'details', 'created_at'],
            'search' => ['action', 'details'],
            'sort' => ['id', 'user_id', 'action', 'created_at'],
            'filters' => ['user_id' => ['integer' => true]],
            'labels' => ['id' => 'ID', 'user_id' => 'ID пользователя', 'action' => 'Действие', 'details' => 'Подробности', 'created_at' => 'Создано']
        ]
    ];

    function adminDatabaseBind(mysqli_stmt $stmt, array &$values): void {
        if (!$values) return;
        $types = str_repeat('s', count($values));
        $args = [$types];
        foreach ($values as $index => $value) $args[] = &$values[$index];
        call_user_func_array([$stmt, 'bind_param'], $args);
    }

    function adminDatabaseQueryString(string $key, int $maxLength): string {
        $value = $_GET[$key] ?? '';
        if (!is_string($value) || strlen($value) > $maxLength) adminDatabaseReply(400, ['error' => 'Invalid query parameter']);
        return $value;
    }

    $mode = adminDatabaseQueryString('mode', 12);
    if ($mode === 'tables') {
        $metadata = [];
        foreach ($tables as $name => $definition) {
            $columns = [];
            foreach ($definition['list'] as $column) $columns[] = ['name' => $column, 'label' => $definition['labels'][$column] ?? $column];
            $filters = [];
            foreach ($definition['filters'] as $column => $filter) $filters[] = ['name' => $column, 'label' => $definition['labels'][$column] ?? $column, 'values' => $filter['values'] ?? null];
            $metadata[] = ['name' => $name, 'label' => $definition['label'], 'columns' => $columns, 'sort' => $definition['sort'], 'filters' => $filters];
        }
        adminDatabaseReply(200, ['tables' => $metadata]);
    }

    $tableName = adminDatabaseQueryString('table', 40);
    if (!isset($tables[$tableName])) adminDatabaseReply(400, ['error' => 'Unknown table']);
    $table = $tables[$tableName];
    $db = Database::getInstance()->getConnection();

    if ($mode === 'record') {
        $idValue = adminDatabaseQueryString('id', 12);
        if ($idValue === '' || !ctype_digit($idValue) || (int)$idValue < 1) adminDatabaseReply(400, ['error' => 'Invalid record id']);
        $columns = $table['detail'];
        $quotedColumns = '`' . implode('`, `', $columns) . '`';
        try {
            $stmt = $db->prepare('SELECT ' . $quotedColumns . ' FROM `' . $tableName . '` WHERE `id` = ? LIMIT 1');
            $stmt->bind_param('i', $idValue);
            $stmt->execute();
            $record = $stmt->get_result()->fetch_assoc();
        } catch (Throwable $error) {
            error_log('Admin database record query failed: ' . $error->getMessage());
            adminDatabaseReply(500, ['error' => 'Database query failed']);
        }
        if (!$record) adminDatabaseReply(404, ['error' => 'Record not found']);
        $fields = [];
        foreach ($columns as $column) $fields[] = ['name' => $column, 'label' => $table['labels'][$column] ?? $column, 'value' => $record[$column] ?? null];
        adminDatabaseReply(200, ['record' => $fields]);
    }

    if ($mode !== 'rows') adminDatabaseReply(400, ['error' => 'Unknown mode']);

    $allowedLimits = [10, 25, 50, 100];
    $limitValue = $_GET['limit'] ?? '25';
    $limit = is_string($limitValue) && ctype_digit($limitValue) ? (int)$limitValue : 0;
    if (!in_array($limit, $allowedLimits, true)) adminDatabaseReply(400, ['error' => 'Invalid page size']);
    $pageValue = $_GET['page'] ?? '1';
    $page = is_string($pageValue) && ctype_digit($pageValue) ? (int)$pageValue : 0;
    if ($page < 1 || (($page - 1) * $limit) > 50000) adminDatabaseReply(400, ['error' => 'Invalid page']);
    $offset = ($page - 1) * $limit;

    $sort = adminDatabaseQueryString('sort', 40);
    if ($sort === '') $sort = 'id';
    if (!in_array($sort, $table['sort'], true)) adminDatabaseReply(400, ['error' => 'Invalid sort column']);
    $direction = strtoupper(adminDatabaseQueryString('direction', 4));
    if ($direction === '') $direction = 'DESC';
    if (!in_array($direction, ['ASC', 'DESC'], true)) adminDatabaseReply(400, ['error' => 'Invalid sort direction']);

    $where = [];
    $params = [];
    $query = adminDatabaseQueryString('q', 480);
    if (preg_match_all('/./us', $query, $queryCharacters) === false || count($queryCharacters[0]) > 120) adminDatabaseReply(400, ['error' => 'Search query is too long']);
    if ($query !== '') {
        $searchValue = '%' . strtr($query, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
        $searchParts = [];
        foreach ($table['search'] as $column) {
            $searchParts[] = '`' . $column . '` LIKE ? ESCAPE \'!\'';
            $params[] = $searchValue;
        }
        $where[] = '(' . implode(' OR ', $searchParts) . ')';
    }
    $filterColumn = adminDatabaseQueryString('filter', 40);
    $filterValue = adminDatabaseQueryString('value', 120);
    if ($filterColumn !== '' || $filterValue !== '') {
        if ($filterColumn === '' || $filterValue === '' || !isset($table['filters'][$filterColumn])) adminDatabaseReply(400, ['error' => 'Invalid filter']);
        $filter = $table['filters'][$filterColumn];
        if (isset($filter['values']) && !in_array($filterValue, $filter['values'], true)) adminDatabaseReply(400, ['error' => 'Invalid filter value']);
        if (!empty($filter['integer']) && !ctype_digit($filterValue)) adminDatabaseReply(400, ['error' => 'Invalid filter value']);
        $where[] = '`' . $filterColumn . '` = ?';
        $params[] = $filterValue;
    }
    $whereSql = $where ? ' WHERE ' . implode(' AND ', $where) : '';

    try {
        $countStmt = $db->prepare('SELECT COUNT(*) AS `total` FROM `' . $tableName . '`' . $whereSql);
        adminDatabaseBind($countStmt, $params);
        $countStmt->execute();
        $total = (int)$countStmt->get_result()->fetch_assoc()['total'];

        $columns = $table['list'];
        $quotedColumns = '`' . implode('`, `', $columns) . '`';
        $rowsStmt = $db->prepare('SELECT ' . $quotedColumns . ' FROM `' . $tableName . '`' . $whereSql . ' ORDER BY `' . $sort . '` ' . $direction . ' LIMIT ' . $limit . ' OFFSET ' . $offset);
        adminDatabaseBind($rowsStmt, $params);
        $rowsStmt->execute();
        $rows = $rowsStmt->get_result()->fetch_all(MYSQLI_ASSOC);
        adminDatabaseReply(200, ['columns' => $columns, 'rows' => $rows, 'page' => $page, 'limit' => $limit, 'total' => $total]);
    } catch (Throwable $error) {
        error_log('Admin database browser query failed: ' . $error->getMessage());
        adminDatabaseReply(500, ['error' => 'Database query failed']);
    }

}

if (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
    requireCsrfToken();
}

$user = new User();

// Часть 4. Обработка чата
if ($path === 'chat_history') {
    header('Cache-Control: no-store');
    if ($method !== 'GET') {
        http_response_code(405);
        header('Allow: GET');
        exit(json_encode(['success' => false, 'code' => 'METHOD_NOT_ALLOWED']));
    }
    if (isset($_GET['user_id']) || isset($_GET['account_id'])) {
        http_response_code(400);
        exit(json_encode(['success' => false, 'code' => 'INVALID_PARAMETER']));
    }
    $before = $_GET['before'] ?? '0';
    if (!is_string($before) || !ctype_digit($before) || strlen($before) > 10 || (float)$before > 2147483647) {
        http_response_code(400);
        exit(json_encode(['success' => false, 'code' => 'INVALID_CURSOR']));
    }
    try {
        $history = (new ChatBot())->getHistoryPage((int)$_SESSION['user_id'], (int)$before);
        echo json_encode(['success' => true] + $history, JSON_INVALID_UTF8_SUBSTITUTE);
    } catch (Throwable $e) {
        error_log('Chat history query failed');
        http_response_code(500);
        echo json_encode(['success' => false, 'code' => 'HISTORY_UNAVAILABLE']);
    }
    exit;
}

if ($path === 'chat' && $method === 'POST') {
    $input = json_decode(file_get_contents('php://input'), true);
    if (!$input || !isset($input['message'])) {
        echo json_encode(['success' => false, 'error' => 'Нет сообщения']);
        exit;
    }
    
    updateSessionActivity();
    $bot = new ChatBot();
    $result = $bot->processMessage($_SESSION['user_id'], $input['message']);
    echo json_encode($result);
    exit;
}

// Часть 5. CRUD для заявок
$requestModel = new SupportRequest();

switch ($method) {
    case 'GET':
        if ($path === 'requests' && !isset($_GET['id'])) {
            if (!$user->isAdmin()) {
                http_response_code(403);
                echo json_encode(['error' => 'Доступ запрещен']);
                break;
            }
            updateSessionActivity();
            $requests = $requestModel->getAllWithUsers();
            echo json_encode($requests);
        } 
        elseif ($path === 'requests' && isset($_GET['id'])) {
            $id = (int)$_GET['id'];
            $req = $requestModel->getById($id);
            if (!$user->isAdmin() && $req['user_id'] != $_SESSION['user_id']) {
                http_response_code(403);
                echo json_encode(['error' => 'Доступ запрещен']);
                break;
            }
            updateSessionActivity();
            echo json_encode($req);
        }
        break;
        
    case 'POST':
        if ($path === 'requests') {
            $input = json_decode(file_get_contents('php://input'), true);
            updateSessionActivity();
            $result = $requestModel->createRequest($_SESSION['user_id'], $input['message'] ?? '');
            echo json_encode($result);
        }
        break;
        
    case 'PUT':
        if (preg_match('/requests\/(\d+)/', $path, $matches)) {
            if (!$user->isAdmin()) {
                http_response_code(403);
                echo json_encode(['error' => 'Доступ запрещен']);
                break;
            }
            $id = (int)$matches[1];
            $input = json_decode(file_get_contents('php://input'), true);
            updateSessionActivity();
            $result = $requestModel->updateStatus($id, $input['status'] ?? 'new', $input['admin_response'] ?? null);
            echo json_encode(['success' => $result]);
        }
        break;
        
    case 'DELETE':
        if (preg_match('/requests\/(\d+)/', $path, $matches)) {
            if (!$user->isAdmin()) {
                http_response_code(403);
                echo json_encode(['error' => 'Доступ запрещен']);
                break;
            }
            $id = (int)$matches[1];
            updateSessionActivity();
            $result = $requestModel->delete($id);
            echo json_encode(['success' => $result]);
        }
        break;
        
    default:
        http_response_code(405);
        echo json_encode(['error' => 'Метод не разрешен']);
}
?>