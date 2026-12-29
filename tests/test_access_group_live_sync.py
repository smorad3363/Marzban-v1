import base64
import json
from urllib.parse import urlsplit
import pytest
import yaml
from collections import defaultdict
from types import SimpleNamespace
import asyncio
from fastapi import BackgroundTasks
from starlette.requests import Request
from app import xray
from app.db.models import ProxyHost, ProxyInbound
from app.models.admin import Admin as APIAdmin
from app.models.admin_hierarchy import AccessGroupInput, PlanCreate, PlanVersionInput
from app.models.proxy import ProxyTypes, ProxySettings
from app.utils import access_groups, admin_plans
from app.routers.admin_hierarchy import update_access_group
from app.subscription import share
from test_stage4_plan_network_scope import db, _configure_network, _runtime_host, _CaptureConfiguration


def test_explicit_network_edits_update_every_binding_slots_runtime_and_subscription(db, monkeypatch):
    monkeypatch.setattr("app.models.user.create_subscription_token", lambda username: "test-token")
    session, owner = db
    tag, host, unused = _configure_network(session, monkeypatch)
    group = access_groups.create(session, owner, AccessGroupInput(name='network', inbounds=[tag], hosts={tag:[host.id]}))
    plan = admin_plans.create_plan(session, owner, PlanCreate(name='commercial', version=PlanVersionInput(data_limit=1024, duration_days=30, concurrent_user_limit=2)))
    users=[]
    for index,status in enumerate(['active','on_hold','disabled','limited','expired']):
        user,_,_=admin_plans.create_user_from_plan(session, actor=owner, plan_id=plan.id, access_group_id=group.id, username=f'network-user-{index}', status='active', note=None, idempotency_key=f'network-user-{index}-key')
        user.status=status
        users.append(user)
    session.commit()
    original_credentials=dict(users[0].device_slots[1].credentials['vless'])
    newtag='TROJAN + WS'
    inbound={**xray.config.inbounds_by_tag[tag], 'tag':newtag, 'protocol':'trojan','port':8443}
    monkeypatch.setattr(xray.config,'inbounds_by_tag',{**xray.config.inbounds_by_tag,newtag:inbound})
    monkeypatch.setattr(xray.config,'inbounds_by_protocol',{**xray.config.inbounds_by_protocol,'trojan':[inbound]})
    newinbound=ProxyInbound(tag=newtag)
    session.add(newinbound);session.flush()
    newhost=ProxyHost(inbound=newinbound,remark='new',address='new.example')
    session.add(newhost);session.commit()
    assert access_groups._scope(session,group.id)[0]=={tag}
    assert admin_plans.subscription_host_scope(session,users[0])=={tag:{host.id}}
    calls=[]
    monkeypatch.setattr(xray.operations,'update_user_by_id',lambda user_id:calls.append(user_id))
    actor=APIAdmin(username=owner.username,is_sudo=True)
    request=Request({'type':'http','method':'PUT','path':'/api/access-groups/1','headers':[]})
    def edit(tags,hosts):
        bg=BackgroundTasks()
        update_access_group(group.id,AccessGroupInput(name='network',inbounds=tags,hosts=hosts),request,bg,session,actor)
        asyncio.run(bg())
    edit([tag,newtag],{tag:[host.id],newtag:[newhost.id]})
    assert set(calls)=={users[0].id,users[1].id}
    for user in users:
        session.refresh(user)
        assert set(user.inbounds)=={ProxyTypes.VLESS,ProxyTypes.Trojan}
        assert all(set(slot.credentials)=={'vless','trojan'} for slot in user.device_slots if slot.enabled)
    assert users[0].device_slots[1].credentials['vless']==original_credentials
    monkeypatch.setattr(share.xray,'hosts',{tag:[_runtime_host(host.id,'old','old.example'),_runtime_host(unused.id,'unselected','unused.example')],newtag:[_runtime_host(newhost.id,'new','new.example')]})
    def addresses(user):
        capture=_CaptureConfiguration()
        proxies={ProxyTypes(p.type):ProxySettings.from_dict(ProxyTypes(p.type),p.settings) for p in user.proxies}
        share.process_inbounds_and_tags(user.inbounds,proxies,defaultdict(lambda:''),capture,host_scope=admin_plans.subscription_host_scope(session,user))
        return {address for _,address in capture.remarks}
    assert addresses(users[0])=={'old.example','new.example'}
    from app.db import crud
    from app.models.user import UserModify
    crud.update_user(session,users[0],UserModify(network_host_ids=[newhost.id]),actor=owner)
    assert addresses(users[0])=={"new.example"}
    assert access_groups.user_inbound_scope(users[0])=={newtag}
    assert addresses(users[1])=={"new.example","old.example"}
    assert admin_plans.subscription_host_scopes(session,users)[users[0].id]=={newtag:{newhost.id}}
    crud.update_user(session,users[0],UserModify(network_host_ids=None),actor=owner)
    assert users[0].device_slots[1].credentials["vless"]==original_credentials
    assert addresses(users[0])=={"new.example","old.example"}
    runtime=[]
    monkeypatch.setattr(xray.operations,'_replace_inbound_users',lambda api,tag,emails,accounts:runtime.append((api,tag,len(accounts))))
    node_api=object()
    monkeypatch.setattr(xray,'nodes',{7:SimpleNamespace(api=node_api,connected=True,started=True)})
    xray.operations.update_user(users[0])
    assert {(tag,count) for api,tag,count in runtime if api is node_api}=={(tag,2),(newtag,2)}
    runtime.clear()
    edit([newtag],{newtag:[newhost.id]})
    for user in users:
        session.refresh(user)
        assert set(user.inbounds)=={ProxyTypes.Trojan}
        assert all(set(slot.credentials)=={'trojan'} for slot in user.device_slots if slot.enabled)
    assert addresses(users[0])=={'new.example'}
    xray.operations.update_user(users[0])
    assert {(tag,count) for api,tag,count in runtime if api is node_api}=={(tag,0),(newtag,2)}



@pytest.mark.parametrize("value,expected", [
    (443,443), ("443",443), ("8085,8086,8087",8085),
    (" 10000 - 10010 , 443 ",10000), ("65535-65535",65535),
    ("443,443,444",443), ("1-65535",1), (None,None), (True,None),
    (0,None), (65536,None), ("443,broken",None), ("9000-8000",None),
    ("443,",None), ("0-10",None), ("",None),
])
def test_subscription_port_resolution(value,expected):
    assert share.resolve_subscription_port(value)==expected


@pytest.mark.parametrize("protocol", list(ProxyTypes))
@pytest.mark.parametrize("port_spec,host_port,expected", [
    ("8085,8086,8087",None,8085),
    ("10000-10010,443",None,10000),
    ("10000-10010,443",35454,35454),
    (443,None,443),
])
def test_all_subscription_formats_receive_valid_port(db, monkeypatch, protocol, port_spec, host_port, expected):
    session, _ = db
    tag, host, unused = _configure_network(session, monkeypatch)
    inbound = {**xray.config.inbounds_by_tag[tag], "protocol":protocol.value, "port":port_spec}
    monkeypatch.setattr(xray.config, "inbounds_by_tag", {tag:inbound})
    monkeypatch.setattr(xray.config, "get_inbound", lambda tag: {"settings":{"method":"chacha20-ietf-poly1305"}})
    chosen = _runtime_host(host.id,"selected","one.example")
    chosen["port"] = host_port
    unselected = _runtime_host(unused.id,"unselected","unused.example")
    monkeypatch.setattr(share.xray,"hosts",{tag:[chosen,unselected]})
    proxies={protocol:ProxySettings.from_dict(protocol,{})}
    def render(conf):
        return share.process_inbounds_and_tags({protocol:[tag]},proxies,defaultdict(lambda:""),conf,host_scope={tag:{host.id}})
    links=render(share.V2rayShareLink())
    links=[link for link in links if "unused.example" not in link and (link.startswith(protocol.value+"://") or protocol==ProxyTypes.Shadowsocks and link.startswith("ss://"))]
    assert len(links)==1
    if protocol==ProxyTypes.VMess:
        assert int(json.loads(base64.b64decode(links[0].split("://",1)[1]))["port"])==expected
    else:
        assert urlsplit(links[0]).port==expected
    for cls in (share.ClashConfiguration,share.ClashMetaConfiguration):
        entries=yaml.safe_load(render(cls()))["proxies"]
        selected=[node for node in entries if node.get("server")=="one.example"]
        if protocol==ProxyTypes.VLESS and cls==share.ClashConfiguration and not selected:
            continue # classic Clash does not support VLESS
        assert len(selected)==1 and selected[0]["port"]==expected
        assert all(node.get("server")!="unused.example" for node in entries)
    configs=json.loads(render(share.V2rayJsonConfig()))
    entries=[o for c in configs for o in c["outbounds"] if o.get("tag")=="proxy"]
    assert len(entries)==1
    settings=entries[0]["settings"]
    servers=settings.get("vnext") or settings.get("servers")
    assert len(servers)==1 and servers[0]["port"]==expected
    entries=json.loads(render(share.SingBoxConfiguration()))["outbounds"]
    selected=[o for o in entries if o.get("server")=="one.example"]
    assert len(selected)==1 and selected[0]["server_port"]==expected
    if protocol==ProxyTypes.Shadowsocks:
        outline=json.loads(render(share.OutlineConfiguration()))
        assert outline["server_port"]==expected
    assert inbound["port"]==port_spec and chosen["port"]==host_port


def test_invalid_port_host_never_leaks_into_subscription(db,monkeypatch):
    session,_=db
    tag,host,unused=_configure_network(session,monkeypatch)
    chosen=_runtime_host(host.id,"invalid","one.example")
    chosen["port"]="443,broken"
    other=_runtime_host(unused.id,"valid","two.example")
    monkeypatch.setattr(share.xray,"hosts",{tag:[chosen,other]})
    proxy=ProxyTypes.VLESS
    links=share.process_inbounds_and_tags({proxy:[tag]},{proxy:ProxySettings.from_dict(proxy,{})},defaultdict(lambda:""),share.V2rayShareLink(),host_scope={tag:{host.id,unused.id}})
    assert not any("one.example" in link for link in links)
    assert any("two.example" in link and urlsplit(link).port==443 for link in links)


def test_ss2022_multiport_preserves_keys_and_numeric_port(db,monkeypatch):
    from app.utils.shadowsocks2022 import METHOD,generate_key
    session,_=db
    tag,host,_=_configure_network(session,monkeypatch)
    server,user=generate_key(),generate_key()
    inbound={**xray.config.inbounds_by_tag[tag],"protocol":"shadowsocks","port":"8085,8086,8087"}
    monkeypatch.setattr(xray.config,"inbounds_by_tag",{tag:inbound})
    monkeypatch.setattr(xray.config,"get_inbound",lambda tag:{"settings":{"method":METHOD,"password":server}})
    selected=_runtime_host(host.id,"selected","one.example")
    selected["port"]=None
    monkeypatch.setattr(share.xray,"hosts",{tag:[selected]})
    protocol=ProxyTypes.Shadowsocks
    links=share.process_inbounds_and_tags({protocol:[tag]},{protocol:ProxySettings.from_dict(protocol,{"method":METHOD,"password":user})},defaultdict(lambda:""),share.V2rayShareLink(),host_scope={tag:{host.id}})
    link=next(value for value in links if value.startswith("ss://"))
    assert urlsplit(link).port==8085
    raw=link.split("://",1)[1].split("@",1)[0]
    assert base64.urlsafe_b64decode(raw+"="*(-len(raw)%4)).decode()==METHOD+":"+server+":"+user
