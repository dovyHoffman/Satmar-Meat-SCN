#!/bin/bash
# Satmar Meats: installs the office phone menu helper on the FreePBX phone system. Run as root:
#   curl -fsSL https://office.satmarmeat.com/pbx/install.sh | bash -s -- KEY
# The KEY comes from the website (Recording page, Office phone box, owner only).
set -e
KEY="$1"; [ -n "$KEY" ] || { echo "Missing key"; exit 1; }
D=/var/lib/asterisk/satmar
mkdir -p "$D/backup"
curl -fsSL "https://office.satmarmeat.com/pbx/pbx-sync.php?t=$(date +%s)" -o "$D/pbx-sync.php"
printf '%s' "$KEY" > "$D/token"
chown -R asterisk:asterisk "$D"; chmod 600 "$D/token"
PHP=$(command -v php)
echo "* * * * * asterisk $PHP $D/pbx-sync.php >/dev/null 2>&1" > /etc/cron.d/satmar-pbx
chmod 644 /etc/cron.d/satmar-pbx
echo "Installed. Test:"
su -s /bin/bash asterisk -c "$PHP $D/pbx-sync.php --test"
