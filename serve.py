#!/usr/bin/env python3
"""Serveur local de BITUME : sert le dossier du jeu en HTTP (nécessaire pour les modules ES et les .glb).

Jeu en réseau local : par défaut le serveur n'écoute que cette machine. Quand le jeu le demande (« Réseau local »),
un second port est ouvert au réseau ; il ne sert que les fichiers du jeu et relaie les messages entre joueurs.
Il se referme avec la partie, ou 30 s après le départ de l'hôte.
"""
import argparse, base64, hashlib, http.server, ipaddress, json, os, socket, socketserver, struct, sys, threading, webbrowser
from urllib.parse import urlsplit

ROOT = os.path.realpath(os.path.dirname(os.path.abspath(__file__)))
LAN_DIRS = {'src', 'assets', 'vendor'}          # seuls dossiers visibles depuis le réseau (avec index.html)
MAX_PEERS, MAX_MSG, LAN_PORT, GRACE = 8, 16 * 1024, 8777, 30.0
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'


class Peer:
    def __init__(self, sock, host):
        self.sock, self.host, self.id, self.lock = sock, host, 0, threading.Lock()
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)             # Wi-Fi coupé sans prévenir : détecté en ~10 s
        for name, value in (('TCP_KEEPIDLE', 5), ('TCP_KEEPINTVL', 2), ('TCP_KEEPCNT', 3), ('TCP_USER_TIMEOUT', 10000)):
            if hasattr(socket, name):
                sock.setsockopt(socket.IPPROTO_TCP, getattr(socket, name), value)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_SNDTIMEO, struct.pack('ll', 2, 0))   # un joueur bloqué ne bloque pas les autres

    def send(self, data, op=1):
        n = len(data)
        head = bytes([0x80 | op]) + (bytes([n]) if n < 126 else bytes([126]) + struct.pack('>H', n) if n < 65536 else bytes([127]) + struct.pack('>Q', n))
        try:
            with self.lock:
                self.sock.sendall(head + data)
        except OSError:
            self.kill()

    def kill(self):
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


class Room:
    """Le salon : qui est là, et le port ouvert au réseau."""
    def __init__(self):
        self.lock, self.peers, self.next_id, self.lan, self.timer = threading.RLock(), {}, 1, None, None

    def urls(self):
        if not self.lan:
            return []
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            try:
                s.connect(('192.0.2.1', 9))        # aucune donnée envoyée : sert à connaître notre adresse sur le réseau
                ip = s.getsockname()[0]
            except OSError:
                return []
        return [f'http://{ip}:{self.lan.server_address[1]}/']

    def open(self):
        with self.lock:
            if self.lan:
                return True
            for port in range(LAN_PORT, LAN_PORT + 20):
                try:
                    srv = Server(('0.0.0.0', port), Handler)
                except OSError:
                    continue
                srv.lan = True
                self.lan = srv
                threading.Thread(target=srv.serve_forever, daemon=True).start()
                return True
            return False

    def close(self):
        with self.lock:
            srv, self.lan = self.lan, None
            guests = [p for p in self.peers.values() if not p.host]
        for p in guests:
            p.kill()
        if srv:
            srv.shutdown()
            srv.server_close()

    def _emit(self, to, sender, msg):
        data = json.dumps({'from': sender, 'm': msg}, separators=(',', ':')).encode()
        for p in to:
            p.send(data)

    def join(self, peer):
        with self.lock:
            if peer.host:
                if self.timer:
                    self.timer.cancel()
                    self.timer = None
                old = [p for p in self.peers.values() if p.host]
            else:
                old = []
            if not old and len(self.peers) >= MAX_PEERS:
                return False
            for p in old:                          # l'hôte a rechargé sa page
                self.peers.pop(p.id, None)
                p.kill()
            others = list(self.peers.values())
            peer.id, self.next_id = self.next_id, self.next_id + 1
            self.peers[peer.id] = peer
        for p in old:
            self._emit(others, 0, {'t': 'leave', 'id': p.id, 'host': True})
        self._emit([peer], 0, {'t': 'welcome', 'id': peer.id, 'host': peer.host, 'peers': [{'id': p.id, 'host': p.host} for p in others]})
        self._emit(others, 0, {'t': 'join', 'id': peer.id, 'host': peer.host})
        return True

    def leave(self, peer):
        with self.lock:
            if self.peers.pop(peer.id, None) is None:
                return
            others = list(self.peers.values())
            if peer.host and self.lan:             # laisse le temps d'un rechargement (changement de circuit)
                self.timer = threading.Timer(GRACE, self.close)
                self.timer.daemon = True
                self.timer.start()
        self._emit(others, 0, {'t': 'leave', 'id': peer.id, 'host': peer.host})

    def relay(self, peer, msg):
        with self.lock:
            others = [p for p in self.peers.values() if p is not peer]
        self._emit(others, peer.id, msg)


ROOM = Room()


def read_frame(f):
    """Une trame WebSocket venant du navigateur → (opcode, données), ou None s'il faut raccrocher."""
    h = f.read(2)
    if len(h) < 2 or not h[0] & 0x80 or not h[1] & 0x80:
        return None
    op, n = h[0] & 0x0F, h[1] & 0x7F
    if n == 126:
        n = int.from_bytes(f.read(2), 'big')
    elif n == 127:
        n = int.from_bytes(f.read(8), 'big')
    if n > MAX_MSG:
        return None
    mask, data = f.read(4), f.read(n)
    if len(mask) < 4 or len(data) < n:
        return None
    key = (mask * (n // 4 + 1))[:n]
    return op, (int.from_bytes(data, 'big') ^ int.from_bytes(key, 'big')).to_bytes(n, 'big')


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
                      '.glb': 'model/gltf-binary', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *a):  # silencieux
        pass

    def _host_ok(self):
        """Refuse les noms inattendus (un site web ne doit pas pouvoir viser ce serveur sous son propre nom)."""
        name = self.headers.get('Host', '').rsplit(':', 1)[0].strip('[]').lower()
        if not self.server.lan:
            return name in ('localhost', '127.0.0.1', '::1')
        try:
            ipaddress.ip_address(name)
            return True
        except ValueError:
            return name.endswith('.local') or name == socket.gethostname().lower()

    def _same_origin(self):
        return self.headers.get('Origin', '') == 'http://' + self.headers.get('Host', '')

    def _json(self, obj, code=200):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _info(self):
        return {'role': 'guest' if self.server.lan else 'host', 'open': ROOM.lan is not None, 'urls': ROOM.urls()}

    def do_GET(self):
        if not self._host_ok():
            return self.send_error(403)
        path = urlsplit(self.path).path
        if path == '/net/ws':
            return self._websocket()
        if path == '/net/info':
            return self._json(self._info())
        return super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path
        # ouvrir ou fermer le réseau : seulement depuis le jeu lancé sur cette machine
        if self.server.lan or not self._host_ok() or not self._same_origin() or path not in ('/net/open', '/net/close'):
            return self.send_error(403)
        if path == '/net/open':
            if not ROOM.open():
                return self.send_error(503)
        else:
            ROOM.close()
        return self._json(self._info())

    def send_head(self):
        if not self._host_ok():
            self.send_error(403)
            return None
        if self.server.lan:
            full = os.path.realpath(self.translate_path(self.path))
            parts = os.path.relpath(full, ROOT).split(os.sep)
            ok = parts in (['.'], ['index.html']) or (parts[0] in LAN_DIRS and not any(p.startswith('.') for p in parts))
            if not ok:
                self.send_error(404)
                return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def _websocket(self):
        key = self.headers.get('Sec-WebSocket-Key')
        if not key or not self._same_origin():
            return self.send_error(403)
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        self.wfile.write(f'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n'.encode())
        self.wfile.flush()
        self.close_connection = True
        peer = Peer(self.connection, host=not self.server.lan)
        if not ROOM.join(peer):
            return peer.send(struct.pack('>H', 1013), op=8)
        try:
            while True:
                frame = read_frame(self.rfile)
                if frame is None or frame[0] == 8:
                    break
                op, data = frame
                if op == 9:
                    peer.send(data, op=10)
                elif op == 1:
                    try:
                        msg = json.loads(data)
                    except ValueError:
                        break
                    ROOM.relay(peer, msg)
        except OSError:
            pass
        finally:
            ROOM.leave(peer)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    lan = False

    def handle_error(self, request, client_address):   # connexions coupées par le navigateur : sans importance
        pass


def free_port(preferred):
    for p in [preferred] + list(range(preferred + 1, preferred + 40)):
        with socket.socket() as s:
            if s.connect_ex(('127.0.0.1', p)) != 0:
                return p
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--no-browser', action='store_true')
    ap.add_argument('--query', default='')
    a = ap.parse_args()
    port = free_port(a.port)
    with Server(('127.0.0.1', port), Handler) as srv:
        url = f'http://localhost:{port}/{a.query}'
        print(f'BITUME est lancé sur {url}  (Ctrl+C pour arrêter)', flush=True)
        if not a.no_browser:
            threading.Timer(0.6, lambda: webbrowser.open(url)).start()
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
