"""Pure preflight policy for future Owner-only SSH node provisioning.

This module does not open sockets, store credentials or change existing nodes.
Callers must supply the complete Master/local address denylist, validate the
actual connection destination and enforce authorization before any SSH work.
"""
import ipaddress
import re
from dataclasses import dataclass
from typing import Iterable


@dataclass(frozen=True)
class ProvisionTarget:
    address: str
    username: str
    ssh_port: int
    service_port: int
    api_port: int


def validate_target(address: str, username: str, ssh_port: int,
                    service_port: int, api_port: int, *,
                    master_addresses: Iterable[str]) -> ProvisionTarget:
    """Accept only literal public unicast IPs and distinct valid ports."""
    if not isinstance(address, str) or '%' in address:
        raise ValueError('invalid_node_address')
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        raise ValueError('invalid_node_address') from None
    if (not ip.is_global or ip.is_multicast or ip.is_reserved or
            ip.is_loopback or ip.is_link_local or ip.is_unspecified):
        raise ValueError('provision_address_not_public')
    if isinstance(ip, ipaddress.IPv6Address) and (
            ip not in ipaddress.ip_network('2000::/3') or
            ip.sixtofour is not None or ip.teredo is not None):
        raise ValueError('provision_address_not_public')
    blocked = {ipaddress.ip_address(value) for value in master_addresses}
    if ip in blocked:
        raise ValueError('provision_master_address')
    if not isinstance(username, str) or not re.fullmatch(r'[a-zA-Z_][a-zA-Z0-9_.-]{0,31}', username):
        raise ValueError('invalid_ssh_username')
    ports = (ssh_port, service_port, api_port)
    if any(type(port) is not int or not 1 <= port <= 65535 for port in ports):
        raise ValueError('invalid_provision_port')
    if len(set(ports)) != len(ports):
        raise ValueError('duplicate_provision_port')
    return ProvisionTarget(str(ip), username, *ports)


def suggested_node_name(address: str, *, verified_location: str = '') -> str:
    """Stable IP-based name; only include location verified by the caller."""
    ip = ipaddress.ip_address(address)
    if getattr(ip, 'scope_id', None):
        raise ValueError('invalid_node_address')
    suffix = ip.exploded.replace('.', '-').replace(':', '-')
    location = re.sub(r'[^a-z0-9]+', '-', verified_location.lower()).strip('-')[:24].strip('-')
    return '-'.join(part for part in ('node', location, suffix) if part)
