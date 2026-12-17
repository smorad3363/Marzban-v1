import importlib.util
import sys
from pathlib import Path

import pytest

# This pure policy has no database or application dependency. Load it directly
# so the isolated test does not initialize the FastAPI application or MySQL.
spec = importlib.util.spec_from_file_location(
    "isolated_node_provisioning_policy",
    Path(__file__).resolve().parents[1] / "app/utils/node_provisioning_policy.py",
)
policy = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = policy
spec.loader.exec_module(policy)
suggested_node_name = policy.suggested_node_name
validate_target = policy.validate_target


def target(address='8.8.8.8', username='root', ports=(22, 62050, 62051), master=()):
    return validate_target(address, username, *ports, master_addresses=master)


@pytest.mark.parametrize('address', [
    '127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '224.0.0.1', '255.255.255.255', '0.0.0.0',
    '::1', '::ffff:8.8.8.8', 'fe80::1%eth0', 'fc00::1',
    'ff02::1', '2002:0808:0808::1', '64:ff9b::808:808',
    'example.com', '8.8.8.8;id', '192.0.2.1',
])
def test_reject_unsafe_destinations(address):
    with pytest.raises(ValueError):
        target(address)


@pytest.mark.parametrize('username', ['root;id', '-root', 'root\n', 'a b', '', 'root@host'])
def test_reject_unsafe_username(username):
    with pytest.raises(ValueError, match='invalid_ssh_username'):
        target(username=username)


@pytest.mark.parametrize('ports', [(22, 22, 62051), (0, 62050, 62051),
                                   (22, 65536, 62051), (True, 62050, 62051),
                                   ('22', 62050, 62051)])
def test_reject_invalid_ports(ports):
    with pytest.raises(ValueError):
        target(ports=ports)


def test_reject_master_and_normalize_ipv6():
    with pytest.raises(ValueError, match='provision_master_address'):
        target('8.8.8.8', master=['8.8.8.8'])
    with pytest.raises(ValueError, match='provision_master_address'):
        target('2606:4700:4700::1111', master=['2606:4700:4700:0:0:0:0:1111'])
    assert target('2606:4700:4700:0:0:0:0:1111').address == '2606:4700:4700::1111'


def test_name_is_deterministic_and_does_not_invent_location():
    assert suggested_node_name('8.8.8.8') == 'node-8-8-8-8'
    assert suggested_node_name('8.8.8.8', verified_location='FSN1 / DE') == 'node-fsn1-de-8-8-8-8'
    assert suggested_node_name('2606:4700:4700::1111') == suggested_node_name('2606:4700:4700:0:0:0:0:1111')
