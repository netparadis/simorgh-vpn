@echo off
rem Emergency: removes the Simorgh kill switch firewall rules and restores outbound traffic.
rem Right-click this file and choose "Run as administrator".
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -DisplayName Simorgh KS* -ErrorAction SilentlyContinue | Remove-NetFirewallRule; Set-NetFirewallProfile -All -DefaultOutboundAction Allow; Write-Host Done. Internet access restored."
pause
