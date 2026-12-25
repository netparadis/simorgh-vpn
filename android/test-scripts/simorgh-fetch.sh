#!/system/bin/sh
# Fetches a small page as the shell user (a different app UID), so the request and its DNS lookup go through the VPN.
# stdin stays open for a moment: some proxy transports treat an early half-close as a full close.
(printf 'GET /generate_204 HTTP/1.0\r\nHost: www.gstatic.com\r\nConnection: close\r\n\r\n'; sleep 4) | nc -w 8 www.gstatic.com 80 | head -n 1
