#!/system/bin/sh
# fetches a small page as the shell user (a different app UID) so it goes through the VPN
printf 'GET /generate_204 HTTP/1.0\r\nHost: www.gstatic.com\r\nConnection: close\r\n\r\n' | nc -w 8 www.gstatic.com 80 | head -n 1
