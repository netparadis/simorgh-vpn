"""Configures the two isolated network namespaces used by run.sh (needs root + pyroute2)."""
import sys
from pyroute2 import IPRoute

role = sys.argv[1]
ip = IPRoute()
lo = ip.link_lookup(ifname='lo')[0]
ip.link('set', index=lo, state='up')
if role == 'a':
    ip.link('add', ifname='vA', kind='veth', peer={'ifname': 'vB', 'net_ns_pid': int(sys.argv[2])})
    a = ip.link_lookup(ifname='vA')[0]
    ip.addr('add', index=a, address='10.99.0.1', prefixlen=24)
    ip.link('set', index=a, state='up')
    ip.route('add', dst='default', gateway='10.99.0.2')
else:
    ip.addr('add', index=lo, address='8.8.4.4', prefixlen=32)
    b = ip.link_lookup(ifname='vB')[0]
    ip.addr('add', index=b, address='10.99.0.2', prefixlen=24)
    ip.link('set', index=b, state='up')
print('netns', role, 'ready')
