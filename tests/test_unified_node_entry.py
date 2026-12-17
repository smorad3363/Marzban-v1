"""Mocked installer-entry tests; never download or execute the real installer."""
import os
from pathlib import Path
import subprocess

import pytest

ENTRY = Path(__file__).resolve().parents[1] / 'scripts/install.sh'


def run_entry(tmp_path, args, *, docker_result=None, pgrep_result='1'):
    bindir = tmp_path / 'bin'
    bindir.mkdir()
    download_log = tmp_path / 'download.log'
    curl = bindir / 'curl'
    curl.write_text('''#!/bin/bash
printf '%s\\n' "$@" > "$DOWNLOAD_LOG"
while [[ $# -gt 0 ]]; do
    if [[ $1 == --output ]]; then
        printf 'printf "%%s\\\\n" "$@"\\n' > "$2"
        exit 0
    fi
    shift
done
exit 1
''')
    pgrep = bindir / 'pgrep'
    pgrep.write_text('#!/bin/bash\nexit ' + pgrep_result + '\n')
    for executable in (curl, pgrep):
        executable.chmod(0o755)
    if docker_result is not None:
        docker = bindir / 'docker'
        docker.write_text('#!/bin/bash\n' + docker_result + '\n')
        docker.chmod(0o755)
    env = dict(os.environ, PATH=str(bindir) + ':/usr/bin:/bin',
               DOWNLOAD_LOG=str(download_log), MARZBAN_INSTALL_LOCK=str(tmp_path / 'install.lock'))
    result = subprocess.run(['/bin/bash', str(ENTRY), *args], env=env,
                            capture_output=True, text=True, timeout=10)
    return result, download_log


def test_panel_entry_keeps_stable_dispatch_and_flags(tmp_path):
    result, log = run_entry(tmp_path, ['--version', 'v1.1.27', '--database', 'mysql'])
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ['ensure', '--version', 'v1.1.27', '--database', 'mysql']
    assert 'Marzban-v1/main/scripts/marzban.sh' in log.read_text()


def test_node_entry_rejects_update_flags_before_download(tmp_path):
    result, log = run_entry(tmp_path, ['node', '--version', 'latest'])
    assert result.returncode != 0
    assert 'Usage:' in result.stderr
    assert not log.exists()


@pytest.mark.skipif(os.geteuid() != 0, reason='root-only fresh-host preflight')
@pytest.mark.parametrize('docker_result', ['printf "existing-container\\n"', 'exit 1'])
def test_node_entry_refuses_existing_or_uninspectable_docker(tmp_path, docker_result):
    result, log = run_entry(tmp_path, ['node'], docker_result=docker_result)
    assert result.returncode != 0
    assert not log.exists()


@pytest.mark.skipif(os.geteuid() != 0, reason='root-only fresh-host preflight')
def test_node_entry_refuses_running_xray(tmp_path):
    result, log = run_entry(tmp_path, ['node'], pgrep_result='0')
    assert result.returncode != 0
    assert not log.exists()


@pytest.mark.skipif(os.geteuid() != 0, reason='root-only fresh-host preflight')
def test_node_entry_rejects_tampered_download(tmp_path):
    result, log = run_entry(tmp_path, ['node'], docker_result='exit 0')
    assert result.returncode != 0
    if not log.exists():
        pytest.skip('host is not eligible for fresh-node preflight')
    assert '72f33ff16db380e10fb7a4a3c24dfe708c07a561/marzban-node.sh' in log.read_text()
    assert not result.stdout
