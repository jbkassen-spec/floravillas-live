<?php
// Copy to floravillas-private/config.php in your home folder on Afrihost, next to public_html.
// Never put the real file in GitHub or inside public_html.
return [
    // Keeps all data in one private file, floravillas-private/portal.sqlite. Needs no database in cPanel.
    'sqlite' => true,
    // A long random text, at least 24 characters. Used once, to create the first admin.
    'setup_key' => '',

    // To use MySQL instead, remove the 'sqlite' line and fill these in.
    // 'db_host' => 'localhost',
    // 'db_name' => '',
    // 'db_user' => '',
    // 'db_pass' => '',
];
