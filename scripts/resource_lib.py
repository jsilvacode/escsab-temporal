#!/usr/bin/env python3
"""Shared helpers for the resource update, audit, and deployment pipelines."""

from __future__ import annotations

import hashlib
import json
import os
import re
import ssl
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from dataclasses import asdict, dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Iterable


PROJECT_ROOT = Path(__file__).resolve().parents[1]
PUBLIC_ROOT = PROJECT_ROOT / "public"
AUTOMATION_CONFIG = PROJECT_ROOT / "resource-automation.json"


def _default_catalog_path() -> Path:
    if not AUTOMATION_CONFIG.is_file():
        return PROJECT_ROOT / "src/data/quarters/2026-q3.json"
    try:
        config = json.loads(AUTOMATION_CONFIG.read_text(encoding="utf-8"))
        relative = Path(config["activeCatalog"])
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise RuntimeError(f"Configuración inválida: {AUTOMATION_CONFIG}") from exc
    if relative.is_absolute():
        raise RuntimeError("activeCatalog debe ser una ruta relativa al proyecto")
    resolved = (PROJECT_ROOT / relative).resolve()
    if PROJECT_ROOT.resolve() not in resolved.parents:
        raise RuntimeError("activeCatalog intenta salir del proyecto")
    return resolved


DEFAULT_CATALOG = _default_catalog_path()
DEFAULT_MANIFEST = PUBLIC_ROOT / "resource-manifest.json"
USER_AGENT = "EscuelaSabaticaResourceBot/1.0 (+https://escsab-temporall.vercel.app)"


@dataclass(frozen=True)
class Issue:
    level: str
    code: str
    message: str


@dataclass(frozen=True)
class RemoteMetadata:
    url: str
    content_type: str | None
    content_length: int | None
    etag: str | None
    last_modified: str | None
    filename: str | None = None


class ResourceError(RuntimeError):
    """Raised when a resource violates a pipeline safeguard."""


class _LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "a":
            return
        href = dict(attrs).get("href")
        if href:
            self.hrefs.append(href)


def load_catalog(path: Path = DEFAULT_CATALOG) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, path)
    except Exception:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass
        raise


def iter_resources(catalog: dict[str, Any]) -> Iterable[dict[str, Any]]:
    yield from catalog.get("resources", [])
    for lesson in catalog.get("lessons", []):
        yield from lesson.get("resources", [])
        for day in lesson.get("days", []):
            yield from day.get("resources", [])


def all_resources(catalog: dict[str, Any]) -> list[dict[str, Any]]:
    return list(iter_resources(catalog))


def sha256_path(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return f"sha256:{digest.hexdigest()}"


def sha256_bytes(payload: bytes) -> str:
    return f"sha256:{hashlib.sha256(payload).hexdigest()}"


def local_path_for_url(url: str) -> Path:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme or parsed.netloc or parsed.query or parsed.fragment:
        raise ResourceError(f"La URL local no es una ruta pública simple: {url}")
    candidate = (PUBLIC_ROOT / urllib.parse.unquote(parsed.path).lstrip("/")).resolve()
    public_root = PUBLIC_ROOT.resolve()
    if candidate != public_root and public_root not in candidate.parents:
        raise ResourceError(f"La URL intenta salir de public/: {url}")
    return candidate


def project_path(relative_path: str | Path) -> Path:
    """Resolve a configured project-relative path without allowing traversal."""

    relative = Path(relative_path)
    if relative.is_absolute():
        raise ResourceError(f"La ruta debe ser relativa al proyecto: {relative_path}")
    candidate = (PROJECT_ROOT / relative).resolve()
    project_root = PROJECT_ROOT.resolve()
    if candidate != project_root and project_root not in candidate.parents:
        raise ResourceError(f"La ruta intenta salir del proyecto: {relative_path}")
    return candidate


def canonical_url_for_resource(catalog: dict[str, Any], resource: dict[str, Any]) -> str:
    """Return the catalog-defined canonical URL for one local resource."""

    layout = catalog.get("resourceAutomation", {}).get("canonicalLayout", {})
    templates = layout.get("roleTemplates", {})
    role = resource.get("role")
    template = templates.get(role)
    if not template:
        raise ResourceError(f"No hay plantilla canónica para el rol {role!r} ({resource.get('id', '?')})")
    current_url = resource.get("url", "")
    filename = Path(urllib.parse.unquote(urllib.parse.urlparse(current_url).path)).name
    if not filename or filename in {".", ".."}:
        raise ResourceError(f"No se puede determinar el nombre de archivo de {resource.get('id', '?')}")
    values = {
        "quarterId": catalog.get("id"),
        "lesson": resource.get("lessonNumber"),
        "day": resource.get("dayId"),
        "filename": filename,
        "id": resource.get("id"),
    }
    try:
        url = template.format(**values)
    except (KeyError, TypeError, ValueError) as exc:
        raise ResourceError(f"No se pudo construir la ruta canónica de {resource.get('id', '?')}: {exc}") from exc
    local_path_for_url(url)
    return url


def validate_source_url(url: str, allowed_hosts: set[str]) -> None:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https":
        raise ResourceError(f"La fuente debe usar HTTPS: {url}")
    if parsed.hostname not in allowed_hosts:
        raise ResourceError(f"Host de fuente no autorizado: {parsed.hostname or '(vacío)'}")
    if parsed.username or parsed.password:
        raise ResourceError(f"No se permiten credenciales embebidas en la URL: {url}")


def extract_links(base_url: str, html: str) -> list[str]:
    parser = _LinkParser()
    parser.feed(html)
    return sorted({urllib.parse.urljoin(base_url, href) for href in parser.hrefs})


def fetch_html_links(
    url: str,
    *,
    allowed_hosts: set[str],
    max_bytes: int,
    timeout: float,
) -> list[str]:
    validate_source_url(url, allowed_hosts)
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
    )
    try:
        response = urllib.request.urlopen(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        raise ResourceError(f"Índice de recursos respondió HTTP {exc.code}: {url}") from exc
    except urllib.error.URLError as exc:
        raise ResourceError(f"No se pudo consultar el índice {url}: {exc.reason}") from exc

    with response:
        final_url = response.geturl()
        validate_source_url(final_url, allowed_hosts)
        content_type = response.headers.get("Content-Type", "")
        if "text/html" not in content_type.lower() and "application/xhtml+xml" not in content_type.lower():
            raise ResourceError(f"El índice no devolvió HTML ({content_type!r}): {final_url}")
        payload = response.read(max_bytes + 1)
        if len(payload) > max_bytes:
            raise ResourceError(f"El índice excede {max_bytes} bytes: {final_url}")
        encoding = response.headers.get_content_charset() or "utf-8"
    return extract_links(final_url, payload.decode(encoding, errors="replace"))


def validate_file(path: Path, resource_type: str, max_bytes: int | None = None) -> None:
    if not path.is_file():
        raise ResourceError(f"Archivo inexistente: {path}")
    size = path.stat().st_size
    if size == 0:
        raise ResourceError(f"Archivo vacío: {path}")
    if max_bytes is not None and size > max_bytes:
        raise ResourceError(f"Archivo excede el máximo de {max_bytes} bytes: {path}")

    suffix = path.suffix.lower()
    if resource_type == "attachment":
        if suffix != ".download":
            raise ResourceError(f"Un adjunto debe usar la extensión neutra .download: {path}")
    elif resource_type == "article":
        if suffix != ".html":
            raise ResourceError(f"Un artículo debe terminar en .html: {path}")
        if size < 128:
            raise ResourceError(f"HTML sospechosamente pequeño: {path}")
        sample = path.read_text(encoding="utf-8", errors="ignore").lower()
        if "<html" not in sample and "<!doctype html" not in sample:
            raise ResourceError(f"El archivo no parece HTML: {path}")
        if "404 not found" in sample or "access denied" in sample:
            raise ResourceError(f"El HTML parece una página de error: {path}")
        unsafe_patterns = {
            "script": r"<\s*script\b",
            "iframe": r"<\s*iframe\b",
            "evento inline": r"\son(?:error|load|click|mouseover|focus)\s*=",
            "URL javascript": r"javascript\s*:",
        }
        for label, pattern in unsafe_patterns.items():
            if re.search(pattern, sample, re.IGNORECASE):
                raise ResourceError(f"El HTML contiene {label} no permitido: {path}")
    elif resource_type == "ppt":
        if suffix != ".pptx":
            raise ResourceError(f"Una presentación debe terminar en .pptx: {path}")
        if size < 10_000:
            raise ResourceError(f"PPTX sospechosamente pequeño: {path}")
        try:
            with zipfile.ZipFile(path) as archive:
                names = set(archive.namelist())
                required = {"[Content_Types].xml", "ppt/presentation.xml"}
                if not required.issubset(names):
                    raise ResourceError(f"PPTX incompleto: {path}")
        except zipfile.BadZipFile as exc:
            raise ResourceError(f"El archivo no es un PPTX válido: {path}") from exc
    elif resource_type == "audio":
        if suffix != ".mp3":
            raise ResourceError(f"Un audio local debe terminar en .mp3: {path}")
        if size < 10_000:
            raise ResourceError(f"MP3 sospechosamente pequeño: {path}")
        with path.open("rb") as handle:
            header = handle.read(3)
        if header != b"ID3" and not (len(header) >= 2 and header[0] == 0xFF and header[1] & 0xE0 == 0xE0):
            raise ResourceError(f"El archivo no parece un MP3: {path}")


def _content_type_allowed(actual: str | None, allowed: list[str] | None) -> bool:
    if not allowed or not actual:
        return True
    normalized = actual.split(";", 1)[0].strip().lower()
    return normalized in {item.lower() for item in allowed}


def _urlopen_with_tls_fallback(
    request: urllib.request.Request,
    *,
    timeout: float,
    insecure_tls_hosts: set[str] | None,
) -> tuple[Any, bool]:
    try:
        return urllib.request.urlopen(request, timeout=timeout), False
    except urllib.error.URLError as exc:
        host = (urllib.parse.urlparse(request.full_url).hostname or "").lower()
        reason = exc.reason
        reason_text = str(reason)
        certificate_error = (
            isinstance(reason, ssl.SSLCertVerificationError)
            or "CERTIFICATE_VERIFY_FAILED" in reason_text
            or "certificate has expired" in reason_text.lower()
        )
        trusted_hosts = {item.lower() for item in (insecure_tls_hosts or set())}
        if not certificate_error or host not in trusted_hosts:
            raise
        context = ssl._create_unverified_context()
        return urllib.request.urlopen(
            request,
            timeout=timeout,
            context=context,
        ), True


def probe_url(
    url: str,
    *,
    allowed_hosts: set[str],
    allowed_content_types: list[str] | None,
    max_bytes: int,
    timeout: float,
    missing_ok: bool = False,
    insecure_tls_hosts: set[str] | None = None,
) -> RemoteMetadata | None:
    validate_source_url(url, allowed_hosts)
    headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    request = urllib.request.Request(url, headers=headers, method="HEAD")
    response = None
    insecure_tls = False
    try:
        response, insecure_tls = _urlopen_with_tls_fallback(
            request,
            timeout=timeout,
            insecure_tls_hosts=insecure_tls_hosts,
        )
    except urllib.error.HTTPError as exc:
        if missing_ok and exc.code in {403, 404, 410}:
            return None
        if exc.code not in {405, 501}:
            raise ResourceError(f"Fuente respondió HTTP {exc.code}: {url}") from exc
        range_request = urllib.request.Request(
            url,
            headers={**headers, "Range": "bytes=0-1023"},
            method="GET",
        )
        try:
            response, insecure_tls = _urlopen_with_tls_fallback(
                range_request,
                timeout=timeout,
                insecure_tls_hosts=insecure_tls_hosts,
            )
        except urllib.error.HTTPError as range_exc:
            if missing_ok and range_exc.code in {403, 404, 410}:
                return None
            raise ResourceError(f"No se pudo comprobar la fuente HTTP {range_exc.code}: {url}") from range_exc
    except urllib.error.URLError as exc:
        raise ResourceError(f"No se pudo conectar con la fuente {url}: {exc.reason}") from exc

    assert response is not None
    with response:
        final_url = response.geturl()
        validate_source_url(final_url, allowed_hosts)
        if insecure_tls:
            trusted_hosts = {
                item.lower() for item in (insecure_tls_hosts or set())
            }
            final_host = (urllib.parse.urlparse(final_url).hostname or "").lower()
            if final_host not in trusted_hosts:
                raise ResourceError(
                    f"La fuente con TLS tolerante redirigio a otro host: {final_url}"
                )
        content_type = response.headers.get("Content-Type")
        raw_length = response.headers.get("Content-Length")
        content_length = int(raw_length) if raw_length and raw_length.isdigit() else None
        if not _content_type_allowed(content_type, allowed_content_types):
            raise ResourceError(f"Content-Type inesperado {content_type!r}: {url}")
        if content_length is not None and content_length > max_bytes:
            raise ResourceError(f"La fuente excede {max_bytes} bytes: {url}")
        return RemoteMetadata(
            url=url,
            content_type=content_type,
            content_length=content_length,
            etag=response.headers.get("ETag"),
            last_modified=response.headers.get("Last-Modified"),
        )


def download_to(
    url: str,
    destination: Path,
    *,
    resource_type: str,
    allowed_hosts: set[str],
    allowed_content_types: list[str] | None,
    max_bytes: int,
    timeout: float,
) -> tuple[str, int, RemoteMetadata]:
    validate_source_url(url, allowed_hosts)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    try:
        response = urllib.request.urlopen(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        raise ResourceError(f"Descarga respondió HTTP {exc.code}: {url}") from exc
    except urllib.error.URLError as exc:
        raise ResourceError(f"No se pudo descargar {url}: {exc.reason}") from exc

    digest = hashlib.sha256()
    total = 0
    destination.parent.mkdir(parents=True, exist_ok=True)
    with response, destination.open("wb") as handle:
        validate_source_url(response.geturl(), allowed_hosts)
        content_type = response.headers.get("Content-Type")
        if not _content_type_allowed(content_type, allowed_content_types):
            raise ResourceError(f"Content-Type inesperado {content_type!r}: {url}")
        for chunk in iter(lambda: response.read(1024 * 1024), b""):
            total += len(chunk)
            if total > max_bytes:
                raise ResourceError(f"Descarga excede {max_bytes} bytes: {url}")
            digest.update(chunk)
            handle.write(chunk)
        handle.flush()
        os.fsync(handle.fileno())
        metadata = RemoteMetadata(
            url=url,
            content_type=content_type,
            content_length=total,
            etag=response.headers.get("ETag"),
            last_modified=response.headers.get("Last-Modified"),
            filename=response.headers.get_filename(),
        )
    validate_file(destination, resource_type, max_bytes)
    return f"sha256:{digest.hexdigest()}", total, metadata


def fetch_text(
    url: str,
    *,
    allowed_hosts: set[str],
    allowed_content_types: list[str] | None,
    max_bytes: int,
    timeout: float,
) -> tuple[str, str, int, RemoteMetadata]:
    """Download a small UTF-8 source without persisting it outside staging."""

    validate_source_url(url, allowed_hosts)
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "text/plain,text/markdown;q=0.9,*/*;q=0.1"},
    )
    try:
        response = urllib.request.urlopen(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        raise ResourceError(f"Fuente de texto respondió HTTP {exc.code}: {url}") from exc
    except urllib.error.URLError as exc:
        raise ResourceError(f"No se pudo descargar la fuente de texto {url}: {exc.reason}") from exc

    with response:
        final_url = response.geturl()
        validate_source_url(final_url, allowed_hosts)
        content_type = response.headers.get("Content-Type")
        if not _content_type_allowed(content_type, allowed_content_types):
            raise ResourceError(f"Content-Type inesperado {content_type!r}: {url}")
        payload = response.read(max_bytes + 1)
        if len(payload) > max_bytes:
            raise ResourceError(f"La fuente de texto excede {max_bytes} bytes: {url}")
        metadata = RemoteMetadata(
            url=url,
            content_type=content_type,
            content_length=len(payload),
            etag=response.headers.get("ETag"),
            last_modified=response.headers.get("Last-Modified"),
        )
    if len(payload) < 128:
        raise ResourceError(f"La fuente de texto es sospechosamente pequeña: {url}")
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ResourceError(f"La fuente de texto no es UTF-8: {url}") from exc
    if "\x00" in text:
        raise ResourceError(f"La fuente de texto contiene bytes nulos: {url}")
    return text, sha256_bytes(payload), len(payload), metadata


def refresh_local_metadata(catalog: dict[str, Any]) -> list[str]:
    changes: list[str] = []
    for resource in iter_resources(catalog):
        if resource.get("storage") != "local":
            continue
        path = local_path_for_url(resource["url"])
        if not path.exists():
            continue
        checksum = sha256_path(path)
        size = path.stat().st_size
        if resource.get("checksum") != checksum:
            resource["checksum"] = checksum
            changes.append(f"checksum:{resource['id']}")
        if resource.get("sizeBytes") != size:
            resource["sizeBytes"] = size
            changes.append(f"size:{resource['id']}")
    return changes


def first_friday_invitation(markdown: str) -> str | None:
    """Return the first complete content block used as the Friday modal trigger."""

    for raw_line in markdown.splitlines():
        line = raw_line.strip()
        if not line or line == "---" or line.startswith("#"):
            continue
        if line.startswith("`") and line.endswith("`"):
            line = line[1:-1].strip()
        line = re.sub(r"(?<!\\)[*_]", "", line).strip()
        return line or None
    return None


def valid_placements(placements: Any, lessons: dict[int, dict[str, Any]]) -> bool:
    if not isinstance(placements, list) or len(placements) > 32:
        return False
    seen = set()
    for place in placements:
        if not isinstance(place, dict) or place.get("surface") not in ("library", "study"):
            return False
        surface = place["surface"]
        lesson = place.get("lessonNumber")
        day = place.get("dayId")
        if lesson is not None and (type(lesson) is not int or lesson not in lessons or surface == "library"):
            return False
        if day is not None and (lesson is None or not isinstance(day, str)
                                or not any(item.get("id") == day for item in lessons[lesson].get("days", []))):
            return False
        widget = place.get("widgetId")
        if widget is not None and (surface != "study" or not isinstance(widget, str)
                                   or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", widget)):
            return False
        key = (surface, lesson, day, widget)
        if key in seen:
            return False
        seen.add(key)
    return True


def audit_catalog(catalog: dict[str, Any]) -> list[Issue]:
    issues: list[Issue] = []
    resources = all_resources(catalog)
    automation = catalog.get("resourceAutomation", {})
    allowed_hosts = set(automation.get("allowedSourceHosts", []))
    resource_root = PUBLIC_ROOT / "recursos" / catalog.get("id", "")

    seen_ids: set[str] = set()
    seen_urls: set[str] = set()
    book_slots: set[int | None] = set()
    catalog_local_paths: set[Path] = set()
    lessons = {lesson.get("number"): lesson for lesson in catalog.get("lessons", [])}

    for resource in resources:
        resource_id = resource.get("id", "")
        url = resource.get("url", "")
        if not resource_id:
            issues.append(Issue("error", "missing-id", "Hay un recurso sin id"))
        elif resource_id in seen_ids:
            issues.append(Issue("error", "duplicate-id", f"ID duplicado: {resource_id}"))
        seen_ids.add(resource_id)

        if not url or url == "#":
            issues.append(Issue("error", "placeholder-url", f"URL inválida en {resource_id}: {url!r}"))
        elif url in seen_urls:
            issues.append(Issue("error", "duplicate-url", f"URL duplicada: {url}"))
        seen_urls.add(url)

        role = resource.get("role")
        if not role:
            issues.append(Issue("error", "missing-role", f"Recurso sin role: {resource_id}"))
        if role in {"friday-reading", "teacher-reading", "weekly-presentation", "weekly-attachment", "daily-audio"}:
            lesson_number = resource.get("lessonNumber")
            if lesson_number not in lessons:
                issues.append(Issue("error", "invalid-lesson", f"Lección inválida en {resource_id}"))
        if role == "daily-audio" and not resource.get("dayId"):
            issues.append(Issue("error", "missing-day", f"Audio sin dayId: {resource_id}"))
        if role == "complementary-book-reading":
            lesson_number = resource.get("lessonNumber")
            if lesson_number is not None and (type(lesson_number) is not int or lesson_number not in lessons):
                issues.append(Issue("error", "invalid-lesson", f"Lección inválida en {resource_id}"))
            elif lesson_number in book_slots:
                issues.append(Issue("error", "duplicate-book-entry", f"Entrada repetida en {resource_id}"))
            else:
                book_slots.add(lesson_number)
            if resource.get("type") == "pdf" and (
                resource.get("storage") != "external"
                or not re.fullmatch(r"https://drive\.google\.com/file/d/[A-Za-z0-9_-]+/view", url)
            ):
                issues.append(Issue("error", "invalid-book-pdf", f"PDF del libro inválido en {resource_id}"))

        if "placements" in resource and not valid_placements(resource["placements"], lessons):
            issues.append(Issue("error", "invalid-placements", f"Ubicaciones inválidas en {resource_id}"))
        storage = resource.get("storage")
        if resource.get("type") == "attachment" and (storage != "local" or role not in {"general-attachment", "weekly-attachment"}):
            issues.append(Issue("error", "invalid-attachment", f"El adjunto debe ser una descarga local: {resource_id}"))
        source = resource.get("source", {})
        source_kind = source.get("kind")
        if source_kind not in {"manual", "url"}:
            issues.append(Issue("error", "invalid-source-kind", f"source.kind inválido en {resource_id}"))
        if source_kind == "url":
            try:
                validate_source_url(source.get("url", ""), allowed_hosts)
            except ResourceError as exc:
                issues.append(Issue("error", "invalid-source", f"{resource_id}: {exc}"))
        if role == "teacher-reading" and source_kind == "url":
            current_source_checksum = source.get("currentChecksum", "")
            translation = resource.get("translation", {})
            translated_source_checksum = translation.get("sourceChecksum", "")
            checksum_pattern = r"sha256:[0-9a-f]{64}"
            if not re.fullmatch(checksum_pattern, current_source_checksum):
                issues.append(
                    Issue("error", "teacher-source-checksum", f"Checksum de fuente inválido: {resource_id}")
                )
            if not re.fullmatch(checksum_pattern, translated_source_checksum):
                issues.append(
                    Issue("error", "teacher-translation-checksum", f"Traducción sin checksum fuente: {resource_id}")
                )
            review_status = translation.get("reviewStatus")
            allowed_statuses = {"reviewed-existing", "pending-review", "reviewed", "source-changed"}
            if review_status not in allowed_statuses:
                issues.append(
                    Issue("error", "teacher-review-status", f"Estado de revisión inválido: {resource_id}")
                )
            if current_source_checksum != translated_source_checksum and review_status != "source-changed":
                issues.append(
                    Issue(
                        "error",
                        "teacher-source-drift",
                        f"La traducción no corresponde a la fuente vigente: {resource_id}",
                    )
                )
        if storage == "local":
            try:
                path = local_path_for_url(url)
                canonical_layout = automation.get("canonicalLayout")
                if canonical_layout and url != canonical_url_for_resource(catalog, resource):
                    issues.append(Issue("error", "noncanonical-url", f"Ruta no canónica en {resource_id}: {url}"))
                catalog_local_paths.add(path)
                if resource_root.resolve() not in path.parents:
                    issues.append(Issue("error", "outside-quarter", f"Archivo fuera del trimestre: {url}"))
                max_bytes = source.get("maxBytes") or automation.get("maxDownloadBytes")
                validate_file(path, resource.get("type", ""), max_bytes)
                checksum = sha256_path(path)
                size = path.stat().st_size
                if resource.get("checksum") != checksum:
                    issues.append(Issue("error", "checksum-mismatch", f"Checksum desactualizado: {resource_id}"))
                if resource.get("sizeBytes") != size:
                    issues.append(Issue("error", "size-mismatch", f"Tamaño desactualizado: {resource_id}"))
            except ResourceError as exc:
                issues.append(Issue("error", "invalid-local-file", f"{resource_id}: {exc}"))
        elif storage == "external":
            if not resource.get("external"):
                issues.append(Issue("error", "external-flag", f"Falta external=true: {resource_id}"))
            if source_kind != "url":
                issues.append(Issue("error", "external-source", f"Fuente externa sin URL en {resource_id}"))
            elif source.get("url") != url:
                issues.append(Issue("error", "external-url-drift", f"URL externa no coincide con su fuente: {resource_id}"))
        else:
            issues.append(Issue("error", "invalid-storage", f"storage inválido en {resource_id}: {storage!r}"))

    if resource_root.is_dir():
        physical_files = {
            path.resolve()
            for path in resource_root.rglob("*")
            if path.is_file() and path.name != ".DS_Store"
        }
        for orphan in sorted(physical_files - catalog_local_paths):
            issues.append(Issue("error", "orphan-file", f"Archivo no catalogado: {orphan.relative_to(PROJECT_ROOT)}"))

    friday_resources: dict[int, dict[str, Any]] = {}
    for resource in resources:
        if resource.get("role") != "friday-reading":
            continue
        lesson_number = resource.get("lessonNumber")
        if lesson_number in friday_resources:
            issues.append(Issue("error", "duplicate-friday-reading", f"Más de una lectura de viernes: lección {lesson_number}"))
        else:
            friday_resources[lesson_number] = resource
    for lesson_number, lesson in lessons.items():
        friday_resource = friday_resources.get(lesson_number)
        if friday_resource is None:
            issues.append(Issue("warning", "friday-reading-unavailable", f"Sin lectura complementaria: lección {lesson_number}"))
            continue
        friday_day = next((day for day in lesson.get("days", []) if day.get("id") == "viernes"), None)
        if friday_day is None:
            issues.append(Issue("error", "friday-day-missing", f"No existe el viernes de la lección {lesson_number}"))
            continue
        invitation = first_friday_invitation(friday_day.get("contentMarkdown", ""))
        if not invitation or not re.match(r"^Lee\b", invitation, re.IGNORECASE):
            issues.append(
                Issue(
                    "error",
                    "friday-invitation-missing",
                    f"La primera frase del viernes no invita a leer: lección {lesson_number}",
                )
            )
        elif invitation[-1] not in ".!?’\”\"":
            issues.append(
                Issue(
                    "error",
                    "friday-invitation-incomplete",
                    f"La invitación del viernes no parece una frase completa: lección {lesson_number}",
                )
            )

    audio_by_slot = {
        (resource.get("lessonNumber"), resource.get("dayId")): resource
        for resource in resources
        if resource.get("role") == "daily-audio"
    }
    for lesson in catalog.get("lessons", []):
        for day in lesson.get("days", []):
            audio = day.get("audio")
            registered = audio_by_slot.get((lesson.get("number"), day.get("id")))
            if audio and (not registered or registered.get("url") != audio.get("url")):
                issues.append(
                    Issue(
                        "error",
                        "audio-catalog-drift",
                        f"Audio diario no coincide con catálogo: lección {lesson.get('number')} {day.get('id')}",
                    )
                )
            if registered and (not audio or audio.get("url") != registered.get("url")):
                issues.append(
                    Issue(
                        "error",
                        "audio-day-drift",
                        f"Catálogo de audio no coincide con el día: {registered.get('id')}",
                    )
                )
    return issues


def manifest_payload(catalog: dict[str, Any]) -> dict[str, Any]:
    resources = sorted(all_resources(catalog), key=lambda item: item["id"])
    canonical = json.dumps(
        {"quarterId": catalog.get("id"), "resources": resources},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return {
        "schemaVersion": 1,
        "quarterId": catalog.get("id"),
        "catalogChecksum": f"sha256:{hashlib.sha256(canonical).hexdigest()}",
        "resourceCount": len(resources),
        "localResourceCount": sum(resource.get("storage") == "local" for resource in resources),
        "resources": [
            {
                key: resource[key]
                for key in ("id", "type", "role", "lessonNumber", "dayId", "url", "storage", "checksum", "sizeBytes")
                if key in resource
            }
            for resource in resources
        ],
    }


def write_manifest(catalog: dict[str, Any], output: Path = DEFAULT_MANIFEST) -> dict[str, Any]:
    payload = manifest_payload(catalog)
    atomic_write_json(output, payload)
    return payload


def metadata_to_source(source: dict[str, Any], metadata: RemoteMetadata) -> bool:
    changed = False
    for key, value in (("etag", metadata.etag), ("lastModified", metadata.last_modified)):
        if value and source.get(key) != value:
            source[key] = value
            changed = True
    return changed


def issue_dicts(issues: Iterable[Issue]) -> list[dict[str, str]]:
    return [asdict(issue) for issue in issues]
