#!/usr/bin/env python3
"""Loopback-only smoke test for the QA candidate; run in network-isolated container."""
import base64
import json
import os
from pathlib import Path
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid

XRAY = sys.argv[1]
PREFIX = "__marzban_refund_v1__:"
PROTOCOLS = ("vmess", "vless", "trojan", "ss", "ss2022")

def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]

def exact(sock, n):
    result = b""
    while len(result) < n:
        b = sock.recv(n - len(result))
        if not b:
            raise EOFError("connection closed")
        result += b
    return result

def socks(port_no, destination):
    s = socket.create_connection(("127.0.0.1", port_no), timeout=3)
    s.settimeout(3)
    try:
        s.sendall(b"\x05\x01\x00")
        assert exact(s, 2) == b"\x05\x00"
        s.sendall(b"\x05\x01\x00\x01\x7f\x00\x00\x01" + struct.pack("!H", destination))
        reply = exact(s, 4)
        assert reply[:2] == b"\x05\x00", reply
        if reply[3] == 1:
            exact(s, 4)
        elif reply[3] == 4:
            exact(s, 16)
        elif reply[3] == 3:
            exact(s, exact(s, 1)[0])
        else:
            raise AssertionError(reply)
        exact(s, 2)
        return s
    except BaseException:
        s.close()
        raise

def udp_associate(port_no):
    control = socket.create_connection(("127.0.0.1", port_no), timeout=3)
    control.settimeout(3)
    control.sendall(b"\x05\x01\x00")
    assert exact(control,2) == b"\x05\x00"
    control.sendall(b"\x05\x03\x00\x01\x00\x00\x00\x00\x00\x00")
    reply = exact(control,4)
    assert reply[:2] == b"\x05\x00" and reply[3] == 1, reply
    relay = socket.inet_ntoa(exact(control,4))
    relay_port = struct.unpack("!H",exact(control,2))[0]
    udp = socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
    udp.settimeout(2)
    udp.connect(("127.0.0.1" if relay=="0.0.0.0" else relay,relay_port))
    return control,udp

def udp_echo(sock, destination, payload):
    header = b"\x00\x00\x00\x01\x7f\x00\x00\x01" + struct.pack("!H", destination)
    sock.send(header+payload)
    data = sock.recv(65536)
    assert data[:3] == b"\x00\x00\x00" and data[3] == 1 and data[10:] == payload, data

def echo(sock, payload):
    sock.sendall(payload)
    assert exact(sock, len(payload)) == payload

class Echo(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            while True:
                data = self.request.recv(65536)
                if not data:
                    return
                self.request.sendall(data)
        except OSError:
            pass

class DatagramEcho(socketserver.BaseRequestHandler):
    def handle(self):
        data, sock = self.request
        self.server.received.append(data)
        sock.sendto(data,self.client_address)

class DatagramServer(socketserver.ThreadingUDPServer):
    daemon_threads = True
    allow_reuse_address = True

class EchoServer(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True

def key():
    return base64.b64encode(os.urandom(32)).decode()

def credentials(protocol, user_index, email, master):
    if protocol in ("vmess", "vless"):
        uid = str(uuid.uuid4())
        inbound = {"id": uid, "email": email}
        outbound = {"id": uid}
        if protocol == "vmess":
            outbound["security"] = "auto"
        else:
            outbound["encryption"] = "none"
        return inbound, outbound
    if protocol == "trojan":
        password = uuid.uuid4().hex
        return {"password": password, "email": email}, {"password": password}
    if protocol == "ss":
        method = "chacha20-ietf-poly1305"
        password = uuid.uuid4().hex
        return {"method": method, "password": password, "email": email}, {"method": method, "password": password}
    password = key()
    return {"password": password, "email": email}, {"method": "2022-blake3-aes-256-gcm", "password": master + ":" + password}

def ready(proc, ports):
    for p in ports:
        until = time.monotonic() + 8
        while time.monotonic() < until:
            if proc.poll() is not None:
                raise RuntimeError("Xray exited: " + str(proc.returncode))
            try:
                with socket.create_connection(("127.0.0.1", p), timeout=.2):
                    break
            except OSError:
                time.sleep(.05)
        else:
            raise RuntimeError("port did not start")

def run_test(protocol):
    master = key()
    api, entry = port(), port()
    local_ports = [port() for _ in range(3)]
    emails = ["910.test", "910.test.slot2", "920.other"]
    proto = "shadowsocks" if protocol.startswith("ss") else protocol
    pairs = [credentials(protocol, i, email, master) for i, email in enumerate(emails)]
    inbound_settings = {"clients": [p[0] for p in pairs]}
    if protocol == "vless":
        inbound_settings["decryption"] = "none"
    if protocol.startswith("ss"):
        inbound_settings["network"] = "tcp,udp"
    if protocol == "ss2022":
        inbound_settings.update({"method": "2022-blake3-aes-256-gcm", "password": master})
    server = {
        "log": {"loglevel": "warning"},
        "api": {"tag": "api", "services": ["HandlerService", "StatsService"]},
        "stats": {},
        "policy": {"levels": {"0": {"statsUserUplink": True, "statsUserDownlink": True}}},
        "inbounds": [
            {"tag": "api-in", "listen": "127.0.0.1", "port": api, "protocol": "dokodemo-door",
             "settings": {"address": "127.0.0.1"}},
            {"tag": "test-in", "listen": "127.0.0.1", "port": entry,
             "protocol": proto, "settings": inbound_settings},
        ],
        "routing": {"rules": [{"type": "field", "inboundTag": ["api-in"], "outboundTag": "api"}]},
        "outbounds": [{"tag": "direct", "protocol": "freedom"}],
    }
    outbounds = []
    for i, pair in enumerate(pairs):
        target = {"address": "127.0.0.1", "port": entry}
        if proto in ("vless", "vmess"):
            target["users"] = [pair[1]]
            settings = {"vnext": [target]}
        else:
            settings = {"servers": [dict(target, **pair[1])]}
        outbounds.append({"tag": "out"+str(i), "protocol": proto, "settings": settings})
    client = {
        "log": {"loglevel": "warning"},
        "inbounds": [{"tag": "in"+str(i), "listen": "127.0.0.1", "port": p,
                      "protocol": "socks", "settings": {"auth": "noauth", "udp": True}}
                     for i,p in enumerate(local_ports)],
        "outbounds": outbounds,
        "routing": {"rules": [{"type": "field", "inboundTag": ["in"+str(i)], "outboundTag": "out"+str(i)}
                              for i in range(3)]}
    }
    with tempfile.TemporaryDirectory() as tmp, EchoServer(("127.0.0.1", 0), Echo) as es, DatagramServer(("127.0.0.1",0),DatagramEcho) as us:
        threading.Thread(target=es.serve_forever, daemon=True).start()
        us.received = []
        threading.Thread(target=us.serve_forever, daemon=True).start()
        path = Path(tmp)
        # Xray blocks loopback by default. Allow only the isolated echo port.
        server["outbounds"][0]["settings"] = {"finalRules": [{"action": "allow", "ip": ["127.0.0.1/32"], "port": str(es.server_address[1])+","+str(us.server_address[1])}]}
        for label, config in (("server",server),("client",client)):
            (path / (label+".json")).write_text(json.dumps(config))
        processes = []
        sockets = []
        datagrams = []
        try:
            for label, listen in (("server",[api,entry]),("client",local_ports)):
                with (path / (label+".log")).open("w") as log:
                    p = subprocess.Popen([XRAY,"run","-c",str(path/(label+".json"))],
                                         stdout=log, stderr=subprocess.STDOUT)
                processes.append(p)
                ready(p, listen)
            def remove(email):
                result = subprocess.run([XRAY,"api","rmu","--server=127.0.0.1:"+str(api),
                                         "-timeout=8","-tag=test-in",email],
                                        text=True, capture_output=True, timeout=10)
                return result.stdout + result.stderr
            assert "MARZBAN_REFUND_V1_READY" in remove(PREFIX+"probe")
            destination = es.server_address[1]
            for i,p in enumerate(local_ports):
                s = socks(p,destination)
                sockets.append(s)
                echo(s, ("before"+str(i)).encode())
            # UDP associations stay open during the targeted TCP drain.
            # Test UDP on the two native Shadowsocks transports first.
            if protocol in ("ss","ss2022"):
                for i,p in enumerate(local_ports):
                    control,udp = udp_associate(p)
                    datagrams.append((control,udp))
                    udp_echo(udp,us.server_address[1],("udp-before"+str(i)).encode())
            # Ordinary removal does not terminate an existing stream.
            assert "Removed 1 user(s)" in remove(emails[0])
            echo(sockets[0], b"ordinary-removal-preserved")
            echo(sockets[2], b"unrelated-before")
            # Refunding this numeric account closes *both* slots, including
            # the previously removed credential that still had a live stream.
            result = remove(PREFIX+"910")
            assert "Removed 1 user(s)" in result, result
            for i in (0,1):
                try:
                    echo(sockets[i], b"must-not-pass")
                except (EOFError, ConnectionResetError, BrokenPipeError):
                    pass
                else:
                    raise AssertionError("target stream survived")
            if datagrams:
                for i in (0,1):
                    payload = ("udp-refunded-"+str(i)).encode()
                    try:
                        udp_echo(datagrams[i][1],us.server_address[1],payload)
                    except (TimeoutError,ConnectionResetError):
                        pass
                    else:
                        raise AssertionError("refunded UDP session survived")
                    assert payload not in us.received, "refunded packet reached destination"
                udp_echo(datagrams[2][1],us.server_address[1],b"udp-unrelated-after")
                print(protocol,"UDP_REFUND_BLOCKED / OTHER_UNINTERRUPTED",flush=True)
            for n in range(3):
                echo(sockets[2], ("unrelated-after"+str(n)).encode())
            # Idempotent strict request: no unrelated connections affected.
            assert "Removed 1 user(s)" in remove(PREFIX+"910")
            echo(sockets[2], b"unrelated-after-retry")
            try:
                with socks(local_ports[1],destination) as s:
                    echo(s,b"must-not-authenticate")
            except (OSError, EOFError, AssertionError):
                pass
            else:
                raise AssertionError("refunded user could reconnect")
            print(protocol, "NORMAL_REMOVE_PRESERVED / REFUND_CLOSED_ALL_SLOTS / OTHER_UNINTERRUPTED", flush=True)
        except BaseException:
            for label in ("server","client"):
                log = path / (label+".log")
                if log.exists():
                    print(label, log.read_text()[-3000:], file=sys.stderr)
            raise
        finally:
            for control,udp in datagrams:
                udp.close()
                control.close()
            for s in sockets:
                s.close()
            for p in reversed(processes):
                p.terminate()
                try:
                    p.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait()
            es.shutdown()
            us.shutdown()

for protocol in sys.argv[2:] or PROTOCOLS:
    run_test(protocol)
