<?php
//   1. (регистрация, вход, проверка прав)

require_once 'BaseModel.php';

class User extends BaseModel {
    protected $table = 'users';

    private function countUnicodeCharacters($value) {
        $count = preg_match_all('/./us', $value, $matches);
        return $count === false ? null : $count;
    }

    public function register($email, $password, $name) {
        if (!is_string($email) || !is_string($password) || !is_string($name)) {
            return ['success' => false, 'message' => 'Проверьте введённые данные'];
        }

        $email = trim($email);
        $name = trim($name);

        if ($email === '' || $password === '' || $name === '') {
            return ['success' => false, 'message' => 'Все поля обязательны'];
        }

        if (strlen($email) > 100 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            return ['success' => false, 'message' => 'Укажите корректный email длиной не более 100 символов'];
        }

        $nameLength = $this->countUnicodeCharacters($name);
        if ($nameLength === null || $nameLength > 100) {
            return ['success' => false, 'message' => 'Имя должно быть не длиннее 100 символов'];
        }

        $passwordLength = $this->countUnicodeCharacters($password);
        if ($passwordLength === null || strpos($password, "\0") !== false) {
            return ['success' => false, 'message' => 'Пароль содержит недопустимые символы'];
        }

        if ($passwordLength < 8) {
            return ['success' => false, 'message' => 'Пароль должен содержать не менее 8 символов'];
        }

        if (strlen($password) > 72) {
            return ['success' => false, 'message' => 'Пароль не должен превышать 72 байта в UTF-8'];
        }

        $checkSql = "SELECT id FROM users WHERE email = ?";
        $stmt = $this->db->prepare($checkSql);
        $stmt->execute([$email]);

        if ($stmt->fetchColumn() !== false) {
            return ['success' => false, 'message' => 'Email уже зарегистрирован'];
        }

        $password_hash = password_hash($password, PASSWORD_DEFAULT);

        try {
            $result = $this->create([
                'email' => $email,
                'password_hash' => $password_hash,
                'name' => $name,
                'role' => 'user'
            ]);
        } catch (PDOException $exception) {
            $sqlState = $exception->errorInfo[0] ?? '';
            $driverCode = (int)($exception->errorInfo[1] ?? 0);

            if ($sqlState === '23505' ||
                ($sqlState === '23000' && $driverCode === 1062)) {
                return ['success' => false, 'message' => 'Email уже зарегистрирован'];
            }

            throw $exception;
        }

        if ($result) {
            return ['success' => true, 'message' => 'Регистрация успешна'];
        }

        return ['success' => false, 'message' => 'Ошибка регистрации'];
    }

    public function login($email, $password) {
        if (!is_string($email) || !is_string($password)) {
            return ['success' => false, 'message' => 'Неверный email или пароль'];
        }

        $email = trim($email);

        if ($email === '' || strlen($email) > 100 || strlen($password) > 72 || strpos($password, "\0") !== false) {
            return ['success' => false, 'message' => 'Неверный email или пароль'];
        }

        $sql = "SELECT * FROM users WHERE email = ?";
        $stmt = $this->db->prepare($sql);
        $stmt->execute([$email]);
        $user = $stmt->fetch(PDO::FETCH_ASSOC);

        if ($user && password_verify($password, $user['password_hash'])) {
            $_SESSION = ['__session_obsolete_at' => time()];

            if (!session_regenerate_id(false)) {
                error_log('Session ID regeneration failed after login.');
                return ['success' => false, 'message' => 'Не удалось создать сессию. Повторите вход.'];
            }

            $_SESSION = [];
            $_SESSION['user_id'] = $user['id'];
            $_SESSION['user_name'] = $user['name'];
            $_SESSION['user_role'] = $user['role'];
            $_SESSION['created_at'] = time();
            $_SESSION['last_activity'] = time();

            sessionCookie($user['role'] === 'admin' ? 0 : time() + 86400);

            $logger = new Logger();
            $loginLogged = $logger->log(
                $user['id'],
                'login',
                'Пользователь вошел в систему'
            );

            if ($loginLogged && $user['role'] === 'admin') {
                $this->notifyAdminLogin($user);
            }

            return ['success' => true, 'user' => [
                'id' => (int)$user['id'],
                'email' => $user['email'],
                'name' => $user['name'],
                'role' => $user['role']
            ]];
        }

        return ['success' => false, 'message' => 'Неверный email или пароль'];
    }

    private function notifyAdminLogin(array $user) {
        $payload = json_encode(
            [
                'user_id' => (int)$user['id'],
                'user_name' => (string)$user['name'],
            ],
            JSON_INVALID_UTF8_SUBSTITUTE
        );

        if (!is_string($payload)) {
            error_log('Admin login notification payload encoding failed.');
            return;
        }

        $context = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/json\r\n",
                'content' => $payload,
                'timeout' => 1.0,
                'ignore_errors' => true,
            ],
        ]);

        $response = @file_get_contents(
            'http://telegrambot.distro-space.svc.cluster.local:8080/admin-login',
            false,
            $context
        );

        $statusLine = $http_response_header[0] ?? '';

        if ($response === false || !preg_match('/\s2\d\d\s/', $statusLine)) {
            error_log('Admin login notification delivery failed.');
        }
    }

    public function logout() {
        destroyAppSession();

        return ['success' => true];
    }

    public function isLoggedIn() {
        return isset($_SESSION['user_id']);
    }

    public function isAdmin() {
        return isset($_SESSION['user_role']) && $_SESSION['user_role'] === 'admin';
    }

    public function getCurrentUser() {
        if (!$this->isLoggedIn()) {
            return null;
        }

        return $this->getById($_SESSION['user_id']);
    }

    public function getByEmail($email) {
        $sql = "SELECT * FROM {$this->table} WHERE email = ?";
        $stmt = $this->db->prepare($sql);
        $stmt->execute([$email]);

        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }
}