#!/bin/bash
# Runs the TUN-mode test inside two throw-away network namespaces (root, pyroute2 and nsenter required).
# Nothing outside the namespaces is touched.
cd "$(dirname "$0")"
unshare -n sleep 600 & B=$!
unshare -n sleep 600 & A=$!
sleep 0.5
nsenter -t $A -n python3 setup.py a $B && nsenter -t $B -n python3 setup.py b || { kill $A $B; exit 2; }
nsenter -t $B -n node peer.js & PEER=$!
sleep 0.7
env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy nsenter -t $A -n timeout 240 node tun-linux.js; RC=$?
kill $PEER $A $B 2>/dev/null
exit $RC
