#!/bin/sh
# Run by every cPanel deploy. Prepares the private folder once, and never changes what is already there.
set -eu
umask 077
P="$HOME/floravillas-private"
mkdir -p "$P"
if [ ! -f "$P/config.php" ]; then
  cp "$HOME/floravillas-app/config.example.php" "$P/config.php"
  chmod 600 "$P/config.php"
fi
# A random code to create the first admin. The site removes it once the admin exists.
if [ ! -f "$P/setup-done" ] && [ ! -f "$P/setup-code.txt" ]; then
  od -An -N16 -tx1 /dev/urandom | tr -d ' \n' > "$P/setup-code.txt"
fi
