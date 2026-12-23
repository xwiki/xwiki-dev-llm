# -*- coding: utf-8 -*-
"""Lint, publish and audit a set of xwiki.org documentation pages held in a Python module.

    python3 docpages.py lint                    # offline; run until it prints 0 problems
    python3 docpages.py preview [ref …]         # render the drafts on the wiki, saving nothing
    python3 docpages.py save [ref …]            # idempotent publish (page, attachments, xobjects)
    python3 docpages.py pin                     # pin child order, verified via the tree service
    python3 docpages.py verify                  # read-back audit + both doc-checker surfaces

The page set is a module (default `pages.py` in the current directory, override with
`--pages <module>`) exposing `ALL`, a list of dicts:

    ALL = [dict(
        space=["documentation", "extensions", "admin", "antispam"], page="WebHome",
        title="AntiSpam", type="explanation", target="administrator",
        ext="xwiki:org.xwiki.contrib:application-antispam-ui",
        attachments=["applications-panel.png"],     # files under SHOTS, kebab-case, lowercase ext
        summary="…",                                # plain text, one sentence, at most 150 characters
        content="…", faq="…", related="…",          # XWiki 2.1 syntax; highlights defaults to ""
    ), …]
    SHOTS = "shots"                                 # optional, default "shots"
    PIN = {"documentation.extensions.admin.antispam.WebHome":
           ["configure-keywords", "delete-spam-pages-users"]}   # optional, ordered child names

The rules enforced here are the mechanical subset of kb/conventions/documentation.md — the ones a
regex can decide. They are not a substitute for the review checklist in the skill.
"""
import importlib
import os
import re
import sys
import time
from html import unescape
from urllib.parse import unquote

import xwikidoc as x

DOC_CLASS = 'DocApp.Code.DocumentationClass'
EXT_CLASS = 'DocApp.Code.DocumentationExtensionClass'
VIO_CLASS = 'DocApp.Code.DocumentationViolationClass'
PIN_CLASS = 'XWiki.PinnedChildPagesClass'
# Pages whose body lives in an object, the page content staying empty: a page dict carries it under
# the key, as a dict of the object's fields; lint reads those fields as if they were the content.
# - `macro`: a bundled macro's reference page ("box" Macro, …).
# - `troubleshooting` (DocApp 1.23.0+): one problem, displayed as the symptom without heading, then
#   the level-3 "Cause" and "Solution" headings the sheet adds.
BODY_OBJECTS = {
    'macro': ('DocApp.Code.RenderingMacroClass', ('description', 'usage', 'parameters', 'examples')),
    'troubleshooting': ('DocApp.Code.TroubleshootingClass', ('symptom', 'cause', 'solution')),
}


def body_objects(p):
    """(key, class, fields) of each object holding the page's body."""
    return [(key, cls, fields) for key, (cls, fields) in BODY_OBJECTS.items() if p.get(key)]


def lint_view(p):
    objs = body_objects(p)
    if not objs:
        return p
    v = dict(p, page_content=p['content'])
    v['content'] = '\n\n'.join([p['content']] + [p[key].get(k, '') for key, _, fields in objs for k in fields])
    return v




# Words that must not appear in a title: the page type and the audience are both carried by the
# path and the badge already.
BANNED_IN_TITLE = [r'\bHow[- ]?to\b', r'\bTutorial\b', r'\bReference\b', r'\bExplanation\b',
                   r'\bfor (Developers|Administrators|Admins|Users)\b']

# The stored values of the two select properties of DOC_CLASS, not their display labels ("How-to",
# "Administrator"): GET /rest/wikis/xwiki/classes/DocApp.Code.DocumentationClass lists them. The
# server stores any other string as is, so the page gets no valid type or audience, and every check
# below that branches on a value (the How-to rules, the expected screenshot) silently skips it.
DOC_TYPES = ('tutorial', 'howto', 'reference', 'explanation')
DOC_TARGETS = ('user', 'administrator', 'developer')


def classification_problems(p):
    return [f'{p["ref"]}: {k} {p.get(k)!r} is not one of {"|".join(allowed)}'
            for k, allowed in (('type', DOC_TYPES), ('target', DOC_TARGETS)) if p.get(k) not in allowed]


# The mechanical rules of the xwiki.org `summary` check (Documentation 1.21+); whether the summary says
# more than the title is left to the checker and the review.
SENTENCE_BREAK = re.compile(r'(?<!\b(?i:e\.g|i\.e|etc))(?<!\b(?i:vs|cf))[.!?]\s+[A-Z]')
PAGE_DESCRIPTION = re.compile(r'^(this (page|document|section|tutorial|guide)\b|learn how\b)', re.I)
# The summary is read as the page's first paragraph, so it needs its own subject, not a pronoun pointing at the title.
LEADING_PRONOUN = re.compile(r'^(its|their|it|they|them|his|her)\b', re.I)


def body_problems(p):
    """An object body given empty or twice is otherwise saved silently; and the troubleshooting sheet
    renders the Cause and Solution headings itself, after the symptom, and hides the page content."""
    name, given = p['ref'], [key for key in BODY_OBJECTS if key in p]
    problems = [f'{name}: {key} given but empty' for key in given if not p[key]]
    if len(given) > 1:
        problems.append(f'{name}: {" and ".join(given)} both given: a page holds one body object')
    t = p.get('troubleshooting')
    if not t:
        return problems
    if p['type'] != 'explanation':
        problems.append(f'{name}: a troubleshooting page is an Explanation, not {p["type"]!r}')
    if p.get('page_content', p['content']).strip():
        problems.append(f'{name}: troubleshooting page with content: it is not displayed, move it into the fields')
    for k in ('symptom', 'cause', 'solution'):
        if not t.get(k, '').strip():
            problems.append(f'{name}: troubleshooting {k} is empty')
        elif re.search(r'^\s*={1,3}[^=]', strip_verbatim(t[k]), re.M):
            problems.append(f'{name}: troubleshooting {k} has a level 1-3 heading: the sheet adds the '
                            f'Cause and Solution headings, use level 4 for alternatives')
    return problems


def summary_problems(p):
    s, name = p['summary'].strip(), p['ref']
    if not s:
        return [f'{name}: summary is empty — one sentence saying what the page gives that its title doesn\'t']
    problems = []
    if len(s) > 150:
        problems.append(f'{name}: summary is {len(s)} characters (max 150)')
    if SENTENCE_BREAK.search(s):
        problems.append(f'{name}: summary must be a single sentence')
    if re.search(r'\[\[|\{\{|://', s):
        problems.append(f'{name}: summary is plain text: no link, macro or URL')
    if PAGE_DESCRIPTION.search(s):
        problems.append(f'{name}: summary describes the page ("This page…", "Learn how…") instead of its content')
    if LEADING_PRONOUN.search(s):
        problems.append(f'{name}: summary starts with a pronoun pointing back at the title: give it its own subject')
    return problems


def load(name='pages'):
    sys.path.insert(0, os.getcwd())
    mod = importlib.import_module(name)
    for p in mod.ALL:
        p.setdefault('summary', '')
        p.setdefault('highlights', '')
        p.setdefault('faq', '')
        p.setdefault('related', '')
        p.setdefault('attachments', [])
        p['ref'] = '.'.join(p['space']) + '.' + p['page']
    return mod


def shots_dir(mod):
    return getattr(mod, 'SHOTS', 'shots')


INLINE_VERBATIM = re.compile(r'\{\{(code|plantuml)\b[^}]*\}\}.*?\{\{/\1\}\}')
# An escaped call (`~{{code .../}}`) or a self-closing one opens no block.
NON_OPENING_CALL = re.compile(r'~\{\{[^}]*\}\}|\{\{(code|plantuml)\b[^}]*/\}\}')
# A self-closing `{{code .../}}` written as a sample inside a `{{code}}` block is parsed by XWiki as a
# nested opener with no end: the outer block then swallows everything after it (checked on 18.9.0).
CODE_BLOCK = re.compile(r'\{\{code\b[^}]*(?<!/)\}\}(.*?)\{\{/code\}\}', re.S)
NESTED_SELF_CLOSING = re.compile(r'(?<!~)\{\{code\b[^}]*/\}\}')


def strip_verbatim(text):
    """Blank the body of `{{plantuml}}` / `{{code}}` blocks: their content is not XWiki syntax and
    must not be linted as such (a PlantUML arrow is a legitimate `--`).

    Complete inline pairs are dropped from a line *before* deciding whether it opens a block. Legacy
    pages carry an inline `{{code}}` in nearly every paragraph, and a scanner that tests the opening
    pattern first matches one as an opener and never clears the flag, blanking
    every following line of the field: false "declared but not referenced" on images that are right
    there, and — worse — real defects on those lines hidden from every check."""
    out, inside = [], False
    for line in text.split('\n'):
        bare = NON_OPENING_CALL.sub('', INLINE_VERBATIM.sub('', line))
        if re.search(r'\{\{(plantuml|code)\b', bare):
            inside = True
            out.append('')
        elif re.search(r'\{\{/(plantuml|code)\}\}', bare):
            inside = False
            out.append('')
        else:
            out.append('' if inside else bare)
    return '\n'.join(out)


def steps_of(content):
    """The numbered-list items of a How-to, each with whatever follows it (its `(((…)))` block)."""
    return re.findall(r'^1\. .*(?:\n(?!1\. ).*)*', content, re.M)


def lint(mod):
    problems = []
    all_pages = [lint_view(p) for p in mod.ALL]
    farm = ('www|extensions|dev|design|snippets|rendering|commons|contrib|cristal|test')
    refs = {p['ref'] for p in all_pages}
    hubs = {'.'.join(p['space'][:-1]) + '.WebHome' for p in all_pages} & refs
    for p in all_pages:
        name = p['ref']
        problems += classification_problems(p)

        for field in ('content', 'faq', 'related'):
            for i, line in enumerate(strip_verbatim(p[field]).split('\n'), 1):
                where = f'{name}/{field}:{i}'
                if re.search(r'\b(image|attach|url|mailto):', line):
                    problems.append(f'{where} scheme-like token followed by a colon: {line[:80]}')
                if re.search(r'(?<!~)--', line):
                    problems.append(f'{where} double hyphen (strikethrough trap), escape it as ~--: '
                                    f'{line[:80]}')
                if re.search(r'##[^#]*https?://', line):
                    problems.append(f'{where} URL inside ## monospace, escape its slashes as '
                                    f'http:~/~/: {line[:80]}')
                # Both are parsed before the monospace span, so `##…##` protects neither (18.9.0):
                # `!=` past a row's start opens a header cell, and a macro executes. An escaped
                # `~{{…}}` is already dropped by `strip_verbatim`.
                if re.match(r'[|!]', line) and re.search(r'(?<=.)(?<!~)!=', line):
                    problems.append(f'{where} != inside a table row opens a header cell, escape '
                                    f'it as ~!=: {line[:80]}')
                if any('{{' in span for span in re.findall(r'##(.*?)##', line)):
                    problems.append(f'{where} macro inside ## monospace executes, escape it as '
                                    f'##~{{{{…}}}}##: {line[:80]}')
                # A `{{macro}}` written in an f-string field arrives as `{macro}` and renders as
                # literal text; no violation object and no rendered error box says so.
                if re.search(r'(?<!\{)\{/', line) or re.search(r'/\}(?!\})', line):
                    problems.append(f'{where} single-brace macro (an f-string field halves '
                                    f'`{{{{`, double them): {line[:80]}')
                # The version macro requires content: a badge alone renders as an error box.
                if re.search(r'\{\{version\b[^}]*(?:/\}\}|\}\}\s*\{\{/version\}\})', line):
                    problems.append(f'{where} version macro without content fails to render, wrap what '
                                    f'the version applies to: {line[:80]}')
                if re.search(r'\(% *style', line):
                    problems.append(f'{where} inline style: {line[:80]}')
            # Raw field: `strip_verbatim` drops the inline pairs this looks for.
            for i, line in enumerate(p[field].split('\n'), 1):
                for m in re.finditer(r'\{\{code\}\}(.*?)\{\{/code\}\}', line):
                    problems.append(f'{name}/{field}:{i} inline code macro for a literal, use '
                                    f'##{m.group(1)}##: {line[:80]}')
                if re.search(rf'https?://({farm})\.xwiki\.org', line):
                    problems.append(f'{where} absolute URL to a page of the same farm — use '
                                    f'doc:<wiki>:<ref>: {line[:80]}')

        hits = [m.group(0) for pattern in BANNED_IN_TITLE
                for m in [re.search(pattern, p['title'], re.I)] if m]
        if hits:
            problems.append(f'{name}: title carries the page type or the audience '
                            f'({", ".join(hits)}): {p["title"]!r}')

        def texts(value):
            if isinstance(value, str):
                yield value
            elif isinstance(value, dict):
                for v in value.values():
                    yield from texts(v)
            elif isinstance(value, (list, tuple)):
                for v in value:
                    yield from texts(v)
        seen_calls = set()
        for text in texts(p):
            for m in CODE_BLOCK.finditer(text):
                for call in sorted(set(NESTED_SELF_CLOSING.findall(m.group(1))) - seen_calls):
                    seen_calls.add(call)
                    problems.append(f'{name}: self-closing {call!r} inside a {{{{code}}}} block is parsed as '
                                    f'an unclosed nested macro — write it as {{{{code ...}}}}{{{{/code}}}} or '
                                    f'show it inline as ##~{{{{code .../}}}}##')

        problems += summary_problems(p)
        problems += body_problems(p)

        entries = len(re.findall(r'^== ', p['faq'], re.M))
        if entries > 5:
            problems.append(f'{name}: FAQ has {entries} entries (max 5)')
        if len(p['faq'].split('\n')) > 25:
            problems.append(f'{name}: FAQ is {len(p["faq"].split(chr(10)))} lines (max 25)')

        # The xwiki.org checker reports two images with nothing but blank lines between them as an
        # Error ("use the Gallery macro"): put them in a {{gallery}}, or give each one its own sentence.
        for m in re.finditer(r'\{\{image ([^}]*)/\}\}\s*\{\{image\b', p['content']):
            problems.append(f'{name}: consecutive images, use the Gallery macro or a sentence between '
                            f'them: {m.group(1)[:70]}')

        for m in re.finditer(r'\{\{image ([^}]*)/\}\}', p['content']):
            attrs = m.group(1)
            if 'size=' not in attrs:
                problems.append(f'{name}: image without size: {attrs[:70]}')
            if 'alt=' not in attrs:
                problems.append(f'{name}: image without alt: {attrs[:70]}')
            if 'width=' in attrs:
                problems.append(f'{name}: image with forbidden width: {attrs[:70]}')
            cap = re.search(r'caption="([^"]*)"', attrs)
            if cap and re.search(r'\d+\.\d+', cap.group(1)):
                problems.append(f'{name}: caption used for a version: {cap.group(1)!r}')

        # `other-page.WebHome@shot.png` shows an image attached to another page: nothing to declare here.
        referenced = {r for r in re.findall(r'reference="([^"]+)"', strip_verbatim(p['content'])) if '@' not in r}
        declared = set(p['attachments'])
        if referenced - declared:
            problems.append(f'{name}: referenced but not declared: {sorted(referenced - declared)}')
        if declared - referenced:
            problems.append(f'{name}: declared but not referenced: {sorted(declared - referenced)}')
        for a in p['attachments']:
            path = os.path.join(shots_dir(mod), a)
            if not os.path.exists(path):
                problems.append(f'{name}: attachment file missing: {path}')
            if a != a.lower() or not re.fullmatch(r'[a-z0-9-]+\.[a-z0-9]+', a):
                problems.append(f'{name}: attachment name is not kebab-case/lowercase: {a}')

        if p['type'] in ('howto', 'tutorial'):
            steps = steps_of(p['content'])
            if not steps:
                problems.append(f'{name}: {p["type"]} without a numbered list')
            if re.search(r'^== ', p['content'], re.M):
                problems.append(f'{name}: {p["type"]} with a level-2 heading in Content')
            # Every step has to *show* something concrete, but which form is right depends on what
            # is being shown, and no check can tell a screenshot of a UI from a screenshot of text.
            # A screenshot is right for a UI; a code macro is right for textual content — a config
            # file, a command, a snippet — above all when the reader has to edit or copy it, since
            # text cannot be selected out of an image. So both forms count here, and choosing
            # between them is the writer's judgement; the audience only decides which one is
            # *expected*, and so which one the message names.
            expected = 'code example' if p['target'] == 'developer' else 'screenshot'
            shows = f'{expected} (nor the other of code macro / image)'
            visuals = ('{{code', '{{image')
            if steps and not any(v in steps[-1] for v in visuals):
                problems.append(f'{name}: result step shows no {shows}')
            shown = len([s for s in steps if any(v in s for v in visuals)])
            if steps and shown * 2 < len(steps):
                problems.append(f'{name}: only {shown}/{len(steps)} steps carry a {shows}')
            if '>>doc:' not in p['content'].split('\n1. ')[0]:
                problems.append(f'{name}: intro links to no Explanation page')

        # "Shows, not only tells" for an Explanation: a design or architecture page with a structure,
        # a flow or a lifecycle to show needs a diagram. Advisory — the guide's "do not force it" is
        # explicit, and a risk narrative, a definition or an FAQ-shaped page legitimately has none.
        # Hub pages are excluded: their job is routing, and a visual there shows nothing. So are
        # troubleshooting pages: a problem is a symptom, a cause and a fix, with nothing to diagram.
        if p['type'] == 'explanation' and name not in hubs and not p.get('troubleshooting') \
                and not re.search(r'\{\{(plantuml|image|code)', p['content']):
            problems.append(f'{name}: explanation shows nothing (no diagram, image or code '
                            f'example) — add one where there is a structure, a flow, a lifecycle '
                            f'or a choice between alternatives to show')

        # "Prefer tables" for a Reference, advisory: a `name: meaning` bullet list is member-by-member
        # data written as prose. (A section with a code macro per API element is a layout the guide
        # allows, so it is not flagged.) It reads the raw content: an inline `{{code}}` name is exactly
        # what `strip_verbatim` drops from a line.
        if p['type'] == 'reference':
            runs, run = [0], 0
            for line in p['content'].split('\n'):
                run = run + 1 if re.match(r'^\* (##[^#]+##|\{\{code\}\}[^{]+\{\{/code\}\})'
                                          r'[^:]{0,20}:', line) else 0
                runs.append(run)
            if max(runs) >= 3:
                problems.append(f'{name}: reference states {max(runs)} members as a '
                                f'`name: meaning` bullet list — that is a table')

        if name in (p['ref'] for p in all_pages):
            # A topic page is a top-level page: its parent is an audience page, i.e. the path is
            # documentation.<xs|extensions>.<audience>.<topic>. Read from the path, not from the page
            # set, so that a set holding one new page below an existing topic is not taken for one.
            if len(p['space']) == 4 and p['page'] == 'WebHome':
                if p['type'] != 'explanation':
                    problems.append(f'{name}: topic page is not an explanation')

        # On these pages the Technical ID displays the bar naming the extension to install (DocApp 1.22+).
        if p['space'][:3] == ['documentation', 'extensions', 'admin'] and not p.get('ext'):
            problems.append(f'{name}: Administrator page of a non-bundled extension has no Technical ID '
                            f'(`ext`)')

        if name in p['related']:
            problems.append(f'{name}: Related links to itself')

    # Cross-page checks. Both defects are invisible page by page — every page above passes on its own
    # — and both are decidable without reading a word of prose.
    firsts, owners = {}, {}
    for p in all_pages:
        steps = steps_of(p['content'])
        # Only a repeated opening step that carries its own screenshot is the defect: the one-line
        # link that replaces it is *meant* to read identically on every page.
        if steps and '{{image' in steps[0]:
            firsts.setdefault(steps[0].split('(((')[0].strip(), []).append(p['ref'])
        for a in p['attachments']:
            owners.setdefault(a, []).append(p['ref'])
    for step, on in firsts.items():
        if len(on) > 1:
            problems.append(f'{len(on)} pages open with the same step and screenshot — extract it as '
                            f'its own How-to and link to that: {step[:60]!r} on {", ".join(on)}')
    for a, on in owners.items():
        if len(on) > 1:
            problems.append(f'{a}: declared by {len(on)} pages ({", ".join(on)}) — an attachment has '
                            f'one owning page, and the others link to that page')

    return problems


def render_problems(ref, html):
    """The defects only the rendered page shows, the same for a preview and for a saved page."""
    problems = [f'{ref}: RENDER {m.group(0).strip()}' for m in re.finditer(r'Best practice:[^<]{0,140}', html)]
    errors = [re.sub(r'<[^>]*>?', ' ', html[m.end():m.end() + 400])
              for m in re.finditer(r'class="[^"]*\bxwikirenderingerror\b[^"]*"[^>]*>', html)]
    problems += [f'{ref}: RENDER error: {" ".join(unescape(e).split())[:150]}' for e in errors]
    if not errors and 'rendering-error' in html:
        problems.append(f'{ref}: RENDER rendering error')
    return problems


def missing_links(html, drafted):
    """The labels of the links to a page that does not exist, on any wiki of the farm. `drafted` holds the
    paths of the set's own pages, which may not be saved yet."""
    links = re.findall(r'<span class="wikicreatelink"><a [^>]*href="([^"]*)"[^>]*>(.*?)</a>', html, re.S)
    return [f'{unescape(re.sub("<[^>]+>", "", label)).strip()!r} ({path})' for href, label in links
            for path in [unquote(unescape(href).split('?')[0]).split('/bin/create/')[-1]]
            if href.startswith('http') or path not in drafted]


def preview(mod, only=None):
    """Render each draft through the wiki's preview action, which saves nothing: the page need not exist."""
    problems = []
    drafted = {p['ref'].replace('.', '/') for p in mod.ALL}
    for p in mod.ALL:
        ref = p['ref']
        if only and ref not in only:
            continue
        # Without the policy, the fields of an object the page does not have yet are ignored.
        fields = {'form_token': x.form_token(), 'title': p['title'], 'content': p['content'],
                  'syntaxId': 'xwiki/2.1', 'objectPolicy': 'updateOrCreate',
                  f'{EXT_CLASS}_0_id': p.get('ext', '')}
        for k in ('type', 'target', 'summary', 'faq', 'highlights', 'related'):
            fields[f'{DOC_CLASS}_0_{k}'] = p[k]
        for key, cls, names in body_objects(p):
            fields.update({f'{cls}_0_{k}': p[key].get(k, '') for k in names})
        st, _, b = x.call(x.WWW.split('/rest/')[0] + '/bin/preview/' + ref.replace('.', '/'), 'POST',
                          x.form(list(fields.items())), 'application/x-www-form-urlencoded', accept='text/html')
        html = b.decode('utf-8', 'replace')
        print('===', ref, st)
        if st != 200 or 'id="xwikicontent"' not in html:
            problems.append(f'{ref}: preview -> {st}, no rendered page')
            continue
        problems += render_problems(ref, html)
        problems += [f'{ref}: link to a page that does not exist: {link}' for link in missing_links(html, drafted)]
    return problems


def save(mod, only=None):
    problems = []
    for p in mod.ALL:
        ref = p['ref']
        if only and ref not in only:
            continue
        print('===', ref)
        invalid = classification_problems(p)
        if invalid:
            problems += invalid
            continue

        st, _ = x.getjson(x.pageurl(x.WWW, ref))
        if st != 200:
            st, b = x.put_page(x.WWW, ref, title=p['title'], content='', syntax='xwiki/2.1')
            print('  create', st)
            if st not in (201, 202):
                problems.append(f'{ref}: create -> {st} {b}')
                continue

        # Attachments before content, so no revision is ever saved with a dangling image.
        if p['attachments']:
            st, got = x.list_attachments(x.WWW, ref)
            onserver = dict(got)
            for a in p['attachments']:
                path = os.path.join(shots_dir(mod), a)
                if onserver.get(a) == os.path.getsize(path):
                    continue
                st, size = x.put_attachment(x.WWW, ref, a, path)
                print(f'  attach {a} -> {st} ({size} bytes)')
                if st not in (201, 202):
                    problems.append(f'{ref}: attach {a} -> {st}')
            st, got = x.list_attachments(x.WWW, ref)
            missing = set(p['attachments']) - {n for n, _ in got}
            if missing:
                problems.append(f'{ref}: attachments missing after upload: {sorted(missing)}')
        st, got = x.list_attachments(x.WWW, ref)
        for aname, _ in got:
            if aname not in p['attachments']:
                st, b = x.delete_attachment(x.WWW, ref, aname)
                print(f'  drop {aname} -> {st}')
                if st not in (200, 204):
                    problems.append(f'{ref}: dropping {aname} -> {st} {b}')

        st, d = x.getjson(x.pageurl(x.WWW, ref))
        if not d or d.get('content') != p['content'] or d.get('title') != p['title']:
            st, b = x.put_page(x.WWW, ref, title=p['title'], content=p['content'],
                               syntax='xwiki/2.1')
            print('  content', st)
            if st not in (201, 202, 304):
                problems.append(f'{ref}: content -> {st} {b}')
            # A 202 does not mean it landed: back-to-back writes can silently drop one.
            st, d = x.getjson(x.pageurl(x.WWW, ref))
            if not d or d.get('content') != p['content']:
                x.put_page(x.WWW, ref, title=p['title'], content=p['content'], syntax='xwiki/2.1')
                st, d = x.getjson(x.pageurl(x.WWW, ref))
                if not d or d.get('content') != p['content']:
                    problems.append(f'{ref}: content read-back mismatch')

        st, existing = x.list_objects(x.WWW, ref)
        have = {cn for cn, _ in existing}
        docprops = {'type': p['type'], 'target': p['target'], 'summary': p['summary'], 'faq': p['faq'],
                    'highlights': p['highlights'], 'related': p['related']}
        # DocumentationClass defines its own unused `content` property — never merge it with the
        # page content, it would clobber the page.
        if DOC_CLASS not in have:
            st, _, b = x.post_object(x.WWW, ref, DOC_CLASS, docprops)
            print('  DocumentationClass', st)
            if st != 201:
                problems.append(f'{ref}: {DOC_CLASS} -> {st} {b}')
        if EXT_CLASS not in have:
            st, _, b = x.post_object(x.WWW, ref, EXT_CLASS, {'id': p['ext']})
            print('  DocumentationExtensionClass', st)
            if st != 201:
                problems.append(f'{ref}: {EXT_CLASS} -> {st} {b}')

        st, got = x.get_object(x.WWW, ref, DOC_CLASS)
        for k, v in docprops.items():
            if ((got or {}).get(k) or '') != v:
                x.put_property(x.WWW, ref, DOC_CLASS, 0, k, v)
                st, again = x.get_object(x.WWW, ref, DOC_CLASS)
                if ((again or {}).get(k) or '') != v:
                    problems.append(f'{ref}: {DOC_CLASS}.{k} read-back mismatch')
        st, got = x.get_object(x.WWW, ref, EXT_CLASS)
        if ((got or {}).get('id') or '') != p['ext']:
            x.put_property(x.WWW, ref, EXT_CLASS, 0, 'id', p['ext'])
            st, again = x.get_object(x.WWW, ref, EXT_CLASS)
            if ((again or {}).get('id') or '') != p['ext']:
                problems.append(f'{ref}: {EXT_CLASS}.id read-back mismatch')
        for key, cls, fields in body_objects(p):
            oprops = {k: p[key].get(k, '') for k in fields}
            if cls not in have:
                st, _, b = x.post_object(x.WWW, ref, cls, oprops)
                print(f'  {cls.rsplit(".", 1)[-1]}', st)
                if st != 201:
                    problems.append(f'{ref}: {cls} -> {st} {b}')
            st, got = x.get_object(x.WWW, ref, cls)
            for k, v in oprops.items():
                if ((got or {}).get(k) or '') != v:
                    x.put_property(x.WWW, ref, cls, 0, k, v)
                    st, again = x.get_object(x.WWW, ref, cls)
                    if ((again or {}).get(k) or '') != v:
                        problems.append(f'{ref}: {cls}.{k} read-back mismatch')
    return problems


def pin(mod):
    """Pinning lives on the **parent space's WebPreferences page**, not on its WebHome."""
    problems = []
    for parent, children in getattr(mod, 'PIN', {}).items():
        prefs = parent.rsplit('.', 1)[0] + '.WebPreferences'
        value = '|'.join(c.rstrip('/') + '/' for c in children)
        print('===', prefs)
        st, _ = x.getjson(x.pageurl(x.WWW, prefs))
        if st != 200:
            # A space may have no WebPreferences page at all — create it hidden first.
            st, b = x.put_page(x.WWW, prefs, title='Page Administration', content='',
                               syntax='xwiki/2.1', hidden=True)
            print('  create', st)
        st, objs = x.list_objects(x.WWW, prefs)
        if PIN_CLASS not in {cn for cn, _ in objs}:
            st, _, b = x.post_object(x.WWW, prefs, PIN_CLASS, {'pinnedChildPages': value})
            print('  pin object', st)
        else:
            x.put_property(x.WWW, prefs, PIN_CLASS, 0, 'pinnedChildPages', value)
            print('  pin updated')
        # Ask the tree what it will display; the stored value only proves it was stored.
        st, shown = x.tree_children(parent)
        got = [r.rsplit('.', 2)[-2] for _, r in shown if r.endswith('.WebHome')]
        if got[:len(children)] != children:
            problems.append(f'{parent}: tree shows {got[:len(children)]}, expected {children}')
        else:
            print('  tree order OK:', ' | '.join(children))
    return problems


def verify(mod):
    problems = []
    for p in mod.ALL:
        ref = p['ref']
        st, d = x.getjson(x.pageurl(x.WWW, ref))
        if st != 200:
            problems.append(f'{ref}: page GET {st}')
            continue
        if d.get('title') != p['title']:
            problems.append(f'{ref}: title {d.get("title")!r} != {p["title"]!r}')
        if d.get('content') != p['content']:
            problems.append(f'{ref}: content differs from the source')
        if d.get('syntax') != 'xwiki/2.1':
            problems.append(f'{ref}: syntax is {d.get("syntax")!r}')
        if d.get('hidden'):
            problems.append(f'{ref}: page is hidden')

        st, objs = x.list_objects(x.WWW, ref)
        counts = {}
        for cn, _ in objs:
            counts[cn] = counts.get(cn, 0) + 1
        for cls in (DOC_CLASS, EXT_CLASS):
            if counts.get(cls) != 1:
                problems.append(f'{ref}: {counts.get(cls, 0)} {cls.rsplit(".", 1)[-1]} object(s)')

        st, props = x.get_object(x.WWW, ref, DOC_CLASS)
        for k, v in (('type', p['type']), ('target', p['target']), ('summary', p['summary']), ('faq', p['faq']),
                     ('highlights', p['highlights']), ('related', p['related'])):
            cur = (props or {}).get(k) or ''
            if cur != v:
                problems.append(f'{ref}: {k} mismatch (stored {len(cur)} chars, expected {len(v)})')
        st, props = x.get_object(x.WWW, ref, EXT_CLASS)
        if ((props or {}).get('id') or '') != p['ext']:
            problems.append(f'{ref}: Technical ID is {(props or {}).get("id")!r}')
        for key, cls, fields in body_objects(p):
            if counts.get(cls) != 1:
                problems.append(f'{ref}: {counts.get(cls, 0)} {cls.rsplit(".", 1)[-1]} object(s)')
            st, props = x.get_object(x.WWW, ref, cls)
            for k in fields:
                cur = (props or {}).get(k) or ''
                if cur != p[key].get(k, ''):
                    problems.append(f'{ref}: {key}.{k} mismatch (stored {len(cur)} chars)')

        # Checker surface 1: the violation objects the quality checker leaves on the page.
        for cn, n in objs:
            if cn == VIO_CLASS:
                st, vp = x.get_object(x.WWW, ref, cn, n)
                problems.append(f'{ref}: VIOLATION {vp.get("severity")} {vp.get("context")!r} '
                                f'{vp.get("message")!r}')

        st, got = x.list_attachments(x.WWW, ref)
        names = dict(got)
        for a in p['attachments']:
            path = os.path.join(shots_dir(mod), a)
            if a not in names:
                problems.append(f'{ref}: attachment {a} missing')
            elif names[a] != os.path.getsize(path):
                problems.append(f'{ref}: attachment {a} size {names[a]} != local')
        extra = set(names) - set(p['attachments'])
        if extra:
            problems.append(f'{ref}: unexpected attachments {sorted(extra)}')

        # Checker surface 2: the rendered page. Some findings — the mandatory-`size` rule on
        # `{{image}}` among them — create no object and show only as an inline error box, so an
        # object-only check reports a broken page as clean.
        st, _, b = x.call(x.viewurl(ref), accept='text/html')
        if st != 200:
            problems.append(f'{ref}: rendered GET {st}')
            continue
        html = b.decode('utf-8', 'replace')
        problems += render_problems(ref, html)
        for a in p['attachments']:
            if a not in html:
                problems.append(f'{ref}: image {a} is not in the rendered HTML')
        diagrams = live_diagrams(p['content'])
        if diagrams:
            problems.extend(check_diagrams(ref, diagrams, html))
    return problems


INLINE_CODE = re.compile(r'\{\{code\b[^}]*\}\}.*?\{\{/code\}\}')


def outside_code(content):
    """`content` without its `{{code}}` blocks: a `{{plantuml}}` shown as source inside one is an
    example, never rendered, and counting or linting it as a diagram is a false failure. Complete
    inline pairs are dropped from a line first, as in `strip_verbatim`, and an unclosed block runs to
    the end of the content."""
    out, inside = [], False
    for line in content.split('\n'):
        bare = INLINE_CODE.sub('', line)
        out.append('' if inside else re.split(r'\{\{code\b', bare)[0])
        if re.search(r'\{\{code\b', bare):
            inside = True
        if '{{/code}}' in bare:
            inside = False
    return '\n'.join(out)


def live_diagrams(content):
    """Count the `{{plantuml}}` macros that render: counting one that does not fails `verify` with a
    false "0/N plantuml diagram(s) rendered"."""
    return len(re.findall(r'\{\{plantuml\b', outside_code(content)))


def check_diagrams(ref, expected, html):
    """Prove a page's `{{plantuml}}` diagrams actually rendered.

    The macro renders asynchronously: the first HTML carries only `<div class="xwiki-async">`, so
    `render_problems` can never see a diagram's error and a page publishes green with a diagram that
    shows nothing. Re-fetch until the macro output is inlined, then fetch the image it points at.
    """
    problems, images = [], []
    for _ in range(10):
        images = re.findall(r'src="([^"]*/tmp/plantuml/[^"]+)"', html)
        if len(images) >= expected:
            break
        time.sleep(3)
        st, _, b = x.call(x.viewurl(ref), accept='text/html')
        if st == 200:
            html = b.decode('utf-8', 'replace')
    if len(images) < expected:
        problems.append(f'{ref}: {len(images)}/{expected} plantuml diagram(s) rendered')
    for src in images:
        url = src if src.startswith('http') else '/'.join(x.VIEW.split('/')[:3]) + src
        st, _, body = x.call(url, accept='*/*')
        if st != 200 or len(body) < 500:
            problems.append(f'{ref}: diagram {src} -> {st} ({len(body)} bytes)')
    return problems


def main():
    argv = sys.argv[1:]
    module = 'pages'
    if '--pages' in argv:
        i = argv.index('--pages')
        module = argv[i + 1]
        del argv[i:i + 2]
    command = argv[0] if argv else 'lint'
    mod = load(module)
    if command == 'lint':
        problems = lint(mod)
    elif command == 'preview':
        problems = preview(mod, only=argv[1:] or None)
    elif command == 'save':
        problems = save(mod, only=argv[1:] or None)
    elif command == 'pin':
        problems = pin(mod)
    elif command == 'verify':
        problems = verify(mod)
    else:
        raise SystemExit(f'unknown command {command!r} (lint | preview | save | pin | verify)')
    print(f'\n{len(mod.ALL)} page(s), {len(problems)} problem(s)')
    for p in problems:
        print(' -', p)
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
