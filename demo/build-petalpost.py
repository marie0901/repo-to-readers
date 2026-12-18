#!/usr/bin/env python3
"""Builds demo/petalpost/product-docs, a Git repository with the history told in demo/story.md.

Document versions come from demo/petalpost/_staging/<commit>/<old path>; this script puts them in
the initiatives layout, writes the initiative pages (README.md) and commits with the dates of the
story. Everything is invented sample data. Run again to rebuild from scratch.
"""
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
STAGING = os.path.join(HERE, 'petalpost', '_staging')
REPO = os.path.join(HERE, 'petalpost', 'product-docs')

PEOPLE = {
    'nadia': ('Nadia Brooks', 'nadia.brooks@petalpost.example'),
    'tomas': ('Tomas Ferrer', 'tomas.ferrer@petalpost.example'),
    'ilse': ('Ilse Verhoeven', 'ilse.verhoeven@petalpost.example'),
    'kofi': ('Kofi Mensah', 'kofi.mensah@petalpost.example'),
    'rania': ('Rania Haddad', 'rania.haddad@petalpost.example'),
}

# Initiative folder -> page facts. `jira` is the key of the initiative's epic in the sample Jira project PETAL.
INITIATIVES = {
    'guest-checkout': dict(title='Guest checkout', jira='PETAL-1', period='September 2025',
                           goal='Let people buy without creating an account.',
                           teams='Storefront, Orders, Payments'),
    'delivery-time-slots': dict(title='Delivery time slots', jira='PETAL-8', period='November 2025',
                                goal='Let the customer choose a two-hour delivery slot at checkout.',
                                teams='Storefront, Delivery, Orders'),
    'self-service-refunds': dict(title='Self-service refunds', jira='PETAL-13', period='January to February 2026',
                                 goal='Let customers ask for a refund in the shop without writing to support.',
                                 teams='Storefront, Payments, Orders, Customer Support'),
    'flower-substitutions': dict(title='Flower substitutions', jira='PETAL-17', period='March to April 2026',
                                 goal='Offer a replacement in the shop when a flower has run out.',
                                 teams='Storefront, Orders'),
    'reliable-order-events': dict(title='Reliable order events', jira='PETAL-20', period='April 2026',
                                  goal='Stop losing order events when a Kafka broker restarts.',
                                  teams='Orders, Platform'),
    'order-tracking': dict(title='Order tracking', jira='PETAL-23', period='July to August 2026',
                           goal='Show the payer and the recipient where the order is, without login.',
                           teams='Storefront, Delivery, Customer Support'),
    'one-step-checkout': dict(title='One-step checkout', jira='PETAL-27', period='November 2026 onwards',
                              goal='Let returning customers pay on one screen with a saved card.',
                              teams='Storefront, Payments, Orders'),
}

# Old staging path -> initiative folder.
HOME = {
    'prd/0001-guest-checkout.md': 'guest-checkout',
    'rfcs/0001-order-states.md': 'guest-checkout',
    'rfcs/0002-order-events-in-kafka.md': 'guest-checkout',
    'prd/0002-delivery-time-slots.md': 'delivery-time-slots',
    'rfcs/0003-slot-reservation.md': 'delivery-time-slots',
    'prd/0003-self-service-refunds.md': 'self-service-refunds',
    'rfcs/0004-refund-flow.md': 'self-service-refunds',
    'rfcs/0005-payment-events-in-kafka.md': 'self-service-refunds',
    'prd/0004-flower-substitutions.md': 'flower-substitutions',
    'rfcs/0006-outbox-for-order-events.md': 'reliable-order-events',
    'prd/0005-order-tracking-page.md': 'order-tracking',
    'rfcs/0007-delivery-events.md': 'order-tracking',
    'prd/0006-one-step-checkout.md': 'one-step-checkout',
    'rfcs/0008-one-step-checkout-saved-cards.md': 'one-step-checkout',
}

# id, date, author, subject, {initiative: (status, outcome or None)} for initiative pages touched.
COMMITS = [
    ('00', '2025-09-01', 'nadia', 'Set up product-docs', {}),
    ('01', '2025-09-02', 'nadia', 'Add PRD 0001: guest checkout', {'guest-checkout': ('In progress', None)}),
    ('02', '2025-09-04', 'tomas', 'Add RFC 0001: order states', {'guest-checkout': ('In progress', None)}),
    ('03', '2025-09-09', 'tomas', 'Add RFC 0002: order events in Kafka', {'guest-checkout': ('In progress', None)}),
    ('04', '2025-09-23', 'rania', 'Add support guides for launch: orders and payments', {}),
    ('05', '2025-09-30', 'nadia', 'PRD 0001: shipped', {'guest-checkout': (
        'Done (29 September 2025)', 'Checkout completion rose from 48% to 57% in the first two weeks. 71% of orders are placed without an account.')}),
    ('06', '2025-11-04', 'nadia', 'Add PRD 0002: delivery time slots', {'delivery-time-slots': ('In progress', None)}),
    ('07', '2025-11-11', 'kofi', 'Add RFC 0003: slot reservation', {'delivery-time-slots': ('In progress', None)}),
    ('08', '2025-11-25', 'rania', 'Add support guide: delivery and slots; PRD 0002 shipped', {'delivery-time-slots': (
        'Done (24 November 2025)', 'Missed deliveries fell from 9% to 5.5% in four weeks.')}),
    ('09', '2025-12-09', 'rania', 'Support: holiday delivery hours', {}),
    ('10', '2026-01-20', 'nadia', 'Add PRD 0003: self-service refunds', {'self-service-refunds': ('In progress', None)}),
    ('11', '2026-01-27', 'ilse', 'Add RFC 0004: refund flow', {'self-service-refunds': ('In progress', None)}),
    ('12', '2026-02-03', 'ilse', 'Add RFC 0005: payment events in Kafka', {'self-service-refunds': ('In progress', None)}),
    ('13', '2026-02-05', 'rania', "Support: Valentine's Day cut-off", {}),
    ('14', '2026-02-17', 'rania', 'Add support guide: refunds; new order statuses; PRD 0003 shipped', {'self-service-refunds': (
        'Done (16 February 2026)', 'Refund tickets fell from 310 to 140 a week in the first week.')}),
    ('15', '2026-03-31', 'nadia', 'Add PRD 0004: substitutions for flowers that ran out', {'flower-substitutions': ('In discovery', None)}),
    ('16', '2026-04-14', 'tomas', 'Add RFC 0006: transactional outbox for order events', {'reliable-order-events': ('In progress', None)}),
    ('16b', '2026-04-21', 'tomas', 'Reliable order events: done', {'reliable-order-events': (
        'Done (20 April 2026)', 'The outbox has been live in orders-service since 20 April 2026. No order event has been lost since.')}),
    ('17', '2026-04-28', 'nadia', 'PRD 0004: withdrawn', {'flower-substitutions': (
        'Cancelled (28 April 2026)', 'Withdrawn after interviews with partner florists and a test in two cities. The reasons are in the PRD.')}),
    ('18', '2026-05-12', 'rania', 'Support: refunds now take 3 working days', {}),
    ('19', '2026-07-21', 'nadia', 'Add PRD 0005: order tracking page', {'order-tracking': ('In progress', None)}),
    ('20', '2026-07-28', 'kofi', 'Add RFC 0007: delivery events for tracking and notifications', {'order-tracking': ('In progress', None)}),
    ('21', '2026-08-25', 'rania', 'Support: tracking link; PRD 0005 shipped', {'order-tracking': (
        'Done (24 August 2026)', '"Where is my order" contacts fell from 26% to 17% of all support contacts in three weeks.')}),
    ('22', '2026-09-15', 'rania', 'Support: what to say when a bank declines a card', {}),
    ('23', '2026-11-17', 'nadia', 'Add PRD 0006: one-step checkout with saved cards', {'one-step-checkout': ('In progress', None)}),
    ('24', '2026-11-24', 'ilse', 'Add RFC 0008: one-step checkout with saved cards', {'one-step-checkout': ('In progress', None)}),
    ('25', '2026-12-01', 'ilse', 'RFC 0008: accepted; add decline handling', {}),
    ('26', '2026-12-07', 'rania', 'Support: saved cards and one-step checkout', {}),
]

ROOT_README = """# product-docs

Documents of Petal Post written for readers outside the team that builds a feature: product
requirements, cross-service designs and guides for customer support. This repository is the only
one published to Confluence. A merge to `main` sends changed files to the Confluence inbox space.

```
initiatives/<name>/README.md     the initiative: goal, status; `jira:` in the front matter names its epic
initiatives/<name>/prd-NNNN-*.md product requirements document
initiatives/<name>/rfc-NNNN-*.md design document
support/<topic>.md               guide for customer support, one per topic, updated in place
```

Working specs of each service stay in the repository of that service.
"""

RULES = """# Which documents of this repository go to the Confluence inbox space, and for which audience.
version: 1
inbox: BRIDGEINBOX
source: git.petalpost.example/petalpost/product-docs
preset: docs-repo
server:
  command: uvx
  args: ["mcp-atlassian@0.24.8"]
"""


def new_path(old):
    kind, name = old.split('/', 1)
    if kind == 'support':
        return old
    prefix = 'prd-' if kind == 'prd' else 'rfc-'
    return 'initiatives/%s/%s%s' % (HOME[old], prefix, name)


def first_heading(path):
    with open(path) as f:
        text = f.read()
    if text.startswith('---\n'):
        text = text.split('\n---\n', 1)[1]
    return text.lstrip().split('\n', 1)[0].lstrip('# ').strip()


def initiative_page(folder, status, outcome):
    i = INITIATIVES[folder]
    docs = sorted(n for n in os.listdir(os.path.join(REPO, 'initiatives', folder)) if n != 'README.md')
    # Requirements first, then designs, each in number order.
    docs.sort(key=lambda n: (not n.startswith('prd-'), n))
    # The front matter names the Jira epic: the page then shows its work items.
    lines = ['---', 'jira: ' + i['jira'], '---', '# ' + i['title'], '', '| | |', '|---|---|',
             '| Status | %s |' % status, '| Period | %s |' % i['period'],
             '| Teams | %s |' % i['teams'], '', i['goal'], '', '## Documents', '']
    lines += ['- [%s](%s)' % (first_heading(os.path.join(REPO, 'initiatives', folder, n)), n) for n in docs]
    lines += ['', 'The working specs of each service stay in the repository of that service.']
    if outcome:
        lines += ['', '## Outcome', '', outcome]
    return '\n'.join(lines) + '\n'


def git(*args, env=None):
    subprocess.run(['git', *args], cwd=REPO, check=True, env={**os.environ, **(env or {})},
                   stdout=subprocess.DEVNULL)


def main():
    if os.path.exists(REPO):
        shutil.rmtree(REPO)
    os.makedirs(REPO)
    git('init', '-q', '-b', 'main')
    git('remote', 'add', 'origin', 'https://git.petalpost.example/petalpost/product-docs.git')
    for cid, date, who, subject, pages in COMMITS:
        if cid == '00':
            open(os.path.join(REPO, 'README.md'), 'w').write(ROOT_README)
            open(os.path.join(REPO, '.confluence-inbox.yml'), 'w').write(RULES)
        stage = os.path.join(STAGING, cid)
        for base, _, names in os.walk(stage) if os.path.isdir(stage) else []:
            for n in names:
                old = os.path.relpath(os.path.join(base, n), stage)
                dst = os.path.join(REPO, new_path(old))
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                text = open(os.path.join(base, n)).read()
                if old.startswith('prd/'):  # a PRD knows the Jira key of its initiative
                    text = '---\njira: %s\n---\n' % INITIATIVES[HOME[old]]['jira'] + text
                open(dst, 'w').write(text)
        for folder, (status, outcome) in pages.items():
            open(os.path.join(REPO, 'initiatives', folder, 'README.md'), 'w').write(initiative_page(folder, status, outcome))
        name, mail = PEOPLE[who]
        when = date + 'T10:00:00+01:00'
        git('add', '-A')
        git('-c', 'user.name=' + name, '-c', 'user.email=' + mail, 'commit', '-q', '-m', subject,
            env={'GIT_AUTHOR_DATE': when, 'GIT_COMMITTER_DATE': when})
    out = subprocess.run(['git', 'log', '--reverse', '--format=%h %ad %an: %s', '--date=short'], cwd=REPO,
                         capture_output=True, text=True, check=True).stdout
    sys.stdout.write(out)


if __name__ == '__main__':
    main()
