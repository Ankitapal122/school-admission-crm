<?php
/**
 * BoardingEdu CRM — Standalone Hostinger Audio Upload & Delete Bridge
 *
 * Upload this file to your Hostinger public_html/api/recordings/hostinger-upload.php
 * and set the following in Railway backend .env when migrating off Railway Volume:
 *
 *   STORAGE_DRIVER=hostinger
 *   HOSTINGER_UPLOAD_URL=https://yourdomain.com/api/recordings/hostinger-upload.php
 *   HOSTINGER_API_KEY=your-secret-key
 */

header('Content-Type: application/json');

// 1. Configure your secret API key & public base URL
$SECRET_API_KEY = getenv('HOSTINGER_API_KEY') ?: 'CHANGE_ME_TO_MATCH_RAILWAY_CALL_SYNC_API_KEY';
$PUBLIC_BASE_URL = 'https://' . ($_SERVER['HTTP_HOST'] ?? 'yourdomain.com') . '/recordings';
$STORAGE_ROOT = __DIR__ . '/../../recordings';

// 2. Validate x-api-key header
$headers = function_exists('getallheaders') ? array_change_key_case(getallheaders(), CASE_LOWER) : [];
$providedKey = $headers['x-api-key'] ?? ($_SERVER['HTTP_X_API_KEY'] ?? '');

if (!$providedKey || !hash_equals($SECRET_API_KEY, $providedKey)) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized: invalid x-api-key']);
    exit;
}

// 3. Handle DELETE cleanup request from NestJS 60-day cron
if ($_SERVER['REQUEST_METHOD'] === 'DELETE' && ($_GET['action'] ?? '') === 'delete') {
    $relFile = preg_replace('/[^a-zA-Z0-9_\-\/.]/', '', $_GET['file'] ?? '');
    if ($relFile && strpos($relFile, '..') === false) {
        $fullPath = realpath($STORAGE_ROOT . '/' . ltrim($relFile, '/'));
        $rootReal = realpath($STORAGE_ROOT);
        if ($fullPath && $rootReal && strpos($fullPath, $rootReal) === 0 && is_file($fullPath)) {
            @unlink($fullPath);
            echo json_encode(['status' => 'deleted', 'file' => $relFile]);
            exit;
        }
    }
    echo json_encode(['status' => 'not_found']);
    exit;
}

// 4. Handle POST multipart upload
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || empty($_FILES['file'])) {
    http_response_code(400);
    echo json_encode(['error' => 'POST with multipart file field is required']);
    exit;
}

$month = preg_replace('/[^0-9\-]/', '', $_POST['month'] ?? date('Y-m'));
if (!$month) $month = date('Y-m');

$targetDir = $STORAGE_ROOT . '/' . $month;
if (!is_dir($targetDir)) {
    mkdir($targetDir, 0755, true);
}

$origName = basename($_FILES['file']['name'] ?? ('call_' . time() . '.m4a'));
$safeName = preg_replace('/[^a-zA-Z0-9_\-\.]/', '_', $origName);
if (!preg_match('/\.m4a$/i', $safeName)) {
    $safeName .= '.m4a';
}

$destPath = $targetDir . '/' . $safeName;
if (!move_uploaded_file($_FILES['file']['tmp_name'], $destPath)) {
    http_response_code(500);
    echo json_encode(['error' => 'Failed to move uploaded audio file']);
    exit;
}

$relativePath = $month . '/' . $safeName;
echo json_encode([
    'status' => 'uploaded',
    'url' => rtrim($PUBLIC_BASE_URL, '/') . '/' . $relativePath,
    'relativePath' => $relativePath,
    'sizeKb' => (int) max(1, round(filesize($destPath) / 1024)),
]);
