#!/usr/bin/env python3
"""QA-only refund-specific session cancellation experiment on Xray v26.10.31.

Run only on a pristine checkout of a4a3dff5b20c2faae567b742c172c7b95e75c083.
No production installer imports this script. Ordinary RemoveUser is unchanged.
The reserved private HandlerService operation is not a public sales API.
"""
from pathlib import Path
import sys

ROOT = Path(sys.argv[1]).resolve()

def edit(path, old, new):
    p = ROOT / path
    s = p.read_text()
    if s.count(old) != 1:
        raise RuntimeError(f"Unexpected source: {path}: {old[:70]}")
    p.write_text(s.replace(old, new, 1))

def write(path, content):
    p = ROOT / path
    if p.exists():
        raise RuntimeError(f"Refusing to overwrite {p}")
    p.write_text(content)

def add_import(path):
    edit(path, 'import (\n', 'import (\n\trefundctx "github.com/xtls/xray-core/common/ctx"\n')

# A core-wide registry uses the immutable Marzban numeric user ID; every device
# slot shares this ID. Tracking is independent of the current credential object,
# so a remove/re-add edit does not lose references to old authenticated sessions.
write("common/ctx/refund_sessions.go", '''package ctx

import (
    "context"
    "fmt"
    "strconv"
    "strings"
    "sync"
)

const RefundPrefix = "__marzban_refund_v1__:"
const RefundReady = "MARZBAN_REFUND_V1_READY"

type refundSession struct {
    stop func()
    done chan struct{}
    once sync.Once
}
type refundUser struct {
    revoked bool
    sessions map[*refundSession]struct{}
}
var refundSessions = struct {
    sync.Mutex
    users map[uint64]*refundUser
}{users: make(map[uint64]*refundUser)}

// RefundUserID parses the numeric prefix of id.username[.slotN].
func RefundUserID(email string) (uint64, bool) {
    prefix, _, ok := strings.Cut(email, ".")
    if !ok { return 0, false }
    id, err := strconv.ParseUint(prefix, 10, 64)
    return id, err == nil && id > 0
}

func RefundRevoked(email string) bool {
    id, ok := RefundUserID(email)
    if !ok { return false }
    refundSessions.Lock()
    defer refundSessions.Unlock()
    entry := refundSessions.users[id]
    return entry != nil && entry.revoked
}

// TrackRefundSession returns a lifetime context and a release callback. Only
// explicitly revoked IDs are blocked; regular account edits never call Revoke.
func TrackRefundSession(parent context.Context, email string, closeConn func()) (context.Context, func(), bool) {
    child, cancel := context.WithCancel(parent)
    id, ok := RefundUserID(email)
    if !ok { return child, cancel, true }
    session := &refundSession{
        done: make(chan struct{}),
        stop: func() { cancel(); closeConn() },
    }
    refundSessions.Lock()
    entry := refundSessions.users[id]
    if entry == nil {
        entry = &refundUser{sessions: make(map[*refundSession]struct{})}
        refundSessions.users[id] = entry
    }
    if entry.revoked {
        refundSessions.Unlock()
        cancel()
        return child, func(){}, false
    }
    entry.sessions[session] = struct{}{}
    refundSessions.Unlock()
    var released sync.Once
    release := func() {
        released.Do(func(){
            cancel()
            refundSessions.Lock()
            delete(entry.sessions, session)
            if !entry.revoked && len(entry.sessions) == 0 { delete(refundSessions.users, id) }
            close(session.done)
            refundSessions.Unlock()
        })
    }
    return child, release, true
}

// RevokeRefundSessions blocks future registrations and waits for every
// registered handler to return. Tombstones last for the core process lifetime;
// database user IDs must never be reused while a core is running.
func RevokeRefundSessions(ctx context.Context, id uint64) error {
    if id == 0 { return fmt.Errorf("invalid refund user ID") }
    refundSessions.Lock()
    entry := refundSessions.users[id]
    if entry == nil {
        entry = &refundUser{sessions: make(map[*refundSession]struct{})}
        refundSessions.users[id] = entry
    }
    entry.revoked = true
    active := make([]*refundSession, 0, len(entry.sessions))
    for session := range entry.sessions { active = append(active, session) }
    refundSessions.Unlock()
    for _, session := range active {
        go session.once.Do(session.stop)
    }
    for _, session := range active {
        select {
        case <-session.done:
        case <-ctx.Done(): return ctx.Err()
        }
    }
    return nil
}
''')

write("common/ctx/refund_sessions_test.go", '''package ctx

import (
    "context"
    "testing"
    "time"
)

func TestRefundIsScopedAndIncludesOldSlots(t *testing.T) {
    parent := context.Background()
    old, releaseOld, ok := TrackRefundSession(parent, "901.old.slot2", func(){})
    if !ok { t.Fatal("initial slot rejected") }
    current, releaseCurrent, ok := TrackRefundSession(parent, "901.old.slot1", func(){})
    if !ok { t.Fatal("current slot rejected") }
    other, releaseOther, ok := TrackRefundSession(parent, "902.other", func(){})
    if !ok { t.Fatal("other rejected") }
    defer releaseOther()
    go func(){ <-old.Done(); releaseOld() }()
    go func(){ <-current.Done(); releaseCurrent() }()
    deadline, cancel := context.WithTimeout(parent, time.Second)
    defer cancel()
    if err := RevokeRefundSessions(deadline, 901); err != nil { t.Fatal(err) }
    if other.Err() != nil { t.Fatal("unrelated connection interrupted") }
    _, _, ok = TrackRefundSession(parent, "901.old.slot3", func(){})
    if ok { t.Fatal("revoked ID could authenticate") }
    if err := RevokeRefundSessions(deadline, 901); err != nil { t.Fatal(err) }
}

func TestRefundFailsClosedOnUnfinishedSession(t *testing.T) {
    parent := context.Background()
    _, release, ok := TrackRefundSession(parent, "903.test", func(){})
    if !ok { t.Fatal("registration rejected") }
    defer release()
    deadline, cancel := context.WithTimeout(parent, 20*time.Millisecond)
    defer cancel()
    if err := RevokeRefundSessions(deadline, 903); err == nil {
        t.Fatal("undrained handler falsely acknowledged")
    }
    if !RefundRevoked("903.test.slot4") { t.Fatal("revocation not retained") }
}
''')

def track_tcp(path, anchor, email, conn, receiver):
    add_import(path)
    edit(path, anchor, anchor + f'''
\tvar refundRelease func()
\tvar refundOK bool
\tctx, refundRelease, refundOK = refundctx.TrackRefundSession(ctx, {email}, func() {{ _ = {conn}.Close() }})
\tif !refundOK {{ return errors.New("refund user revoked") }}
\tdefer refundRelease()
''')
    p = ROOT / path
    with p.open("a") as out:
        out.write(f"\nfunc ({receiver}) MarzbanRefundV1Supported() {{}}\n")

track_tcp("proxy/vless/inbound/inbound.go",
          "\taccount := request.User.Account.(*vless.MemoryAccount)\n",
          "request.User.Email", "connection", "*Handler")
track_tcp("proxy/vmess/inbound/inbound.go",
          "\tinbound.User = request.User\n",
          "request.User.Email", "connection", "*Handler")
track_tcp("proxy/trojan/server.go",
          "\tinbound.User = user\n",
          "user.Email", "conn", "*Server")
# TCP + per-authenticated pseudo-connection UDP for classic Shadowsocks.
track_tcp("proxy/shadowsocks/server.go",
          "\tinbound.User = request.User\n\n\tdest := request.Destination()",
          "request.User.Email", "conn", "*Server")
# Move the inserted code before the destination expression (which is complete
# on its own line), so the following logging statements retain their scope.
edit("proxy/shadowsocks/server.go", "\tvar dest *net.Destination\n\treader :=",
     "\tvar dest *net.Destination\n\treader :=")
edit("proxy/shadowsocks/server.go",
     "\t\t\t\t\tinbound.User = request.User\n",
     '''\t\t\t\t\tinbound.User = request.User
\t\t\t\t\tvar refundRelease func()
\t\t\t\t\tvar refundOK bool
\t\t\t\t\tctx, refundRelease, refundOK = refundctx.TrackRefundSession(ctx, request.User.Email, func() { _ = conn.Close() })
\t\t\t\t\tif !refundOK { payload.Release(); if data != nil { data.Release() }; return errors.New("refund user revoked") }
\t\t\t\t\tdefer refundRelease()
''')

# SS2022 multi-user: TCP sessions are tracked in the protocol handler. UDP
# logical sessions can roam across transport connections, so track their link,
# not the whole transport. Reject cached session authentication after revoke.
track_tcp("proxy/shadowsocks_2022/inbound_multi.go",
          "\tinbound.User = user\n",
          "user.Email", "conn", "*MultiUserInbound")
edit("proxy/shadowsocks_2022/inbound_multi.go",
     "\t\t\tdecoded, err := sessionItem.DecryptAESPayload",
     '''\t\t\tif refundctx.RefundRevoked(currentUser.Email) { b.Release(); continue }
\t\t\tdecoded, err := sessionItem.DecryptAESPayload''')
p = "proxy/shadowsocks_2022/shadowsocks_2022.go"
add_import(p)
edit(p, "\tsessCtx, cancel := context.WithCancel(ctx)\n", '''\tvar emailForRefund string
\tif s.User != nil { emailForRefund = s.User.Email }
\tsessCtx, cancel, refundOK := refundctx.TrackRefundSession(ctx, emailForRefund, func() {
\t\ts.Lock()
\t\tdefer s.Unlock()
\t\tif s.manager != nil { s.manager.Delete(s.SessionID) }
\t\ts.Close()
\t})
\tif !refundOK { return nil, errors.New("refund user revoked") }
''')
edit(p, "\tgo handleUDPResponse(s, link, dest, responseEncoder)\n",
     '''\tgo func() {
\t\tdefer cancel()
\t\thandleUDPResponse(s, link, dest, responseEncoder)
\t}()
''')

p = "app/proxyman/command/command.go"
add_import(p)
edit(p, '\t"context"\n', '\t"context"\n\t"strconv"\n\t"strings"\n')
edit(p, "\treturn um.RemoveUser(ctx, op.Email)\n", '''\tif !strings.HasPrefix(op.Email, refundctx.RefundPrefix) {
\t\treturn um.RemoveUser(ctx, op.Email)
\t}
\tif _, ok := p.(interface{ MarzbanRefundV1Supported() }); !ok {
\t\treturn errors.New("MARZBAN_REFUND_V1_UNSUPPORTED")
\t}
\tvalue := strings.TrimPrefix(op.Email, refundctx.RefundPrefix)
\tif value == "probe" { return errors.New(refundctx.RefundReady) }
\tid, err := strconv.ParseUint(value, 10, 64)
\tif err != nil || id == 0 { return errors.New("invalid refund user ID") }
\tif err := refundctx.RevokeRefundSessions(ctx, id); err != nil {
\t\treturn errors.New("refund session drain not confirmed").Base(err)
\t}
\tfor _, user := range um.GetUsers(ctx) {
\t\tif uid, ok := refundctx.RefundUserID(user.Email); ok && uid == id {
\t\t\tif err := um.RemoveUser(ctx, user.Email); err != nil {
\t\t\t\treturn errors.New("refund credential removal not confirmed").Base(err)
\t\t\t}
\t\t}
\t}
\treturn nil
''')
print("QA_REFUND_PATCH_APPLIED")
