<?php
//   1. Экспорт всех заявок в CSV

require_once 'config.php';

$user = new User();
if (!$user->isLoggedIn() || !$user->isAdmin()) {
    die('Доступ запрещён');
}

$support = new SupportRequest();
$requests = $support->getAllWithUsers();

header('Content-Type: text/csv; charset=utf-8');
header('Content-Disposition: attachment; filename="support_requests_' . date('Y-m-d') . '.csv"');

$output = fopen('php://output', 'w');

function writeSpreadsheetSafeCsvRow($output, array $values): void {
    $cells = [];
    foreach ($values as $value) {
        $value = (string)($value ?? '');
        $formulaLike = preg_match('/^(?:[\s\p{Z}]|\x{FEFF})*[=+\-@]/u', $value) === 1
            || preg_match('/^[\x00-\x20]*[=+\-@]/', $value) === 1;
        if ($formulaLike) {
            $value = "\t" . $value;
        }
        $cells[] = '"' . str_replace('"', '""', $value) . '"';
    }
    fwrite($output, implode(',', $cells) . "\r\n");
}
fprintf($output, chr(0xEF).chr(0xBB).chr(0xBF)); // BOM для UTF-8
fputcsv($output, ['ID', 'Пользователь', 'Email', 'Сообщение', 'Статус', 'Ответ админа', 'Дата создания']);

foreach ($requests as $req) {
    writeSpreadsheetSafeCsvRow($output, [
        $req['id'],
        $req['user_name'],
        $req['user_email'],
        $req['message'],
        $req['status'],
        $req['admin_response'] ?? '',
        $req['created_at']
    ]);
}

fclose($output);
?>