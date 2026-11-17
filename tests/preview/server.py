"""Serve a local-only UI fixture using the actual extension scripts. No PokerNow mutations.

/games/atlas-preview          PokerNow markup + real PokerNow CSS + the manifest's content scripts
/extension/review.html        the real journal page (add ?stress=400 for a simulated long library)
/api/games/<id>/log_v3        fixture public logs; hands #6-#9 are flop/turn/river/facing-a-bet spots, #15-#16 a dead button,
                              #17 a river that began three-handed and is heads-up after a fold
"""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import json
import os

project = Path(__file__).resolve().parents[2]
os.chdir(project)
FIXTURE_RUNTIME = ['/extension/error-log.js', '/extension/history-db.js', '/extension/recorder.js', '/extension/preflop-data.js', '/extension/pushfold-data.js', '/extension/preflop.js', '/extension/multiway.js', '/extension/solver-service.js', '/tests/preview/runtime.js']
HERO, VILLAIN = '"Atlas Test @ yBVkcZtgdn"', '"River Test @ lYoq2R_pgH"'
STREETS = {6: 'flop', 7: 'turn', 8: 'river', 9: 'bet', 10: 'preflop', 11: 'multi', 12: 'ahead', 13: 'bet', 14: 'preflop', 15: 'dead', 16: 'dead', 17: 'replay'}
# Hand 14 is hand 10's preflop spot, but PokerNow refuses its log (429) for the first few requests, as when it
# rate-limits a table: advice must come from the table's own record of the hand. So does hand 15, a dead button.
REFUSED = {14: 3, 15: 3}
# Lines a QA step adds to a hand's log after it was dealt (your own action, for the review): /qa/act?hand=13&line=…
EXTRA = {}
THIRD = '"Third Seat @ t3rdPlayer"'


def content_scripts():
    """The manifest's content scripts, the MAIN-world page bridge first, with the simulated runtime inserted
    before the adapter. The fixture sets the hand counter attribute itself and gives each seat the React props
    the bridge reads its player ID from."""
    manifest = json.loads((project / 'extension/manifest.json').read_text())
    scripts = next(s['js'] for s in manifest['content_scripts'] if s.get('world') != 'MAIN')
    tags, inserted = ['/extension/' + name for s in manifest['content_scripts'] if s.get('world') == 'MAIN' for name in s['js']], False
    for name in scripts:
        if name == 'adapter.js' and not inserted:
            tags += FIXTURE_RUNTIME
            inserted = True
        tags.append('/extension/' + name)
    version = json.dumps(manifest['version'])
    return f'<script>window.__atlasVersion={version}</script>' + ''.join(f'<script src="{src}"></script>' for src in tags)


def hand_log(number):
    street = STREETS[number]
    base = 179284900000000 + number * 1000000
    if street == 'ahead':
        # Hand 12: the log stops at the flop; the villain's bet is on the table but not in the log yet.
        lines = [f'-- starting hand #{number} (id: preview{number}) No Limit Texas Hold\'em (dealer: "Atlas Test @ yBVkcZtgdn") --',
                 'Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000)',
                 f'{HERO} posts a small blind of 10', f'{VILLAIN} posts a big blind of 20', f'{HERO} calls 20', f'{VILLAIN} checks',
                 'Flop:  [8♥, 9♦, 8♠]']
        return [{'msg': msg, 'createdAt': str(base + i)} for i, msg in enumerate(lines)][::-1]
    if street == 'dead':
        # Hands 15 and 16: the hand after a player busted from the small blind. PokerNow puts the button on the empty
        # seat and names no dealer (a "dead button"); Third Seat, before the small blind, plays in its place and folds.
        lines = [f'-- starting hand #{number} (id: preview{number}) No Limit Texas Hold\'em (dead button) --',
                 f'Player stacks: #1 {HERO} (2000) | #2 {VILLAIN} (1980) | #3 {THIRD} (1980)',
                 f'{HERO} posts a small blind of 10', f'{VILLAIN} posts a big blind of 20', f'{THIRD} folds']
        return [{'msg': msg, 'createdAt': str(base + i)} for i, msg in enumerate(lines)][::-1]
    if street == 'replay':
        # Hand 17: three players check to the river, where River Test bets 30 and Third Seat folds. The river began
        # three-handed and is heads-up at your decision, so Atlas solves it as if only you two had played it.
        lines = [f'-- starting hand #{number} (id: preview{number}) No Limit Texas Hold\'em (dealer: "Atlas Test @ yBVkcZtgdn") --',
                 'Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000) | #3 "Third Seat @ t3rdPlayer" (2000)',
                 f'{VILLAIN} posts a small blind of 10', f'{THIRD} posts a big blind of 20', f'{HERO} calls 20', f'{VILLAIN} calls 20', f'{THIRD} checks',
                 'Flop:  [8♥, 9♦, 8♠]', f'{VILLAIN} checks', f'{THIRD} checks', f'{HERO} checks',
                 'Turn: 8♥, 9♦, 8♠ [A♥]', f'{VILLAIN} checks', f'{THIRD} checks', f'{HERO} checks',
                 'River: 8♥, 9♦, 8♠, A♥ [2♥]', f'{VILLAIN} bets 30', f'{THIRD} folds']
        return [{'msg': msg, 'createdAt': str(base + i)} for i, msg in enumerate(lines)][::-1]
    if street in ('preflop', 'multi'):
        # Hand 10: heads-up, the hero opens from the small blind. Hand 11: three players see a limped flop.
        lines = [f'-- starting hand #{number} (id: preview{number}) No Limit Texas Hold\'em (dealer: "Atlas Test @ yBVkcZtgdn") --']
        if street == 'preflop':
            lines += ['Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000)',
                      f'{HERO} posts a small blind of 10', f'{VILLAIN} posts a big blind of 20']
        else:
            lines += ['Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000) | #3 "Third Seat @ t3rdPlayer" (2000)',
                      f'{VILLAIN} posts a small blind of 10', f'{THIRD} posts a big blind of 20', f'{HERO} calls 20', f'{VILLAIN} calls 20',
                      f'{THIRD} checks', 'Flop:  [8♥, 9♦, 8♠]', f'{VILLAIN} checks', f'{THIRD} checks']
        return [{'msg': msg, 'createdAt': str(base + i)} for i, msg in enumerate(lines)][::-1]
    lines = [f'-- starting hand #{number} (id: preview{number}) No Limit Texas Hold\'em (dealer: "Atlas Test @ yBVkcZtgdn") --',
             'Player stacks: #1 "Atlas Test @ yBVkcZtgdn" (2000) | #2 "River Test @ lYoq2R_pgH" (2000)',
             f'{HERO} posts a small blind of 10', f'{VILLAIN} posts a big blind of 20', f'{HERO} calls 20', f'{VILLAIN} checks',
             'Flop:  [8♥, 9♦, 8♠]', f'{VILLAIN} checks']
    if street in ('turn', 'river', 'bet'):
        lines += [f'{HERO} checks', 'Turn: 8♥, 9♦, 8♠ [A♥]', f'{VILLAIN} checks']
    if street in ('river', 'bet'):
        lines += [f'{HERO} checks', 'River: 8♥, 9♦, 8♠, A♥ [2♥]', f'{VILLAIN} bets 30' if street == 'bet' else f'{VILLAIN} checks']
    lines += EXTRA.get(number, [])
    base = 179284900000000 + number * 1000000
    return [{'msg': msg, 'createdAt': str(base + i)} for i, msg in enumerate(lines)][::-1]


class Handler(SimpleHTTPRequestHandler):
    def send_bytes(self, data, kind):
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlparse(self.path).path
        if any(part.startswith('.') for part in path.split('/') if part):
            self.send_error(404)
            return
        if path == '/extension/review.html':
            html = (project / 'extension/review.html').read_text()
            version = json.dumps(json.loads((project / 'extension/manifest.json').read_text())['version'])
            runtime = f'<script>window.__atlasVersion={version}</script>' + ''.join(f'<script src="{src}"></script>' for src in FIXTURE_RUNTIME)
            assert '<script src="review.js">' in html
            self.send_bytes(html.replace('<script src="review.js">', runtime + '<script src="review.js">').encode(), 'text/html; charset=utf-8')
            return
        if path.startswith('/games/'):
            html = (project / 'tests/preview/index.html').read_text().replace('<!--ATLAS-CONTENT-SCRIPTS-->', content_scripts())
            self.send_bytes(html.encode(), 'text/html; charset=utf-8')
            return
        if path == '/qa/act':
            query = parse_qs(urlparse(self.path).query)
            number = int(query.get('hand', ['0'])[0])
            if number == 13:
                if 'reset' in query:
                    EXTRA.pop(number, None)
                else:
                    EXTRA.setdefault(number, []).append(query.get('line', [''])[0])
            self.send_bytes(json.dumps(EXTRA.get(number, [])).encode(), 'application/json')
            return
        if path.startswith('/api/games/'):
            number = int(parse_qs(urlparse(self.path).query).get('hand_number', ['1'])[0])
            if REFUSED.get(number, 0) > 0:
                REFUSED[number] -= 1
                self.send_response(429)
                self.send_header('Retry-After', '1')
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            if number in STREETS:
                self.send_bytes(json.dumps(hand_log(number)).encode(), 'application/json')
                return
            self.path = '/tests/preview/session.json'
        return super().do_GET()

    def end_headers(self):
        if not self._headers_buffer or b'Cache-Control' not in b''.join(self._headers_buffer):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


print('Preview: http://127.0.0.1:8766/games/atlas-preview', flush=True)
print('Journal: http://127.0.0.1:8766/extension/review.html  (stress library: ?stress=400)', flush=True)
ThreadingHTTPServer(('127.0.0.1', 8766), Handler).serve_forever()
