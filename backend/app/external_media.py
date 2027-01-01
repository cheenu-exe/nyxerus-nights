"""Bounded HTTPS range streaming for administrator-provided, authorized video links.

No raw source is sent to a viewer. The outbound connection is pinned to a
validated public address, TLS still verifies the original hostname, and every
redirect is revalidated. Arbitrary direct/Nextcloud hosts are opt-in.
"""
import ipaddress
import re
import socket
import ssl
import urllib.parse as u
import http.client
from fastapi import HTTPException
from .config import settings

DRIVE_ID = re.compile(r"^[A-Za-z0-9_-]{10,200}$")
RANGE = re.compile(r"^bytes=(?:[0-9]{1,18}-[0-9]{0,18}|-[0-9]{1,18})$")
MAX_REDIRECTS = 5
BUILTINS = {"drive.google.com", "drive.usercontent.google.com", "www.dropbox.com", "dropbox.com", "dl.dropboxusercontent.com", "www.dropboxusercontent.com"}

def allowed(host):
    hosts = {x.strip().lower() for x in settings().external_media_hosts.split(",") if x.strip()}
    return host in BUILTINS or host in hosts or host.endswith(".googleusercontent.com") or host.endswith(".dropboxusercontent.com")

def check_url(url):
    try:
        p = u.urlsplit(url)
        host = (p.hostname or "").lower()
        if p.scheme != "https" or not host or p.username or p.password or p.port not in (None, 443) or not allowed(host):
            raise ValueError
        if len(url) > 4000 or any(ord(c) < 32 or ord(c) == 127 for c in url):
            raise ValueError
        if not re.fullmatch(r"[a-z0-9.-]+", host) or host.endswith("."):
            raise ValueError
        return p
    except (ValueError, UnicodeError):
        raise HTTPException(400, "Use an HTTPS video share from Drive or Dropbox, or an approved Nextcloud/direct-video hostname.")

def normalize(raw):
    p = check_url(raw.strip())
    host = p.hostname.lower()
    q = u.parse_qs(p.query)
    if host == "drive.google.com":
        match = re.search(r"/file/d/([A-Za-z0-9_-]+)", p.path)
        file_id = match.group(1) if match else q.get("id", [""])[0]
        if not DRIVE_ID.fullmatch(file_id):
            raise HTTPException(400, "Use a Google Drive file-share link.")
        params = {"id": file_id, "export":"download", "confirm":"t"}
        if q.get("resourcekey"): params["resourcekey"] = q["resourcekey"][0]
        return "https://drive.usercontent.google.com/download?" + u.urlencode(params), "drive"
    if host in {"dropbox.com","www.dropbox.com"}:
        q.pop("dl", None); q["raw"] = ["1"]
        return u.urlunsplit(("https",host,p.path,u.urlencode(q,doseq=True),"")), "dropbox"
    if host == "drive.usercontent.google.com" or host.endswith(".googleusercontent.com"):
        return u.urlunsplit(("https",host,p.path,p.query,"")), "drive"
    if host.endswith(".dropboxusercontent.com"):
        return u.urlunsplit(("https",host,p.path,p.query,"")), "dropbox"
    if re.search(r"/(?:index\.php/)?s/[A-Za-z0-9_-]+/?$",p.path):
        return u.urlunsplit(("https",host,p.path.rstrip("/")+"/download",p.query,"")), "nextcloud"
    return u.urlunsplit(("https",host,p.path,p.query,"")), "link"

def public_address(host):
    try:
        addresses = {row[4][0] for row in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)}
        if not addresses or any(not ipaddress.ip_address(addr).is_global or ipaddress.ip_address(addr).is_multicast or ipaddress.ip_address(addr).is_reserved for addr in addresses):
            raise ValueError
        # Pin the actual connection to this checked address (no DNS re-resolution).
        return sorted(addresses,key=lambda addr: (":" in addr,addr))[0]
    except (OSError, ValueError):
        raise HTTPException(400, "The media host does not resolve to an approved public address.")

class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, hostname, address):
        super().__init__(hostname, port=443, timeout=15, context=ssl.create_default_context())
        self.address = address
    def connect(self):
        raw = socket.create_connection((self.address,443),self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw,server_hostname=self.host)
        except BaseException:
            raw.close()
            raise

def open_range(url, byte_range, method="GET"):
    if not RANGE.fullmatch(byte_range):
        raise HTTPException(416, "Use one valid byte range.")
    current = url
    for _ in range(MAX_REDIRECTS+1):
        p=check_url(current); host=p.hostname.lower()
        conn=PinnedHTTPS(host, public_address(host))
        try:
            path=u.urlunsplit(("","",p.path or "/",p.query,""))
            conn.request(method,path,headers={"Range":byte_range,"Accept-Encoding":"identity","User-Agent":"Nyxerus-Nights/1.0","Accept":"video/*,application/octet-stream,*/*;q=0.1"})
            response=conn.getresponse()
            if response.status in (301,302,303,307,308):
                dest=response.getheader("Location")
                response.close(); conn.close()
                if not dest: raise HTTPException(502,"Media host returned an invalid redirect.")
                current=u.urljoin(current,dest);continue
            return conn,response
        except HTTPException:
            conn.close();raise
        except (OSError, http.client.HTTPException, ValueError):
            conn.close()
            raise HTTPException(502,"The media source could not be reached. Check its share permissions and try again.")
    raise HTTPException(502,"Too many media redirects.")

def container(data):
    if len(data)>=12 and data[4:8]==b"ftyp":
        return "video/quicktime" if data[8:12]==b"qt  " else "video/mp4"
    if data.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm" if b"webm" in data[:4096] else "video/x-matroska"
    if data.startswith(b"RIFF") and data[8:12]==b"AVI ": return "video/x-msvideo"
    raise HTTPException(422,"The link did not return a supported video file. Check the file's sharing permissions and format.")

def probe(raw):
    url,kind=normalize(raw)
    conn,response=open_range(url,"bytes=0-4095")
    try:
        if response.status!=206:
            raise HTTPException(422,"The share link must return seekable video bytes (HTTP 206), not an HTML preview or a download warning.")
        match=re.fullmatch(r"bytes 0-(\d+)/(\d+)",response.getheader("Content-Range",""))
        if not match or int(match.group(1))>4095 or int(match.group(2))<=0 or int(match.group(1))>=int(match.group(2)):
            raise HTTPException(422,"The source does not report a valid, seekable file size.")
        data=response.read(4096)
        mime=container(data)
        return {"url":url,"source_kind":kind,"mime_type":mime,"file_size":int(match.group(2))}
    finally:
        response.close();conn.close()

def stream_bytes(conn,response):
    try:
        while chunk:=response.read(256*1024):
            yield chunk
    finally:
        response.close();conn.close()
