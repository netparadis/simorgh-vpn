@echo off
rem Emergency only. Paradis restores the internet by itself (when it is opened, and at every logon);
rem use this file if the app's folder was deleted while the kill switch was on.
rem It asks Windows for administrator rights by itself: just double-click it.
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -DisplayName 'Simorgh KS*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule; Set-NetFirewallProfile -All -DefaultOutboundAction Allow; Unregister-ScheduledTask -TaskName 'Simorgh KillSwitch Restore' -Confirm:$false -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'Simorgh KillSwitch Logon' -Confirm:$false -ErrorAction SilentlyContinue; Write-Host 'Done. Internet access restored.'"
pause
