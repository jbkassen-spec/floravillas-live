<?php
// Lets a test come from another address, as another household would.
$_SERVER['REMOTE_ADDR'] = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['REMOTE_ADDR'];
// Test server only: does what .htaccess does on Afrihost.
if (str_starts_with($_SERVER['REQUEST_URI'], '/api/')) {
    require $_SERVER['DOCUMENT_ROOT'] . '/api/index.php';
    return true;
}
return false;
