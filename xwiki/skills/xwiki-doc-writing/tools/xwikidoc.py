# -*- coding: utf-8 -*-
"""REST client for the xwiki.org farm, sized for documentation work.

Why this exists rather than `curl` per call: the **form token is stored in the HTTP session**, so a
token scraped by one request is rejected by the next unless the session cookie travels with it. A
cookie-less client gets intermittent `403 Invalid or missing form token.` on object writes — passing
for a while, then failing, depending on which node answered. That single fact is most of this file.

Credentials come from the environment, else from `~/.xwiki-credentials`, which is parsed here, never
sourced (kb/servers/index.md says why) and never printed.

Environment:
    XWIKI_USER, XWIKI_PASSWORD   required to write, unless the credentials file holds them; a read
                                 without any goes out as Guest, which is enough for the public
                                 documentation (`xwiki-doc-export` reads that way)
    XWIKI_BASE                   REST root of the main wiki (default www.xwiki.org's `xwiki`)
"""
import base64
import http.cookiejar
import json
import os
import urllib.error
import urllib.parse
import urllib.request

WWW = os.environ.get('XWIKI_BASE', 'https://www.xwiki.org/xwiki/rest/wikis/xwiki')
EXO = 'https://extensions.xwiki.org/xwiki/rest/wikis/extensions'
VIEW = 'https://www.xwiki.org/xwiki/bin/view/'

# xwiki.org REST sits behind Cloudflare: it answers 403 both to a request with no User-Agent and to
# one with a browser-like UA. A curl-style UA passes.
_UA = 'curl/8.0'
# Parsed when XWIKI_PASSWORD is not in the environment; None keeps every request anonymous.
CREDENTIALS = os.path.expanduser('~/.xwiki-credentials')
_JAR = http.cookiejar.CookieJar()
_OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(_JAR))
# Per host: the form token, and the hosts whose session is known to be the account's.
_tokens = {}
_logged_in = set()
# Logins rejected per host: the third one within 5 minutes locks the username on xwiki.org.
_rejected = {}
MAX_REJECTED = 2


def _host(url):
    return urllib.parse.urlsplit(url).hostname


def _auth(required=True):
    """The Basic header, or None for an anonymous read. A write always needs credentials: sent as
    Guest it would fail on the rights check, after the form-token dance, with a less clear error."""
    creds = dict(os.environ)
    if 'XWIKI_PASSWORD' not in creds and CREDENTIALS and os.path.isfile(CREDENTIALS):
        with open(CREDENTIALS, encoding='utf-8') as f:
            creds = dict(l.strip().split('=', 1) for l in f if '=' in l)
    try:
        user, password = creds['XWIKI_USER'], creds['XWIKI_PASSWORD']
    except KeyError:
        if not required:
            return None
        raise SystemExit('No credentials: set XWIKI_USER / XWIKI_PASSWORD or create '
                         '~/.xwiki-credentials (format in kb/servers/index.md)')
    return 'Basic ' + base64.b64encode(f'{user}:{password}'.encode()).decode()


def pageurl(base, ref):
    """`a.b.c.WebHome` -> `<base>/spaces/a/spaces/b/spaces/c/pages/WebHome`.

    Each space is its own path segment; a "page" `A.B` is stored as `A.B.WebHome`.
    """
    parts = ref.split('.')
    return (base + ''.join('/spaces/' + urllib.parse.quote(s) for s in parts[:-1])
            + '/pages/' + urllib.parse.quote(parts[-1]))


def viewurl(ref):
    """Rendered-page URL of a nested `…WebHome` reference, as a reader sees it."""
    parts = ref.split('.')
    return VIEW + '/'.join(urllib.parse.quote(s) for s in parts[:-1]) + '/'


def call(url, method='GET', data=None, ctype=None, token=False, accept='application/json'):
    headers = {'User-Agent': _UA}
    auth = _auth(required=token)
    if auth:
        headers['Authorization'] = auth
    if accept:
        headers['Accept'] = accept
    if ctype:
        headers['Content-Type'] = ctype
    if token:
        headers['XWiki-Form-Token'] = _tokens[_host(url)]
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        r = _OPENER.open(req)
        body = r.read()
    except urllib.error.HTTPError as e:
        r, body = e, e.read()
    tok = r.headers.get('XWiki-Form-Token')
    if tok:
        _tokens[_host(url)] = tok
    return getattr(r, 'status', None) or r.code, r.headers, body


def login(base=WWW):
    """Open a session in which the server recognises the account, before the first write to that host.

    A node on which the username is locked answers as Guest even with the right password, and the session
    stays on that node, so another session may reach a node that accepts it. A rejected login counts
    towards that lock (kb/servers/index.md), hence the cap, for the whole run."""
    host = _host(base)
    if host in _logged_in:
        return
    _auth()
    while _rejected.get(host, 0) < MAX_REJECTED:
        for domain in {c.domain for c in _JAR if c.domain in (host, host + '.local')}:
            _JAR.clear(domain)
        _tokens.pop(host, None)
        _, h, _ = call(base, accept=None)
        if h.get('XWiki-User') and host in _tokens:
            _logged_in.add(host)
            return
        _rejected[host] = _rejected.get(host, 0) + 1
    raise SystemExit(f'{host} answered as Guest: the password is wrong, or the username is locked there after '
                     f'failed logins. Do not run this again: log in with a browser first, answering the '
                     f'captcha if there is one (kb/servers/index.md). This write was not done.')


def form_token(base=WWW):
    """The token of a logged-in session, for a `/bin` form: unlike REST, it ignores the header."""
    login(base)
    return _tokens[_host(base)]


def write(url, method, data=None, ctype=None, base=WWW):
    """State-changing call, sent as the account. Retried once in a new session when this one is lost, with its
    token, as on a server restart; a right that the account lacks is not retried."""
    login(base)
    st, h, b = call(url, method, data, ctype, token=True)
    if st in (401, 403) and (not h.get('XWiki-User') or b'form token' in b):
        _logged_in.discard(_host(base))
        login(base)
        st, h, b = call(url, method, data, ctype, token=True)
    return st, h, b


def getjson(url):
    sep = '&' if '?' in url else '?'
    st, _, b = call(url + sep + 'media=json')
    return (st, json.loads(b)) if st == 200 else (st, None)


def form(pairs):
    return urllib.parse.urlencode(pairs).encode()


def farm_wikis():
    """The wiki ids of the farm — what makes `doc:<wiki>:<ref>` the correct form of a cross-wiki
    link instead of an absolute URL (see kb/conventions/documentation.md)."""
    st, d = getjson(WWW.rsplit('/wikis/', 1)[0] + '/wikis')
    return [w['id'] for w in (d or {}).get('wikis', [])]


def minor_query(minor):
    """The query string of a write that may be minor. Every page and object write takes it (since
    XWiki 10.2); before XWiki 18.10.0 the object writes take no version comment, and an object
    DELETE is always major
    (XWIKI-25300: Allow setting the version comment when modifying xobjects through the REST API,
    and support minorRevision when deleting one)."""
    return '?minorRevision=true' if minor else ''


def put_page(base, ref, title=None, content=None, syntax=None, hidden=None, minor=False):
    pairs = [(k, v) for k, v in (('title', title), ('content', content), ('syntax', syntax))
             if v is not None]
    if hidden is not None:
        pairs.append(('hidden', 'true' if hidden else 'false'))
    st, _, b = write(pageurl(base, ref) + minor_query(minor), 'PUT', form(pairs),
                     'application/x-www-form-urlencoded', base)
    return st, b[:200]


def post_object(base, ref, classname, props, minor=False):
    pairs = [('className', classname)] + [(f'property#{k}', v) for k, v in props.items()]
    st, h, b = write(pageurl(base, ref) + '/objects' + minor_query(minor), 'POST', form(pairs),
                     'application/x-www-form-urlencoded', base)
    return st, h.get('Location'), b[:200]


def put_property(base, ref, classname, number, prop, value, minor=False):
    """Write one property with a `text/plain` body — no field name to get wrong.

    On the form-encoded route the field must be `property#<name>`; a `#`-less name is accepted,
    reports success and leaves the property **empty**, which is why every write here is read back.
    """
    url = f'{pageurl(base, ref)}/objects/{classname}/{number}/properties/{prop}{minor_query(minor)}'
    st, _, b = write(url, 'PUT', value.encode('utf-8'), 'text/plain', base)
    return st, b[:200]


def put_object(base, ref, classname, number, props, minor=False):
    """Write several properties of an existing object (the route that can also blank one)."""
    url = f'{pageurl(base, ref)}/objects/{classname}/{number}{minor_query(minor)}'
    st, _, b = write(url, 'PUT', form([(f'property#{k}', v) for k, v in props.items()]),
                     'application/x-www-form-urlencoded', base)
    return st, b[:200]


def get_object(base, ref, classname, number=0):
    st, d = getjson(f'{pageurl(base, ref)}/objects/{classname}/{number}')
    if st != 200:
        return st, None
    return st, {p['name']: p.get('value', '') for p in d.get('properties', [])}


def list_objects(base, ref):
    """(className, number) pairs. Note the summaries carry **no property values** — read each
    object individually."""
    st, d = getjson(pageurl(base, ref) + '/objects')
    if st != 200:
        return st, []
    return st, [(o['className'], o['number']) for o in d.get('objectSummaries', [])]


def list_attachments(base, ref):
    st, d = getjson(pageurl(base, ref) + '/attachments')
    if st != 200:
        return st, []
    return st, [(a['name'], a.get('size')) for a in d.get('attachments', [])]


def put_attachment(base, ref, name, path):
    with open(path, 'rb') as f:
        data = f.read()
    url = f'{pageurl(base, ref)}/attachments/{urllib.parse.quote(name)}'
    st, _, _ = write(url, 'PUT', data, 'application/octet-stream', base)
    return st, len(data)


def delete_attachment(base, ref, name):
    url = f'{pageurl(base, ref)}/attachments/{urllib.parse.quote(name)}'
    st, _, b = write(url, 'DELETE', base=base)
    return st, b[:200]


def tree_children(ref):
    """The document children of a page **in display order** — what the navigation panel will show.

    Reading `XWiki.PinnedChildPagesClass.pinnedChildPages` back only proves it was stored; this asks
    the tree macro what it will render. Non-document nodes (`attachments:…`, `translations:…`) are
    dropped: they are siblings of the real children in the response and would shift the order.
    """
    url = ('https://www.xwiki.org/xwiki/bin/get/XWiki/DocumentTree'
           '?outputSyntax=plain&data=children&limit=100&id=document:xwiki:' + ref)
    st, _, b = call(url, accept='*/*')
    if st != 200:
        return st, []
    return st, [(n['text'], n['id'][len('document:xwiki:'):]) for n in json.loads(b)
                if n['id'].startswith('document:xwiki:')]
