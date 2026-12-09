"""GitHub Repository Intelligence Backend.

Single-file Python backend for validating GitHub repositories, cloning them
safely, extracting Git history and commit diffs, building React Flow-compatible
commit and Python AST dependency graphs, searching repository evidence, and
answering questions via the Google Gen AI SDK (Gemini Flash).

Part of RepoLens (Team Scubatronics). Credentials are loaded from ``keys.env``
next to this file via ``python-dotenv``. Run: ``python backend.py``
"""

from __future__ import annotations

import ast
import base64
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

import git
import requests
from dotenv import load_dotenv
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types

# ---------------------------------------------------------------------------
# Paths, Configuration & Credential Loading
# ---------------------------------------------------------------------------

PROJECT_DIR: Path = Path(__file__).resolve().parent
KEYS_ENV_PATH: Path = PROJECT_DIR / "keys.env"
DEFAULT_WORKSPACE_DIR: Path = PROJECT_DIR / "repo_workspaces"

HTTP_TIMEOUT_SECONDS: int = 15
MAX_REPO_SIZE_KB: int = int(os.getenv("MAX_REPO_SIZE_KB", "512000"))  # 500 MB
MAX_COMMITS: int = int(os.getenv("MAX_COMMITS", "1000"))
MAX_BRANCHES: int = int(os.getenv("MAX_BRANCHES", "50"))
MAX_DIFF_CHARS: int = int(os.getenv("MAX_DIFF_CHARS", "12000"))
MAX_FILE_CHARS: int = int(os.getenv("MAX_FILE_CHARS", "15000"))
MAX_FILES_ANALYZED: int = int(os.getenv("MAX_FILES_ANALYZED", "1000"))
MAX_SEARCH_FILE_BYTES: int = 250_000

IGNORED_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        "__pycache__",
        ".venv",
        "venv",
        "env",
        "node_modules",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
        "dist",
        "build",
        ".tox",
        ".eggs",
        ".idea",
        ".vscode",
    }
)

IGNORED_LOCKFILES: frozenset[str] = frozenset(
    {
        "uv.lock",
        "package-lock.json",
        "yarn.lock",
        "pnpm-lock.yaml",
        "poetry.lock",
        "pipfile.lock",
        "cargo.lock",
    }
)

LANGUAGE_BY_EXTENSION: dict[str, str] = {
    ".py": "Python",
    ".js": "JavaScript",
    ".jsx": "JavaScript (JSX)",
    ".mjs": "JavaScript",
    ".cjs": "JavaScript",
    ".ts": "TypeScript",
    ".tsx": "TypeScript (TSX)",
    ".mts": "TypeScript",
    ".cts": "TypeScript",
    ".java": "Java",
    ".go": "Go",
    ".rs": "Rust",
    ".c": "C",
    ".cpp": "C++",
    ".cc": "C++",
    ".h": "C/C++ Header",
    ".cs": "C#",
    ".rb": "Ruby",
    ".php": "PHP",
    ".swift": "Swift",
    ".kt": "Kotlin",
    ".scala": "Scala",
}

JS_TS_EXTENSIONS: frozenset[str] = frozenset(
    {".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"}
)

SUPPORTED_DEP_LANGUAGES: frozenset[str] = frozenset(
    {"Python", "JavaScript", "JavaScript (JSX)", "TypeScript", "TypeScript (TSX)"}
)

NODE_BUILTIN_MODULES: frozenset[str] = frozenset(
    {
        "assert",
        "async_hooks",
        "buffer",
        "child_process",
        "cluster",
        "console",
        "constants",
        "crypto",
        "dgram",
        "diagnostics_channel",
        "dns",
        "domain",
        "events",
        "fs",
        "http",
        "http2",
        "https",
        "inspector",
        "module",
        "net",
        "os",
        "path",
        "perf_hooks",
        "process",
        "punycode",
        "querystring",
        "readline",
        "repl",
        "stream",
        "string_decoder",
        "sys",
        "timers",
        "tls",
        "trace_events",
        "tty",
        "url",
        "util",
        "v8",
        "vm",
        "wasi",
        "worker_threads",
        "zlib",
    }
)

GEMINI_SYSTEM_INSTRUCTION: str = (
    "You are an expert software repository analysis assistant.\n\n"
    "Answer using ONLY the repository evidence supplied in the context.\n\n"
    "Explain technical changes in simple language.\n\n"
    "When discussing commits, include their SHA and affected filenames.\n\n"
    "Distinguish verified facts from interpretations.\n\n"
    "Never invent repository history, dependencies, source code or functionality.\n\n"
    "If evidence is insufficient, explicitly say so.\n\n"
    "Do not pretend to have accessed files or commits that were not supplied."
)

GITHUB_OWNER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")
GITHUB_REPO_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
SHA_TOKEN_RE = re.compile(r"\b[0-9a-fA-F]{6,40}\b")
IDENTIFIER_RE = re.compile(r"`([A-Za-z_][A-Za-z0-9_./-]*)`|\b([a-z]+_[a-z0-9_]+)\b")

STOPWORDS: frozenset[str] = frozenset(
    {
        "the",
        "a",
        "an",
        "is",
        "are",
        "was",
        "were",
        "what",
        "which",
        "when",
        "where",
        "who",
        "why",
        "how",
        "does",
        "do",
        "did",
        "this",
        "that",
        "these",
        "those",
        "in",
        "on",
        "at",
        "to",
        "for",
        "of",
        "and",
        "or",
        "with",
        "by",
        "from",
        "about",
        "explain",
        "tell",
        "me",
        "show",
        "describe",
        "repo",
        "repository",
        "project",
        "code",
        "commit",
        "commits",
        "file",
        "files",
        "module",
        "feature",
        "function",
        "introduced",
        "added",
        "changed",
        "modified",
        "compare",
        "between",
        "latest",
        "recent",
        "changes",
        "evolved",
        "history",
        "depends",
        "dependency",
        "dependencies",
    }
)


def load_credentials() -> dict[str, Any]:
    """Load credentials from ``keys.env`` (next to this file) using ``python-dotenv``.

    Never prints or exposes credential values. Returns status metadata only.
    """
    exists = KEYS_ENV_PATH.is_file()
    if exists:
        load_dotenv(dotenv_path=KEYS_ENV_PATH, override=False)

    return {
        "keys_env_path": str(KEYS_ENV_PATH),
        "keys_env_exists": exists,
        "has_github_token": bool(os.getenv("GITHUB_TOKEN", "").strip()),
        "has_gemini_api_key": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "has_gemini_model": bool(os.getenv("GEMINI_MODEL", "").strip()),
    }


def format_missing_keys_instructions() -> str:
    """Return user-friendly setup instructions when ``keys.env`` is missing."""
    return (
        f"Credentials file not found at: {KEYS_ENV_PATH}\n"
        "Please create a file named 'keys.env' in the same folder as backend.py "
        "with the following variables:\n\n"
        "GITHUB_TOKEN=your_github_pat\n"
        "GEMINI_API_KEY=your_gemini_api_key\n"
        "GEMINI_MODEL=your_available_gemini_flash_model\n\n"
        "Note: GITHUB_TOKEN is optional for public repositories, while "
        "GEMINI_API_KEY and GEMINI_MODEL are required for AI explanations and chat."
    )


def _get_workspace_dir() -> Path:
    """Return the folder for cloned repositories (``repo_workspaces`` next to this file).

    Set ``REPO_WORKSPACE_DIR`` to use another folder inside your home directory.
    """
    raw = os.getenv("REPO_WORKSPACE_DIR", "").strip()
    if raw:
        candidate = Path(raw).expanduser().resolve()
        if candidate.is_relative_to(Path.home().resolve()):
            candidate.mkdir(parents=True, exist_ok=True)
            return candidate
    DEFAULT_WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    return DEFAULT_WORKSPACE_DIR


def _get_repo_analysis_dir(repo_root: Path) -> Path:
    """Return (and create) the analysis workspace directory for a repository."""
    resolved_root = repo_root.resolve()
    analysis_dir = (resolved_root.parent / f"{resolved_root.name}_analysis").resolve()
    analysis_dir.mkdir(parents=True, exist_ok=True)
    return analysis_dir


def _redact_secrets(text: str) -> str:
    """Scrub tokens, API keys, and auth headers from any text or error message."""
    if not text:
        return text
    sanitized = str(text)
    for env_name in ("GITHUB_TOKEN", "GEMINI_API_KEY"):
        secret = os.getenv(env_name, "").strip()
        if secret:
            sanitized = sanitized.replace(secret, "[REDACTED]")
            b64_basic = base64.b64encode(f"x-access-token:{secret}".encode("utf-8")).decode("ascii")
            sanitized = sanitized.replace(b64_basic, "[REDACTED]")
    sanitized = re.sub(r"https://[^@\s/]+@github\.com", "https://[REDACTED]@github.com", sanitized)
    sanitized = re.sub(
        r"(AUTHORIZATION:\s*(?:basic|bearer)\s+)[^\s\"']+",
        r"\1[REDACTED]",
        sanitized,
        flags=re.IGNORECASE,
    )
    return sanitized


# Load keys on module import without exposing values
load_credentials()

# ---------------------------------------------------------------------------
# Active Session State (enables both single-arg calls and FastAPI state reuse)
# ---------------------------------------------------------------------------

_ACTIVE_STATE: dict[str, Any] = {
    "url": None,
    "owner": None,
    "repo_name": None,
    "local_path": None,
    "analysis_dir": None,
    "metadata": None,
    "history": None,
    "commit_graph": None,
    "dependency_graph": None,
    "overview": None,
    "graph_images": {},
    "chat_history": [],
    "last_referenced_sha": None,
    "last_referenced_file": None,
}


def get_analysis_snapshot() -> dict[str, Any]:
    """Return a JSON-serializable snapshot of all active repository outputs."""
    return {
        "url": _ACTIVE_STATE["url"],
        "owner": _ACTIVE_STATE["owner"],
        "repo_name": _ACTIVE_STATE["repo_name"],
        "local_path": _ACTIVE_STATE["local_path"],
        "analysis_dir": _ACTIVE_STATE["analysis_dir"],
        "metadata": _ACTIVE_STATE["metadata"],
        "overview": _ACTIVE_STATE["overview"],
        "history": _ACTIVE_STATE["history"],
        "commit_graph": _ACTIVE_STATE["commit_graph"],
        "dependency_graph": _ACTIVE_STATE["dependency_graph"],
        "graph_images": _ACTIVE_STATE["graph_images"],
    }


def _resolve_repo_object(repo: Any = None) -> git.Repo:
    """Resolve a ``git.Repo`` instance from a Repo, path, clone dict, or active state."""
    if isinstance(repo, git.Repo):
        return repo
    if isinstance(repo, dict) and repo.get("local_path"):
        return git.Repo(str(repo["local_path"]))
    if isinstance(repo, (str, Path)):
        return git.Repo(str(repo))
    if repo is None and _ACTIVE_STATE.get("local_path"):
        return git.Repo(str(_ACTIVE_STATE["local_path"]))
    raise ValueError(
        "No active repository is loaded. Clone or pass a repository path/Repo first."
    )


def _resolve_safe_repo_path(repo_root: Path, rel_path: str) -> tuple[Optional[Path], str, Optional[str]]:
    """Validate and normalize a repository-relative path, preventing path traversal."""
    if not isinstance(rel_path, str) or not rel_path.strip():
        return None, "", "File path must be a non-empty string."
    if "\x00" in rel_path:
        return None, "", "Invalid null byte in file path."

    normalized_slashes = rel_path.strip().replace("\\", "/")
    if normalized_slashes.startswith("/") or re.match(r"^[A-Za-z]:", normalized_slashes):
        return None, "", "Absolute paths are not allowed; provide a repository-relative path."

    parts = [p for p in normalized_slashes.split("/") if p and p != "."]
    if not parts or any(p == ".." for p in parts):
        return None, "", "Path traversal ('..') is not permitted."

    clean_rel = "/".join(parts)
    root_resolved = repo_root.resolve()
    target_resolved = (root_resolved / clean_rel).resolve()
    if not target_resolved.is_relative_to(root_resolved):
        return None, "", "Resolved path escapes the repository root."

    return target_resolved, clean_rel, None


def _is_repo_empty(repo: git.Repo) -> bool:
    """Return True if the repository has no commits yet."""
    try:
        if repo.head.is_valid():
            return False
    except Exception:
        pass
    return len(repo.references) == 0


# ---------------------------------------------------------------------------
# 4. GitHub Repository Validation
# ---------------------------------------------------------------------------


def _parse_github_url(url: str) -> tuple[Optional[str], Optional[str], Optional[str], Optional[str]]:
    """Parse and validate GitHub repository URL syntax.

    Returns ``(owner, repo_name, normalized_url, error_message)``.
    """
    if not isinstance(url, str) or not url.strip():
        return None, None, None, "Repository URL cannot be empty."

    raw = url.strip()
    if not re.match(r"^https?://", raw, flags=re.IGNORECASE):
        return None, None, None, "URL must start with https://github.com/ (or http://github.com/)."

    parsed = urlparse(raw)
    host = (parsed.netloc or "").lower()
    if "@" in host or ":" in host:
        return None, None, None, "URL must not include credentials or custom ports."
    if host not in {"github.com", "www.github.com"}:
        return None, None, None, f"Domain must be github.com (got '{host or 'unknown'}')."

    path_parts = [part for part in parsed.path.strip("/").split("/") if part]
    if len(path_parts) != 2:
        return (
            None,
            None,
            None,
            "URL must point directly to a repository: https://github.com/<owner>/<repository>",
        )

    owner, repo_name = path_parts
    if repo_name.endswith(".git"):
        repo_name = repo_name[:-4]

    if not GITHUB_OWNER_RE.match(owner):
        return None, None, None, f"Invalid GitHub owner name: '{owner}'."
    if not GITHUB_REPO_RE.match(repo_name) or repo_name in {".", ".."}:
        return None, None, None, f"Invalid GitHub repository name: '{repo_name}'."

    normalized_url = f"https://github.com/{owner}/{repo_name}"
    return owner, repo_name, normalized_url, None


def _extract_rate_limit(headers: Any) -> dict[str, Any]:
    """Extract GitHub API rate-limit headers cleanly."""
    return {
        "limit": headers.get("X-RateLimit-Limit"),
        "remaining": headers.get("X-RateLimit-Remaining"),
        "reset": headers.get("X-RateLimit-Reset"),
    }


def validate_github_repo(url: str) -> dict[str, Any]:
    """Validate GitHub repository URL format and verify accessibility via GitHub REST API."""
    load_credentials()
    owner, repo_name, normalized_url, parse_error = _parse_github_url(url)
    if parse_error or not owner or not repo_name:
        return {
            "valid": False,
            "url": url,
            "normalized_url": normalized_url,
            "owner": owner,
            "repo": repo_name,
            "error": parse_error or "Invalid GitHub URL.",
            "status_code": None,
            "is_private": None,
            "metadata": None,
            "rate_limit": None,
        }

    api_url = f"https://api.github.com/repos/{owner}/{repo_name}"
    base_headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "GitHub-Repo-Intelligence-Backend/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
    }

    token = os.getenv("GITHUB_TOKEN", "").strip()
    headers = dict(base_headers)
    if token:
        headers["Authorization"] = f"Bearer {token}"

    try:
        response = requests.get(api_url, headers=headers, timeout=HTTP_TIMEOUT_SECONDS)
        # If configured PAT is invalid/expired, test public access without token
        if response.status_code == 401 and token:
            fallback = requests.get(api_url, headers=base_headers, timeout=HTTP_TIMEOUT_SECONDS)
            if fallback.status_code == 200:
                response = fallback
            else:
                return {
                    "valid": False,
                    "url": url,
                    "normalized_url": normalized_url,
                    "owner": owner,
                    "repo": repo_name,
                    "error": (
                        "GitHub authentication failed (401). Check GITHUB_TOKEN in keys.env "
                        "or verify access permissions."
                    ),
                    "status_code": 401,
                    "is_private": None,
                    "metadata": None,
                    "rate_limit": _extract_rate_limit(response.headers),
                }
    except requests.Timeout:
        return {
            "valid": False,
            "url": url,
            "normalized_url": normalized_url,
            "owner": owner,
            "repo": repo_name,
            "error": f"Request to GitHub API timed out after {HTTP_TIMEOUT_SECONDS} seconds.",
            "status_code": None,
            "is_private": None,
            "metadata": None,
            "rate_limit": None,
        }
    except requests.ConnectionError:
        return {
            "valid": False,
            "url": url,
            "normalized_url": normalized_url,
            "owner": owner,
            "repo": repo_name,
            "error": "Network error: unable to connect to api.github.com.",
            "status_code": None,
            "is_private": None,
            "metadata": None,
            "rate_limit": None,
        }
    except requests.RequestException as exc:
        return {
            "valid": False,
            "url": url,
            "normalized_url": normalized_url,
            "owner": owner,
            "repo": repo_name,
            "error": f"HTTP request error: {_redact_secrets(str(exc))}",
            "status_code": None,
            "is_private": None,
            "metadata": None,
            "rate_limit": None,
        }

    rate_limit = _extract_rate_limit(response.headers)

    if response.status_code == 200:
        data = response.json()
        actual_owner = data.get("owner", {}).get("login", owner)
        actual_repo = data.get("name", repo_name)
        metadata = {
            "full_name": data.get("full_name"),
            "owner": actual_owner,
            "name": actual_repo,
            "description": data.get("description"),
            "default_branch": data.get("default_branch"),
            "private": bool(data.get("private", False)),
            "size_kb": int(data.get("size", 0)),
            "stargazers_count": int(data.get("stargazers_count", 0)),
            "forks_count": int(data.get("forks_count", 0)),
            "open_issues_count": int(data.get("open_issues_count", 0)),
            "language": data.get("language"),
            "topics": data.get("topics", []),
            "html_url": data.get("html_url"),
            "clone_url": data.get("clone_url"),
            "created_at": data.get("created_at"),
            "updated_at": data.get("updated_at"),
            "pushed_at": data.get("pushed_at"),
        }
        return {
            "valid": True,
            "url": url,
            "normalized_url": f"https://github.com/{actual_owner}/{actual_repo}",
            "owner": actual_owner,
            "repo": actual_repo,
            "error": None,
            "status_code": 200,
            "is_private": metadata["private"],
            "metadata": metadata,
            "rate_limit": rate_limit,
        }

    if response.status_code == 404:
        msg = (
            "Repository not found (404). It may not exist, or it may be private "
            "and require a valid GITHUB_TOKEN with repo access."
        )
    elif response.status_code in (403, 429):
        if rate_limit.get("remaining") == "0" or response.status_code == 429:
            msg = (
                "GitHub API rate limit exceeded. Configure a GITHUB_TOKEN in keys.env "
                "for higher rate limits or wait until reset."
            )
        else:
            msg = "Access forbidden by GitHub API (403). Check token permissions."
    elif response.status_code == 401:
        msg = "Unauthorized (401). Please provide a valid GITHUB_TOKEN in keys.env."
    else:
        msg = f"GitHub API returned unexpected HTTP status {response.status_code}."

    return {
        "valid": False,
        "url": url,
        "normalized_url": normalized_url,
        "owner": owner,
        "repo": repo_name,
        "error": msg,
        "status_code": response.status_code,
        "is_private": None,
        "metadata": None,
        "rate_limit": rate_limit,
    }


# ---------------------------------------------------------------------------
# 5. Repository Cloning
# ---------------------------------------------------------------------------


def _build_git_env_and_options(is_private: bool) -> tuple[dict[str, str], list[str]]:
    """Build non-interactive Git environment and optional auth header without writing secrets to disk."""
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GCM_INTERACTIVE"] = "never"

    multi_options: list[str] = []
    token = os.getenv("GITHUB_TOKEN", "").strip()
    if token and is_private:
        basic = base64.b64encode(f"x-access-token:{token}".encode("utf-8")).decode("ascii")
        multi_options.extend(
            ["-c", f"http.https://github.com/.extraheader=AUTHORIZATION: basic {basic}"]
        )
    return env, multi_options


def clone_repository(url: str) -> dict[str, Any]:
    """Validate and clone a GitHub repository into the local workspace folder.

    Reuses an existing valid clone when present, preserves Git history, avoids
    executing cloned code, enforces repository size limits, and never exposes
    credentials.
    """
    validation = validate_github_repo(url)
    if not validation["valid"]:
        return {
            "success": False,
            "local_path": None,
            "owner": validation.get("owner"),
            "repo": validation.get("repo"),
            "reused_existing": False,
            "is_empty": False,
            "metadata": validation.get("metadata"),
            "warnings": [],
            "error": f"Validation failed: {validation.get('error')}",
        }

    metadata = validation["metadata"] or {}
    owner = validation["owner"]
    repo_name = validation["repo"]
    is_private = bool(validation.get("is_private"))
    clone_url = metadata.get("clone_url") or f"https://github.com/{owner}/{repo_name}.git"

    size_kb = int(metadata.get("size_kb", 0))
    if size_kb > MAX_REPO_SIZE_KB:
        return {
            "success": False,
            "local_path": None,
            "owner": owner,
            "repo": repo_name,
            "reused_existing": False,
            "is_empty": False,
            "metadata": metadata,
            "warnings": [],
            "error": (
                f"Repository size ({size_kb} KB) exceeds the configured hackathon limit "
                f"({MAX_REPO_SIZE_KB} KB)."
            ),
        }

    workspace = _get_workspace_dir()
    safe_dir_name = re.sub(r"[^A-Za-z0-9._-]", "_", f"{owner}__{repo_name}")
    target_path = (workspace / safe_dir_name).resolve()
    if not target_path.is_relative_to(workspace.resolve()):
        return {
            "success": False,
            "local_path": None,
            "owner": owner,
            "repo": repo_name,
            "reused_existing": False,
            "is_empty": False,
            "metadata": metadata,
            "warnings": [],
            "error": "Unsafe target directory path detected.",
        }

    env, multi_options = _build_git_env_and_options(is_private=is_private)
    warnings: list[str] = []
    reused_existing = False
    repo_obj: Optional[git.Repo] = None

    if target_path.exists():
        existing = None
        try:
            existing = git.Repo(str(target_path))
            origin_url = existing.remotes.origin.url if existing.remotes else ""
            expected_base = f"github.com/{owner}/{repo_name}".lower()
            if expected_base in origin_url.lower():
                reused_existing = True
                repo_obj = existing
                try:
                    with existing.git.custom_environment(**env):
                        if multi_options:
                            existing.git.execute(
                                ["git", *multi_options, "fetch", "--all", "--prune"]
                            )
                        else:
                            existing.git.fetch("--all", "--prune")
                except git.GitCommandError as fetch_err:
                    warnings.append(
                        f"Reused local clone, but remote fetch warned: "
                        f"{_redact_secrets(str(fetch_err))}"
                    )
            else:
                existing.close()
                shutil.rmtree(target_path, ignore_errors=True)
        except Exception:
            if existing is not None:
                try:
                    existing.close()
                except Exception:
                    pass
            shutil.rmtree(target_path, ignore_errors=True)

    if repo_obj is None:
        try:
            repo_obj = git.Repo.clone_from(
                clone_url,
                str(target_path),
                env=env,
                multi_options=multi_options if multi_options else None,
            )
            # Ensure origin remote stores clean non-authenticated URL
            if repo_obj.remotes:
                repo_obj.remotes.origin.set_url(clone_url)
        except git.GitCommandError as exc:
            shutil.rmtree(target_path, ignore_errors=True)
            return {
                "success": False,
                "local_path": None,
                "owner": owner,
                "repo": repo_name,
                "reused_existing": False,
                "is_empty": False,
                "metadata": metadata,
                "warnings": warnings,
                "error": f"Git clone failed: {_redact_secrets(str(exc))}",
            }
        except Exception as exc:
            shutil.rmtree(target_path, ignore_errors=True)
            return {
                "success": False,
                "local_path": None,
                "owner": owner,
                "repo": repo_name,
                "reused_existing": False,
                "is_empty": False,
                "metadata": metadata,
                "warnings": warnings,
                "error": f"Unexpected clone error: {_redact_secrets(str(exc))}",
            }

    is_empty = _is_repo_empty(repo_obj)
    if is_empty:
        warnings.append("Repository is empty (no commits yet).")

    _ACTIVE_STATE.update(
        {
            "url": validation["normalized_url"],
            "owner": owner,
            "repo_name": repo_name,
            "local_path": str(target_path),
            "analysis_dir": str(_get_repo_analysis_dir(target_path)),
            "metadata": metadata,
            "history": None,
            "commit_graph": None,
            "dependency_graph": None,
            "overview": None,
            "graph_images": {},
            "chat_history": [],
            "last_referenced_sha": None,
            "last_referenced_file": None,
        }
    )

    return {
        "success": True,
        "local_path": str(target_path),
        "owner": owner,
        "repo": repo_name,
        "reused_existing": reused_existing,
        "is_empty": is_empty,
        "metadata": metadata,
        "warnings": warnings,
        "error": None,
    }


# ---------------------------------------------------------------------------
# 6. Git History Extraction
# ---------------------------------------------------------------------------


def _collect_branch_refs(repo: git.Repo) -> tuple[list[str], dict[str, list[str]], bool]:
    """Collect local and remote branch names (respecting ``MAX_BRANCHES``)."""
    branch_names: list[str] = []
    seen_names: set[str] = set()
    sha_to_branches: dict[str, list[str]] = defaultdict(list)

    for head in repo.heads:
        if head.name not in seen_names:
            seen_names.add(head.name)
            branch_names.append(head.name)
        try:
            sha_to_branches[head.commit.hexsha].append(head.name)
        except Exception:
            pass

    for remote in repo.remotes:
        for ref in remote.refs:
            short = ref.name
            if short.endswith("/HEAD"):
                continue
            clean = short.split("/", 1)[1] if "/" in short else short
            if clean not in seen_names:
                seen_names.add(clean)
                branch_names.append(clean)
            try:
                sha_to_branches[ref.commit.hexsha].append(short)
            except Exception:
                pass

    truncated_branches = len(branch_names) > MAX_BRANCHES
    return branch_names[:MAX_BRANCHES], dict(sha_to_branches), truncated_branches


def _collect_bulk_commit_stats(
    repo_obj: git.Repo, ordered_commits: list[git.Commit]
) -> dict[str, tuple[list[str], int, int]]:
    """Collect changed files, insertions, and deletions for commits in a single git call."""
    if not ordered_commits:
        return {}

    git_dir = repo_obj.working_tree_dir or repo_obj.git_dir
    shas_input = "\n".join(c.hexsha for c in ordered_commits)
    stats_map: dict[str, tuple[list[str], int, int]] = {}

    try:
        proc = subprocess.run(
            [
                "git",
                "-C",
                str(git_dir),
                "log",
                "--stdin",
                "--no-walk",
                "-m",
                "--first-parent",
                "--root",
                "--no-renames",
                "--numstat",
                "--format=__COMMIT__%H",
            ],
            input=shas_input,
            text=True,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        if proc.returncode == 0:
            current_sha: Optional[str] = None
            files: list[str] = []
            ins_total = 0
            del_total = 0

            for line in proc.stdout.splitlines():
                if line.startswith("__COMMIT__"):
                    if current_sha is not None:
                        stats_map[current_sha] = (sorted(set(files)), ins_total, del_total)
                    current_sha = line[len("__COMMIT__") :].strip()
                    files = []
                    ins_total = 0
                    del_total = 0
                elif "\t" in line and current_sha is not None:
                    parts = line.split("\t", 2)
                    if len(parts) == 3:
                        ins_s, del_s, fpath = parts
                        if ins_s.isdigit():
                            ins_total += int(ins_s)
                        if del_s.isdigit():
                            del_total += int(del_s)
                        if fpath:
                            files.append(fpath)

            if current_sha is not None:
                stats_map[current_sha] = (sorted(set(files)), ins_total, del_total)
            return stats_map
    except Exception:
        pass

    # Fallback to per-commit GitPython stats if bulk git log fails
    for commit in ordered_commits:
        try:
            stats = commit.stats
            stats_map[commit.hexsha] = (
                sorted(str(p) for p in stats.files.keys()),
                int(stats.total.get("insertions", 0)),
                int(stats.total.get("deletions", 0)),
            )
        except Exception:
            stats_map[commit.hexsha] = ([], 0, 0)
    return stats_map


def extract_git_history(repo: Any = None) -> dict[str, Any]:
    """Extract structured commit history across branches from a cloned repository."""
    repo_obj = _resolve_repo_object(repo)
    if _is_repo_empty(repo_obj):
        result = {
            "is_empty": True,
            "total_commits": 0,
            "total_branches": 0,
            "branches": [],
            "commits": [],
            "truncated": False,
            "branches_truncated": False,
        }
        _ACTIVE_STATE["history"] = result
        return result

    branches, sha_to_branches, branches_truncated = _collect_branch_refs(repo_obj)

    # Collect target branch revs (prefer remote refs + local heads, capped by MAX_BRANCHES)
    rev_refs: list[str] = []
    for head in repo_obj.heads:
        rev_refs.append(head.name)
    for remote in repo_obj.remotes:
        for ref in remote.refs:
            if not ref.name.endswith("/HEAD"):
                rev_refs.append(ref.name)
    if not rev_refs and repo_obj.head.is_valid():
        rev_refs = ["HEAD"]
    rev_refs = rev_refs[: MAX_BRANCHES * 2]

    seen_commits: dict[str, git.Commit] = {}
    for rev in rev_refs:
        try:
            for commit in repo_obj.iter_commits(rev=rev, max_count=MAX_COMMITS):
                if commit.hexsha not in seen_commits:
                    seen_commits[commit.hexsha] = commit
        except git.GitCommandError:
            continue

    # Sort newest-first by committed_date, breaking ties deterministically by sha
    ordered_commits = sorted(
        seen_commits.values(),
        key=lambda c: (c.committed_date, c.hexsha),
        reverse=True,
    )
    truncated = len(ordered_commits) > MAX_COMMITS
    ordered_commits = ordered_commits[:MAX_COMMITS]
    bulk_stats = _collect_bulk_commit_stats(repo_obj, ordered_commits)

    commits_data: list[dict[str, Any]] = []
    for commit in ordered_commits:
        changed_files, insertions, deletions = bulk_stats.get(commit.hexsha, ([], 0, 0))

        message = (commit.message or "").strip()
        summary = message.splitlines()[0].strip() if message else ""
        parents = [p.hexsha for p in commit.parents]

        commits_data.append(
            {
                "sha": commit.hexsha,
                "short_sha": commit.hexsha[:7],
                "message": message,
                "summary": summary,
                "author_name": commit.author.name if commit.author else "",
                "author_email": commit.author.email if commit.author else "",
                "timestamp": commit.committed_datetime.isoformat(),
                "parents": parents,
                "is_merge": len(parents) > 1,
                "is_root": len(parents) == 0,
                "branches": sha_to_branches.get(commit.hexsha, []),
                "changed_files": changed_files,
                "insertions": insertions,
                "deletions": deletions,
            }
        )

    result = {
        "is_empty": False,
        "total_commits": len(commits_data),
        "total_branches": len(branches),
        "branches": branches,
        "commits": commits_data,
        "truncated": truncated,
        "branches_truncated": branches_truncated,
    }
    _ACTIVE_STATE["history"] = result
    return result


# ---------------------------------------------------------------------------
# 7. Commit Graph (React Flow Compatible)
# ---------------------------------------------------------------------------


def build_commit_graph(commits: list[dict[str, Any]] | dict[str, Any]) -> dict[str, Any]:
    """Generate React Flow compatible commit graph nodes and parent-child edges."""
    if isinstance(commits, dict) and "commits" in commits:
        commit_list = commits["commits"]
    elif isinstance(commits, list):
        commit_list = commits
    else:
        raise ValueError("commits must be a list of commit dicts or an extract_git_history() dict.")

    known_shas = {c["sha"] for c in commit_list if isinstance(c, dict) and c.get("sha")}
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []

    # Assign simple lane x-positions for forks/merges so React Flow can render directly
    lane_x_step = 260
    row_y_step = 110
    child_count_seen: dict[str, int] = defaultdict(int)

    for idx, commit in enumerate(commit_list):
        sha = commit["sha"]
        parents = commit.get("parents", [])
        branch_offset = min(len(commit.get("branches", [])), 3)
        lane = (child_count_seen[sha] + (1 if commit.get("is_merge") else 0)) % 4
        if branch_offset and lane == 0:
            lane = 0

        nodes.append(
            {
                "id": sha,
                "type": "default",
                "position": {"x": lane * lane_x_step, "y": idx * row_y_step},
                "data": {
                    "sha": sha,
                    "short_sha": commit.get("short_sha", sha[:7]),
                    "message": commit.get("message", ""),
                    "summary": commit.get("summary", ""),
                    "author": commit.get("author_name", ""),
                    "author_email": commit.get("author_email", ""),
                    "date": commit.get("timestamp", ""),
                    "branches": commit.get("branches", []),
                    "is_merge": bool(commit.get("is_merge", False)),
                    "is_root": bool(commit.get("is_root", len(parents) == 0)),
                    "parents": parents,
                },
            }
        )

        for p_idx, parent_sha in enumerate(parents):
            if parent_sha in known_shas:
                child_count_seen[parent_sha] += p_idx
                edges.append(
                    {
                        "id": f"{parent_sha}->{sha}",
                        "source": parent_sha,
                        "target": sha,
                        "type": "smoothstep",
                        "data": {
                            "relationship": "merge-parent" if p_idx > 0 else "parent-child",
                        },
                    }
                )

    graph = {
        "nodes": nodes,
        "edges": edges,
        "total_nodes": len(nodes),
        "total_edges": len(edges),
    }
    _ACTIVE_STATE["commit_graph"] = graph
    return graph


# ---------------------------------------------------------------------------
# 7B. Visual Graph Rendering (PNG) & Terminal / System Viewer Display
# ---------------------------------------------------------------------------


def _get_pyplot():
    """Import matplotlib with non-interactive Agg backend for headless PNG generation."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.patches as mpatches
    import matplotlib.pyplot as plt

    return plt, mpatches


def _resolve_graph_output_path(
    filename: str, output_path: Optional[str | Path] = None, repo: Any = None
) -> Path:
    """Resolve safe PNG output path inside the repository's analysis workspace."""
    if output_path is not None:
        p = Path(output_path).resolve()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p

    if _ACTIVE_STATE.get("analysis_dir") and repo is None:
        analysis_dir = Path(str(_ACTIVE_STATE["analysis_dir"])).resolve()
    else:
        repo_obj = _resolve_repo_object(repo)
        repo_root = Path(repo_obj.working_tree_dir or ".").resolve()
        analysis_dir = _get_repo_analysis_dir(repo_root)
    analysis_dir.mkdir(parents=True, exist_ok=True)
    return analysis_dir / filename


def _render_placeholder_png(title: str, message: str, out_path: Path) -> None:
    """Render a clean informative PNG when a graph has no nodes or edges."""
    plt, _ = _get_pyplot()
    fig, ax = plt.subplots(figsize=(9, 4), dpi=160)
    fig.patch.set_facecolor("#0f172a")
    ax.set_facecolor("#0f172a")
    ax.axis("off")
    ax.text(
        0.5,
        0.62,
        title,
        ha="center",
        va="center",
        fontsize=14,
        fontweight="bold",
        color="#f8fafc",
        transform=ax.transAxes,
    )
    ax.text(
        0.5,
        0.38,
        message,
        ha="center",
        va="center",
        fontsize=10.5,
        color="#cbd5e1",
        transform=ax.transAxes,
    )
    fig.tight_layout()
    fig.savefig(out_path, dpi=160, bbox_inches="tight", facecolor=fig.get_facecolor())
    plt.close(fig)


def render_commit_graph_image(
    commit_graph: Optional[dict[str, Any]] = None,
    output_path: Optional[str | Path] = None,
    repo: Any = None,
) -> dict[str, Any]:
    """Render a readable PNG visualization of the commit graph (commit_graph.png)."""
    graph = commit_graph or _ACTIVE_STATE.get("commit_graph")
    if not graph:
        raise ValueError("Commit graph data is not available. Run build_commit_graph() first.")

    out_path = _resolve_graph_output_path("commit_graph.png", output_path=output_path, repo=repo)
    nodes = graph.get("nodes", [])
    edges = graph.get("edges", [])

    if not nodes:
        _render_placeholder_png(
            "Commit History Graph",
            "Repository is empty (0 commits).",
            out_path,
        )
        _ACTIVE_STATE["graph_images"]["commit_graph"] = str(out_path)
        return {
            "success": True,
            "path": str(out_path),
            "displayed_commits": 0,
            "total_commits": 0,
            "is_windowed": False,
        }

    plt, mpatches = _get_pyplot()
    total_commits = len(nodes)
    max_detailed = 25
    is_windowed = total_commits > max_detailed
    display_nodes = nodes[:max_detailed]
    display_ids = {n["id"] for n in display_nodes}

    # Assign clean horizontal lanes from parent/branch structure for displayed commits
    pos_by_id: dict[str, tuple[float, float]] = {}
    branch_lanes: dict[str, int] = {}
    for idx, node in enumerate(display_nodes):
        data = node.get("data", {})
        branches = data.get("branches") or []
        lane = 0
        if branches:
            bkey = branches[0]
            if bkey not in branch_lanes:
                branch_lanes[bkey] = len(branch_lanes) % 4
            lane = branch_lanes[bkey]
        elif data.get("is_merge"):
            lane = 1
        y = float(len(display_nodes) - 1 - idx) * 1.35
        x = float(lane) * 3.1
        pos_by_id[node["id"]] = (x, y)

    fig_height = max(6.5, min(22.0, len(display_nodes) * 0.72 + 2.2))
    if is_windowed:
        fig, (ax_dag, ax_overview) = plt.subplots(
            1,
            2,
            figsize=(16, fig_height),
            dpi=160,
            gridspec_kw={"width_ratios": [2.2, 1.1]},
        )
    else:
        fig, ax_dag = plt.subplots(figsize=(11.5, fig_height), dpi=160)
        ax_overview = None

    fig.patch.set_facecolor("#0f172a")
    ax_dag.set_facecolor("#0f172a")
    ax_dag.axis("off")

    # Draw edges within the displayed slice (parent -> child)
    for edge in edges:
        src = edge.get("source")
        dst = edge.get("target")
        if src in pos_by_id and dst in pos_by_id:
            x1, y1 = pos_by_id[src]
            x2, y2 = pos_by_id[dst]
            is_merge_edge = edge.get("data", {}).get("relationship") == "merge-parent"
            arrow = mpatches.FancyArrowPatch(
                (x1, y1 + 0.34),
                (x2, y2 - 0.34),
                connectionstyle="arc3,rad=0.18" if x1 != x2 else "arc3,rad=0.0",
                arrowstyle="-|>,head_length=6,head_width=3.5",
                color="#f59e0b" if is_merge_edge else "#64748b",
                linewidth=1.5 if is_merge_edge else 1.2,
                alpha=0.85,
                zorder=1,
            )
            ax_dag.add_patch(arrow)

    # Draw commit boxes
    for node in display_nodes:
        nid = node["id"]
        x, y = pos_by_id[nid]
        data = node.get("data", {})
        short_sha = data.get("short_sha", nid[:7])
        date_str = str(data.get("date", ""))[:10]
        author = str(data.get("author", ""))[:16]
        summary = str(data.get("summary", "")).replace("\n", " ")
        if len(summary) > 44:
            summary = summary[:41] + "..."
        branches = data.get("branches") or []
        branch_tag = f" [{branches[0][:14]}]" if branches else ""

        if data.get("is_root"):
            facecolor, edgecolor = "#064e3b", "#34d399"
        elif data.get("is_merge"):
            facecolor, edgecolor = "#451a03", "#f59e0b"
        else:
            facecolor, edgecolor = "#1e293b", "#38bdf8"

        label = f"{short_sha}  {date_str}  {author}{branch_tag}\n{summary}"
        box = mpatches.FancyBboxPatch(
            (x - 1.35, y - 0.34),
            2.7,
            0.68,
            boxstyle="round,pad=0.08,rounding_size=0.12",
            facecolor=facecolor,
            edgecolor=edgecolor,
            linewidth=1.5,
            zorder=2,
        )
        ax_dag.add_patch(box)
        ax_dag.text(
            x,
            y,
            label,
            ha="center",
            va="center",
            fontsize=8.2,
            color="#f8fafc",
            family="monospace",
            zorder=3,
        )

    xs = [p[0] for p in pos_by_id.values()]
    ys = [p[1] for p in pos_by_id.values()]
    ax_dag.set_xlim(min(xs) - 1.75, max(xs) + 1.75)
    ax_dag.set_ylim(min(ys) - 0.9, max(ys) + 0.9)

    dag_title = (
        f"Latest {len(display_nodes)} of {total_commits} Commits (arrows: parent -> child)"
        if is_windowed
        else f"Commit History DAG ({total_commits} commits, arrows: parent -> child)"
    )
    ax_dag.set_title(dag_title, color="#f8fafc", fontsize=11.5, fontweight="bold", pad=12)

    if ax_overview is not None:
        ax_overview.set_facecolor("#1e293b")
        month_counts: Counter[str] = Counter()
        author_counts: Counter[str] = Counter()
        merge_count = 0
        for n in nodes:
            d = n.get("data", {})
            dt = str(d.get("date", ""))[:7]
            if dt:
                month_counts[dt] += 1
            auth = str(d.get("author", "")).strip()
            if auth:
                author_counts[auth] += 1
            if d.get("is_merge"):
                merge_count += 1

        sorted_months = sorted(month_counts.items())[-14:]
        if sorted_months:
            months = [m for m, _ in sorted_months]
            counts = [c for _, c in sorted_months]
            y_pos = list(range(len(months)))
            ax_overview.barh(y_pos, counts, color="#38bdf8", alpha=0.85)
            ax_overview.set_yticks(y_pos)
            ax_overview.set_yticklabels(months, color="#e2e8f0", fontsize=8.5)
            ax_overview.invert_yaxis()
        ax_overview.tick_params(axis="x", colors="#cbd5e1", labelsize=8.5)
        for spine in ax_overview.spines.values():
            spine.set_color("#334155")
        ax_overview.set_title(
            "Full History Activity (Recent Months)", color="#f8fafc", fontsize=11, fontweight="bold"
        )
        top_authors = ", ".join(f"{a} ({c})" for a, c in author_counts.most_common(3)) or "N/A"
        oldest_d = nodes[-1].get("data", {})
        newest_d = nodes[0].get("data", {})
        stats_text = (
            f"Total commits: {total_commits}\n"
            f"Merge commits: {merge_count}\n"
            f"Oldest in log: {oldest_d.get('short_sha', '')} ({str(oldest_d.get('date', ''))[:10]})\n"
            f"Latest commit: {newest_d.get('short_sha', '')} ({str(newest_d.get('date', ''))[:10]})\n"
            f"Top authors: {top_authors}\n"
            f"Note: Full {total_commits}-node graph preserved in JSON."
        )
        ax_overview.text(
            0.02,
            -0.14,
            stats_text,
            transform=ax_overview.transAxes,
            ha="left",
            va="top",
            fontsize=8.5,
            color="#cbd5e1",
        )

    fig.tight_layout()
    fig.savefig(out_path, dpi=160, bbox_inches="tight", facecolor=fig.get_facecolor())
    plt.close(fig)

    _ACTIVE_STATE["graph_images"]["commit_graph"] = str(out_path)
    return {
        "success": True,
        "path": str(out_path),
        "displayed_commits": len(display_nodes),
        "total_commits": total_commits,
        "is_windowed": is_windowed,
    }


def render_dependency_graph_image(
    dependency_graph: Optional[dict[str, Any]] = None,
    output_path: Optional[str | Path] = None,
    repo: Any = None,
) -> dict[str, Any]:
    """Render a readable PNG visualization of internal module dependencies (dependency_graph.png)."""
    dep = dependency_graph or _ACTIVE_STATE.get("dependency_graph")
    if not dep:
        raise ValueError("Dependency graph data is not available. Run analyze_dependencies() first.")

    out_path = _resolve_graph_output_path("dependency_graph.png", output_path=output_path, repo=repo)
    nodes = dep.get("nodes", [])
    edges = dep.get("edges", [])

    if not edges:
        _render_placeholder_png(
            "Module Dependency Graph",
            (
                f"0 internal file-to-file dependency edges found across "
                f"{dep.get('supported_files_count', len(nodes))} parsed code files.\n"
                f"External packages detected: {len(dep.get('external_dependencies', []))}"
            ),
            out_path,
        )
        _ACTIVE_STATE["graph_images"]["dependency_graph"] = str(out_path)
        return {
            "success": True,
            "path": str(out_path),
            "displayed_nodes": 0,
            "total_nodes": len(nodes),
            "displayed_edges": 0,
            "total_edges": 0,
            "is_subset": False,
        }

    plt, mpatches = _get_pyplot()
    node_by_id = {n["id"]: n for n in nodes}
    connected_ids = sorted({e["source"] for e in edges} | {e["target"] for e in edges})

    max_nodes = 35
    is_subset = len(connected_ids) > max_nodes
    if is_subset:
        ranked = sorted(
            connected_ids,
            key=lambda nid: (
                node_by_id.get(nid, {}).get("data", {}).get("in_degree", 0)
                + node_by_id.get(nid, {}).get("data", {}).get("out_degree", 0),
                node_by_id.get(nid, {}).get("data", {}).get("in_degree", 0),
            ),
            reverse=True,
        )
        selected_ids = set(ranked[:max_nodes])
    else:
        selected_ids = set(connected_ids)

    vis_edges = [e for e in edges if e["source"] in selected_ids and e["target"] in selected_ids]

    # Compute layered topological depth (importers at top layers, shared targets lower)
    adj: dict[str, list[str]] = defaultdict(list)
    indeg: Counter[str] = Counter()
    for e in vis_edges:
        adj[e["source"]].append(e["target"])
        indeg[e["target"]] += 1

    layer_of: dict[str, int] = {nid: 0 for nid in selected_ids}
    roots = [nid for nid in sorted(selected_ids) if indeg[nid] == 0]
    queue = list(roots) if roots else sorted(selected_ids)[:1]
    seen_steps: Counter[str] = Counter()
    while queue:
        curr = queue.pop(0)
        for nxt in adj.get(curr, []):
            if seen_steps[nxt] < len(selected_ids):
                if layer_of[nxt] <= layer_of[curr]:
                    layer_of[nxt] = min(layer_of[curr] + 1, 8)
                    seen_steps[nxt] += 1
                    queue.append(nxt)

    layers: dict[int, list[str]] = defaultdict(list)
    for nid in sorted(selected_ids):
        layers[layer_of[nid]].append(nid)

    max_layer_width = max(len(items) for items in layers.values())
    pos: dict[str, tuple[float, float]] = {}
    num_layers = max(layers.keys()) + 1
    for l_idx, items in layers.items():
        y = float(num_layers - 1 - l_idx) * 2.2
        count = len(items)
        for col_idx, nid in enumerate(items):
            x = (col_idx - (count - 1) / 2.0) * 3.4
            pos[nid] = (x, y)

    fig_w = max(11.0, min(24.0, max_layer_width * 3.1 + 2.0))
    fig_h = max(6.5, min(18.0, num_layers * 2.1 + 2.5))
    fig, ax = plt.subplots(figsize=(fig_w, fig_h), dpi=160)
    fig.patch.set_facecolor("#0f172a")
    ax.set_facecolor("#0f172a")
    ax.axis("off")

    for e in vis_edges:
        x1, y1 = pos[e["source"]]
        x2, y2 = pos[e["target"]]
        arrow = mpatches.FancyArrowPatch(
            (x1, y1),
            (x2, y2),
            connectionstyle="arc3,rad=0.14",
            arrowstyle="-|>,head_length=7,head_width=4",
            color="#64748b",
            linewidth=1.3,
            alpha=0.8,
            shrinkA=22,
            shrinkB=22,
            zorder=1,
        )
        ax.add_patch(arrow)

    for nid in selected_ids:
        x, y = pos[nid]
        d = node_by_id.get(nid, {}).get("data", {})
        in_d = d.get("in_degree", 0)
        out_d = d.get("out_degree", 0)
        is_major = d.get("is_major_module", False)
        short_path = nid if len(nid) <= 28 else "..." + nid[-25:]
        label = f"{short_path}\n(in:{in_d} | out:{out_d})"

        facecolor = "#1e3a8a" if is_major else "#1e293b"
        edgecolor = "#60a5fa" if is_major else "#38bdf8"
        box = mpatches.FancyBboxPatch(
            (x - 1.35, y - 0.36),
            2.7,
            0.72,
            boxstyle="round,pad=0.08,rounding_size=0.12",
            facecolor=facecolor,
            edgecolor=edgecolor,
            linewidth=1.8 if is_major else 1.3,
            zorder=2,
        )
        ax.add_patch(box)
        ax.text(
            x,
            y,
            label,
            ha="center",
            va="center",
            fontsize=8.0,
            color="#f8fafc",
            family="monospace",
            zorder=3,
        )

    xs = [p[0] for p in pos.values()]
    ys = [p[1] for p in pos.values()]
    ax.set_xlim(min(xs) - 2.0, max(xs) + 2.0)
    ax.set_ylim(min(ys) - 1.0, max(ys) + 1.0)

    subtitle = (
        f"Showing top {len(selected_ids)} of {len(connected_ids)} connected files "
        f"({len(vis_edges)} of {len(edges)} edges)"
        if is_subset
        else f"{len(selected_ids)} connected modules, {len(vis_edges)} internal edges (arrows: importer -> imported)"
    )
    ax.set_title(
        f"Internal Dependency Graph\n{subtitle}",
        color="#f8fafc",
        fontsize=11.5,
        fontweight="bold",
        pad=14,
    )

    fig.tight_layout()
    fig.savefig(out_path, dpi=160, bbox_inches="tight", facecolor=fig.get_facecolor())
    plt.close(fig)

    _ACTIVE_STATE["graph_images"]["dependency_graph"] = str(out_path)
    return {
        "success": True,
        "path": str(out_path),
        "displayed_nodes": len(selected_ids),
        "total_nodes": len(nodes),
        "displayed_edges": len(vis_edges),
        "total_edges": len(edges),
        "is_subset": is_subset,
    }


def supports_inline_images() -> bool:
    """Return True if the current terminal reliably supports inline image escape sequences."""
    if not sys.stdout.isatty():
        return False
    term_program = os.getenv("TERM_PROGRAM", "")
    lc_terminal = os.getenv("LC_TERMINAL", "")
    term = os.getenv("TERM", "")
    if term_program in {"iTerm.app", "WezTerm"} or lc_terminal == "iTerm2":
        return True
    if os.getenv("KITTY_WINDOW_ID") or term == "xterm-kitty":
        return True
    return False


def display_graph_image(
    image_path: str | Path, open_viewer: bool = True
) -> dict[str, Any]:
    """Render an image inline in supported terminals or open it in the system image viewer."""
    path = Path(image_path).resolve()
    if not path.is_file():
        return {
            "path": str(path),
            "displayed_inline": False,
            "opened_external_viewer": False,
            "error": f"Image file not found: {path}",
        }

    if supports_inline_images():
        try:
            raw = path.read_bytes()
            b64 = base64.b64encode(raw).decode("ascii")
            if os.getenv("KITTY_WINDOW_ID") or os.getenv("TERM") == "xterm-kitty":
                # Kitty graphics protocol (chunked)
                chunk_size = 4096
                for idx in range(0, len(b64), chunk_size):
                    chunk = b64[idx : idx + chunk_size]
                    more = 1 if idx + chunk_size < len(b64) else 0
                    header = "a=T,f=100," if idx == 0 else ""
                    sys.stdout.write(f"\033_G{header}m={more};{chunk}\033\\")
                sys.stdout.write("\n")
            else:
                # iTerm2 / WezTerm OSC 1337 inline image protocol
                sys.stdout.write(f"\033]1337;File=inline=1;preserveAspectRatio=1:{b64}\a\n")
            sys.stdout.flush()
            return {
                "path": str(path),
                "displayed_inline": True,
                "opened_external_viewer": False,
                "error": None,
            }
        except Exception:
            pass

    if not open_viewer or os.getenv("NO_GUI_VIEWER", "").strip() == "1":
        return {
            "path": str(path),
            "displayed_inline": False,
            "opened_external_viewer": False,
            "error": None,
        }

    try:
        system = platform.system()
        if system == "Windows":
            os.startfile(str(path))  # type: ignore[attr-defined]
        elif system == "Darwin":
            subprocess.Popen(["open", str(path)])
        else:
            subprocess.Popen(["xdg-open", str(path)])
        return {
            "path": str(path),
            "displayed_inline": False,
            "opened_external_viewer": True,
            "error": None,
        }
    except Exception as exc:
        return {
            "path": str(path),
            "displayed_inline": False,
            "opened_external_viewer": False,
            "error": f"Could not launch default image viewer: {exc}",
        }


# ---------------------------------------------------------------------------
# 8. Commit Diff Analysis & Commit Explanation
# ---------------------------------------------------------------------------


def _classify_diff_change_type(item: git.Diff) -> str:
    """Return canonical single-letter change type ('A', 'M', 'D', or 'R') for a Git Diff item."""
    if item.renamed_file or item.change_type == "R":
        return "R"
    if item.new_file or item.change_type == "A":
        return "A"
    if item.deleted_file or item.change_type == "D":
        return "D"
    return "M"


def _decode_diff_patch(diff_item: git.Diff) -> str:
    """Safely decode a GitPython Diff patch bytes object into UTF-8 text."""
    raw_diff = diff_item.diff
    if raw_diff is None:
        return ""
    if isinstance(raw_diff, bytes):
        return raw_diff.decode("utf-8", errors="replace")
    return str(raw_diff)


def get_commit_diff(repo: Any, commit_sha: str) -> dict[str, Any]:
    """Retrieve actual commit changes (added, modified, deleted, renamed, patches).

    Handles root commits and merge commits and bounds diff size before LLM use.
    """
    if not isinstance(commit_sha, str) or not commit_sha.strip():
        return {"found": False, "error": "Commit SHA cannot be empty."}

    repo_obj = _resolve_repo_object(repo)
    if _is_repo_empty(repo_obj):
        return {"found": False, "error": "Repository is empty and has no commits."}

    clean_sha = commit_sha.strip()
    try:
        commit = repo_obj.commit(clean_sha)
    except Exception:
        return {"found": False, "error": f"Commit '{clean_sha}' was not found in the repository."}

    parents = [p.hexsha for p in commit.parents]
    is_root = len(parents) == 0
    is_merge = len(parents) > 1

    if is_root:
        empty_tree = git.Tree(
            repo_obj, bytes.fromhex("4b825dc642cb6eb9a060e54bf8d69288fbee4904")
        )
        diff_index = empty_tree.diff(commit.tree, create_patch=True)
    else:
        diff_index = commit.parents[0].diff(commit, create_patch=True, find_renames=True)

    added_files: list[str] = []
    modified_files: list[str] = []
    deleted_files: list[str] = []
    renamed_files: list[dict[str, str]] = []
    files_detail: list[dict[str, Any]] = []

    remaining_chars = MAX_DIFF_CHARS
    diff_truncated = False

    for item in diff_index:
        change_type = _classify_diff_change_type(item)

        a_path = item.a_path
        b_path = item.b_path
        primary_path = b_path or a_path or ""

        if change_type == "A":
            added_files.append(primary_path)
        elif change_type == "D":
            deleted_files.append(a_path or primary_path)
        elif change_type == "R":
            renamed_files.append({"from": a_path or "", "to": b_path or ""})
        else:
            modified_files.append(primary_path)

        patch = _decode_diff_patch(item)
        patch_truncated = False
        if remaining_chars <= 0:
            patch = ""
            patch_truncated = True
            diff_truncated = True
        elif len(patch) > remaining_chars:
            patch = patch[:remaining_chars] + "\n... [diff truncated]"
            remaining_chars = 0
            patch_truncated = True
            diff_truncated = True
        else:
            remaining_chars -= len(patch)

        files_detail.append(
            {
                "path": primary_path,
                "a_path": a_path,
                "b_path": b_path,
                "change_type": change_type,
                "patch": patch,
                "patch_truncated": patch_truncated,
            }
        )

    try:
        stats_total = commit.stats.total
        insertions = int(stats_total.get("insertions", 0))
        deletions = int(stats_total.get("deletions", 0))
    except Exception:
        insertions = 0
        deletions = 0

    _ACTIVE_STATE["last_referenced_sha"] = commit.hexsha

    return {
        "found": True,
        "sha": commit.hexsha,
        "short_sha": commit.hexsha[:7],
        "message": (commit.message or "").strip(),
        "author_name": commit.author.name if commit.author else "",
        "author_email": commit.author.email if commit.author else "",
        "timestamp": commit.committed_datetime.isoformat(),
        "parents": parents,
        "is_root": is_root,
        "is_merge": is_merge,
        "added_files": sorted(added_files),
        "modified_files": sorted(modified_files),
        "deleted_files": sorted(deleted_files),
        "renamed_files": renamed_files,
        "insertions": insertions,
        "deletions": deletions,
        "diff_truncated": diff_truncated,
        "files": files_detail,
        "error": None,
    }


def explain_commit(commit_sha: str, repo: Any = None) -> dict[str, Any]:
    """Explain an actual commit in beginner-friendly English using Gemini."""
    diff_data = get_commit_diff(repo, commit_sha)
    if not diff_data.get("found"):
        return {
            "success": False,
            "sha": commit_sha,
            "metadata": None,
            "diff_summary": None,
            "explanation": None,
            "error": diff_data.get("error") or "Commit not found.",
        }

    patch_blocks = []
    for f in diff_data["files"]:
        header = f"File: {f['path']} (change_type={f['change_type']})"
        patch_text = f["patch"] or "[no text diff available or truncated]"
        patch_blocks.append(f"{header}\n{patch_text}")

    context = (
        f"Commit SHA: {diff_data['sha']} (short: {diff_data['short_sha']})\n"
        f"Author: {diff_data['author_name']}\n"
        f"Timestamp: {diff_data['timestamp']}\n"
        f"Parents: {diff_data['parents']}\n"
        f"Is Root Commit: {diff_data['is_root']}\n"
        f"Is Merge Commit: {diff_data['is_merge']}\n"
        f"Commit Message:\n{diff_data['message']}\n\n"
        f"Added Files: {diff_data['added_files']}\n"
        f"Modified Files: {diff_data['modified_files']}\n"
        f"Deleted Files: {diff_data['deleted_files']}\n"
        f"Renamed Files: {diff_data['renamed_files']}\n"
        f"Insertions: {diff_data['insertions']}, Deletions: {diff_data['deletions']}\n"
        f"Diff Truncated: {diff_data['diff_truncated']}\n\n"
        "Patches:\n" + ("\n---\n".join(patch_blocks) if patch_blocks else "No file patches.")
    )

    question = (
        f"Explain commit {diff_data['sha']} in beginner-friendly English. Cover:\n"
        "1. What changed?\n"
        "2. Which files were affected?\n"
        "3. What functionality was introduced or modified?\n"
        "4. What functionality was removed?\n"
        "5. Why was it made? Answer ONLY if the commit message states a reason, and quote it. "
        "Otherwise write exactly: 'The commit message does not say why.' Never infer a purpose.\n"
        "6. If the evidence says the diff was truncated, end with 'Not analyzed:' and name the files "
        "whose patch is missing or cut short."
    )

    ai_result = ask_gemini(question, context)
    return {
        "success": ai_result["success"],
        "sha": diff_data["sha"],
        "metadata": {
            "short_sha": diff_data["short_sha"],
            "author_name": diff_data["author_name"],
            "timestamp": diff_data["timestamp"],
            "message": diff_data["message"],
            "is_root": diff_data["is_root"],
            "is_merge": diff_data["is_merge"],
        },
        "diff_summary": {
            "added_files": diff_data["added_files"],
            "modified_files": diff_data["modified_files"],
            "deleted_files": diff_data["deleted_files"],
            "renamed_files": diff_data["renamed_files"],
            "insertions": diff_data["insertions"],
            "deletions": diff_data["deletions"],
            "diff_truncated": diff_data["diff_truncated"],
        },
        "explanation": ai_result.get("answer"),
        "error": ai_result.get("error"),
    }


# ---------------------------------------------------------------------------
# 9. File History & File Contents at Commit
# ---------------------------------------------------------------------------


def get_file_history(file_path: str, repo: Any = None) -> dict[str, Any]:
    """Retrieve commits that modified a specific file path in the repository."""
    repo_obj = _resolve_repo_object(repo)
    repo_root = Path(repo_obj.working_tree_dir or ".")
    _, clean_rel, path_error = _resolve_safe_repo_path(repo_root, file_path)
    if path_error:
        return {
            "found": False,
            "file_path": file_path,
            "total_commits": 0,
            "exists_in_head": False,
            "commits": [],
            "error": path_error,
        }

    if _is_repo_empty(repo_obj):
        return {
            "found": False,
            "file_path": clean_rel,
            "total_commits": 0,
            "exists_in_head": False,
            "commits": [],
            "error": "Repository is empty.",
        }

    commits_out: list[dict[str, Any]] = []
    try:
        iterator = repo_obj.iter_commits(paths=clean_rel, follow=True, max_count=MAX_COMMITS)
        for commit in iterator:
            commits_out.append(
                {
                    "sha": commit.hexsha,
                    "short_sha": commit.hexsha[:7],
                    "message": (commit.message or "").strip(),
                    "summary": (commit.message or "").strip().splitlines()[0]
                    if (commit.message or "").strip()
                    else "",
                    "author_name": commit.author.name if commit.author else "",
                    "timestamp": commit.committed_datetime.isoformat(),
                }
            )
    except git.GitCommandError:
        # Fallback without --follow if needed
        for commit in repo_obj.iter_commits(paths=clean_rel, max_count=MAX_COMMITS):
            commits_out.append(
                {
                    "sha": commit.hexsha,
                    "short_sha": commit.hexsha[:7],
                    "message": (commit.message or "").strip(),
                    "summary": (commit.message or "").strip().splitlines()[0]
                    if (commit.message or "").strip()
                    else "",
                    "author_name": commit.author.name if commit.author else "",
                    "timestamp": commit.committed_datetime.isoformat(),
                }
            )

    exists_in_head = False
    try:
        if repo_obj.head.is_valid():
            _ = repo_obj.head.commit.tree / clean_rel
            exists_in_head = True
    except Exception:
        exists_in_head = False

    if commits_out:
        _ACTIVE_STATE["last_referenced_file"] = clean_rel

    return {
        "found": len(commits_out) > 0,
        "file_path": clean_rel,
        "total_commits": len(commits_out),
        "exists_in_head": exists_in_head,
        "commits": commits_out,
        "error": None if commits_out else f"No commit history found for '{clean_rel}'.",
    }


def get_file_at_commit(file_path: str, commit_sha: str, repo: Any = None) -> dict[str, Any]:
    """Retrieve the contents of a file at a specific commit SHA."""
    repo_obj = _resolve_repo_object(repo)
    repo_root = Path(repo_obj.working_tree_dir or ".")
    _, clean_rel, path_error = _resolve_safe_repo_path(repo_root, file_path)
    if path_error:
        return {
            "found": False,
            "file_path": file_path,
            "commit_sha": commit_sha,
            "content": None,
            "error": path_error,
        }

    if _is_repo_empty(repo_obj):
        return {
            "found": False,
            "file_path": clean_rel,
            "commit_sha": commit_sha,
            "content": None,
            "error": "Repository is empty.",
        }

    try:
        commit = repo_obj.commit(commit_sha.strip())
    except Exception:
        return {
            "found": False,
            "file_path": clean_rel,
            "commit_sha": commit_sha,
            "content": None,
            "error": f"Commit '{commit_sha}' was not found.",
        }

    try:
        blob = commit.tree / clean_rel
    except KeyError:
        return {
            "found": False,
            "file_path": clean_rel,
            "commit_sha": commit.hexsha,
            "content": None,
            "error": f"File '{clean_rel}' did not exist at commit {commit.hexsha[:7]}.",
        }

    if getattr(blob, "type", "") != "blob":
        return {
            "found": False,
            "file_path": clean_rel,
            "commit_sha": commit.hexsha,
            "content": None,
            "error": f"Path '{clean_rel}' is not a file at commit {commit.hexsha[:7]}.",
        }

    raw_bytes = blob.data_stream.read()
    if b"\x00" in raw_bytes[:2048]:
        return {
            "found": True,
            "file_path": clean_rel,
            "commit_sha": commit.hexsha,
            "is_binary": True,
            "size_bytes": len(raw_bytes),
            "truncated": False,
            "content": None,
            "error": "File is binary; text preview omitted.",
        }

    text = raw_bytes.decode("utf-8", errors="replace")
    truncated = len(text) > MAX_FILE_CHARS
    if truncated:
        text = text[:MAX_FILE_CHARS] + "\n... [file content truncated]"

    _ACTIVE_STATE["last_referenced_file"] = clean_rel

    return {
        "found": True,
        "file_path": clean_rel,
        "commit_sha": commit.hexsha,
        "is_binary": False,
        "size_bytes": len(raw_bytes),
        "truncated": truncated,
        "content": text,
        "error": None,
    }


# ---------------------------------------------------------------------------
# 10. Dependency Analysis (Python AST)
# ---------------------------------------------------------------------------


def _walk_repo_files(repo_root: Path) -> tuple[list[Path], bool]:
    """Walk non-ignored repository files safely inside ``repo_root``."""
    root_resolved = repo_root.resolve()
    collected: list[Path] = []
    truncated = False

    for dirpath, dirnames, filenames in os.walk(root_resolved):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_DIRS and not d.startswith(".git"))
        for fname in sorted(filenames):
            full_path = (Path(dirpath) / fname).resolve()
            # Prevent following symlinks outside the repository root
            if not full_path.is_relative_to(root_resolved) or full_path.is_symlink():
                continue
            collected.append(full_path)
            if len(collected) >= MAX_FILES_ANALYZED:
                truncated = True
                return collected, truncated

    return collected, truncated


def _build_python_module_index(repo_root: Path, py_files: list[Path]) -> dict[str, str]:
    """Map dotted Python module names to repo-relative POSIX paths."""
    module_to_path: dict[str, str] = {}
    for py_path in py_files:
        rel_posix = py_path.relative_to(repo_root).as_posix()
        parts = list(py_path.relative_to(repo_root).parts)
        candidates: list[list[str]] = [parts]
        if len(parts) > 1 and parts[0] == "src":
            candidates.append(parts[1:])

        for mod_parts in candidates:
            if not mod_parts:
                continue
            if mod_parts[-1] == "__init__.py":
                dotted = ".".join(mod_parts[:-1])
            else:
                dotted = ".".join([*mod_parts[:-1], mod_parts[-1][:-3]])
            if dotted:
                module_to_path.setdefault(dotted, rel_posix)
    return module_to_path


def _resolve_import_target(
    current_rel: str,
    module_name: Optional[str],
    imported_names: list[str],
    level: int,
    module_index: dict[str, str],
) -> list[str]:
    """Resolve an AST import statement to matching internal repository file paths."""
    targets: list[str] = []
    current_parts = current_rel.split("/")
    # Package parts of the current file (e.g. a/b/mod.py -> ['a', 'b'], a/b/__init__.py -> ['a', 'b'])
    package_parts = current_parts[:-1]
    if package_parts and package_parts[0] == "src":
        alt_package_parts = package_parts[1:]
    else:
        alt_package_parts = package_parts

    def _lookup_dotted(dotted: str) -> Optional[str]:
        if not dotted:
            return None
        if dotted in module_index:
            return module_index[dotted]
        return None

    if level > 0:
        for base_pkg in {tuple(package_parts), tuple(alt_package_parts)}:
            up = level - 1
            if up > len(base_pkg):
                continue
            anchor = list(base_pkg[: len(base_pkg) - up])
            if module_name:
                base_dotted = ".".join([*anchor, module_name])
                hit = _lookup_dotted(base_dotted)
                if hit:
                    targets.append(hit)
                for name in imported_names:
                    sub_hit = _lookup_dotted(f"{base_dotted}.{name}")
                    if sub_hit:
                        targets.append(sub_hit)
            else:
                for name in imported_names:
                    hit = _lookup_dotted(".".join([*anchor, name]))
                    if hit:
                        targets.append(hit)
        return sorted(set(targets))

    if module_name:
        hit = _lookup_dotted(module_name)
        if hit:
            targets.append(hit)
        for name in imported_names:
            if name != "*":
                sub_hit = _lookup_dotted(f"{module_name}.{name}")
                if sub_hit:
                    targets.append(sub_hit)
    return sorted(set(targets))


_JS_TS_IMPORT_PATTERNS: tuple[re.Pattern[str], ...] = (
    # import ... from 'mod' / import type ... from 'mod' / export ... from 'mod'
    re.compile(
        r"""\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"\r\n]+)['"]""",
        re.MULTILINE,
    ),
    # CommonJS require('mod')
    re.compile(r"""\brequire\s*\(\s*['"]([^'"\r\n]+)['"]\s*\)"""),
    # Dynamic import('mod')
    re.compile(r"""\bimport\s*\(\s*['"]([^'"\r\n]+)['"]\s*\)"""),
)


def _strip_js_ts_comments(source: str) -> str:
    """Remove // and /* */ comments from JS/TS source while preserving string literals."""
    out: list[str] = []
    i = 0
    n = len(source)
    in_quote: Optional[str] = None
    in_line_comment = False
    in_block_comment = False

    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""

        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
                out.append("\n")
            i += 1
            continue

        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                out.append(" ")
                i += 2
            else:
                if ch == "\n":
                    out.append("\n")
                i += 1
            continue

        if in_quote is not None:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == in_quote:
                in_quote = None
            i += 1
            continue

        if ch == "/" and nxt == "/":
            in_line_comment = True
            i += 2
            continue
        if ch == "/" and nxt == "*":
            in_block_comment = True
            i += 2
            continue
        if ch in ("'", '"', "`"):
            in_quote = ch
            out.append(ch)
            i += 1
            continue

        out.append(ch)
        i += 1

    return "".join(out)


def _extract_js_ts_specifiers(source: str) -> list[str]:
    """Extract static import, re-export, require, and dynamic import specifiers from JS/TS."""
    cleaned = _strip_js_ts_comments(source)
    specifiers: list[str] = []
    seen: set[str] = set()
    for pattern in _JS_TS_IMPORT_PATTERNS:
        for match in pattern.finditer(cleaned):
            spec = match.group(1).strip()
            if spec and spec not in seen:
                seen.add(spec)
                specifiers.append(spec)
    return specifiers


def _load_js_ts_path_config(repo_root: Path) -> tuple[Optional[str], dict[str, list[str]]]:
    """Load baseUrl and path aliases from tsconfig.json or jsconfig.json if present."""
    for cfg_name in ("tsconfig.json", "jsconfig.json"):
        cfg_path = repo_root / cfg_name
        if not cfg_path.is_file():
            continue
        try:
            raw = cfg_path.read_text(encoding="utf-8", errors="replace")
            no_comments = _strip_js_ts_comments(raw)
            no_trailing = re.sub(r",\s*([}\]])", r"\1", no_comments)
            data = json.loads(no_trailing)
            comp = data.get("compilerOptions", {}) if isinstance(data, dict) else {}
            if not isinstance(comp, dict):
                continue
            base_url = comp.get("baseUrl")
            raw_paths = comp.get("paths") or {}
            paths: dict[str, list[str]] = {}
            if isinstance(raw_paths, dict):
                for key, val in raw_paths.items():
                    if isinstance(key, str) and isinstance(val, list):
                        paths[key] = [str(v) for v in val if isinstance(v, str)]
            return (str(base_url) if isinstance(base_url, str) else None), paths
        except Exception:
            continue
    return None, {}


def _normalize_posix_parts(parts: list[str]) -> Optional[str]:
    """Collapse '.' and '..' path segments; return None if path escapes repo root."""
    stack: list[str] = []
    for part in parts:
        if not part or part == ".":
            continue
        if part == "..":
            if not stack:
                return None
            stack.pop()
        else:
            stack.append(part)
    return "/".join(stack)


def _match_candidate_js_ts_path(
    candidate_rel: str, js_ts_file_set: set[str], all_file_set: set[str]
) -> tuple[Optional[str], Optional[str]]:
    """Resolve a candidate repo-relative path to an internal JS/TS file or asset."""
    if candidate_rel in js_ts_file_set:
        return candidate_rel, None

    # Handle ESM TypeScript imports written with .js/.jsx/.mjs/.cjs pointing to .ts/.tsx
    ext_swap_map = {
        ".js": (".ts", ".tsx", ".d.ts"),
        ".jsx": (".tsx", ".ts", ".d.ts"),
        ".mjs": (".mts", ".ts"),
        ".cjs": (".cts", ".ts"),
    }
    for src_ext, target_exts in ext_swap_map.items():
        if candidate_rel.endswith(src_ext):
            stem = candidate_rel[: -len(src_ext)]
            for t_ext in target_exts:
                alt = f"{stem}{t_ext}"
                if alt in js_ts_file_set:
                    return alt, None

    # Try adding JS/TS file extensions and index/barrel files
    probe_exts = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".d.ts")
    for ext in probe_exts:
        if f"{candidate_rel}{ext}" in js_ts_file_set:
            return f"{candidate_rel}{ext}", None
    for ext in probe_exts:
        barrel = f"{candidate_rel}/index{ext}" if candidate_rel else f"index{ext}"
        if barrel in js_ts_file_set:
            return barrel, None

    if candidate_rel in all_file_set:
        return None, "non-JS/TS asset import"
    return None, "unresolved internal import"


def _resolve_js_ts_specifier(
    current_rel: str,
    specifier: str,
    js_ts_file_set: set[str],
    all_file_set: set[str],
    base_url: Optional[str],
    path_aliases: dict[str, list[str]],
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """Classify and resolve a JS/TS import specifier.

    Returns ``(internal_target, external_package, unresolved_reason)``.
    """
    spec = specifier.split("?", 1)[0].split("#", 1)[0].strip()
    if not spec:
        return None, None, None

    if spec.startswith("node:"):
        return None, None, None

    current_dir_parts = current_rel.split("/")[:-1]

    # 1. Relative or root-relative import
    if spec.startswith("./") or spec.startswith("../") or spec.startswith("/"):
        if spec.startswith("/"):
            cand = _normalize_posix_parts(spec.lstrip("/").split("/"))
        else:
            cand = _normalize_posix_parts([*current_dir_parts, *spec.split("/")])
        if cand is None:
            return None, None, "escapes repository root"
        hit, reason = _match_candidate_js_ts_path(cand, js_ts_file_set, all_file_set)
        return hit, None, reason

    # 2. tsconfig/jsconfig path aliases
    base_parts = (
        [p for p in base_url.strip("/").split("/") if p and p != "."] if base_url else []
    )
    for pattern, targets in path_aliases.items():
        if "*" in pattern:
            prefix, suffix = pattern.split("*", 1)
            if spec.startswith(prefix) and spec.endswith(suffix):
                wildcard_val = spec[len(prefix) : len(spec) - len(suffix) if suffix else len(spec)]
                for tgt in targets:
                    mapped = tgt.replace("*", wildcard_val)
                    cand = _normalize_posix_parts([*base_parts, *mapped.split("/")])
                    if cand is not None:
                        hit, _ = _match_candidate_js_ts_path(cand, js_ts_file_set, all_file_set)
                        if hit:
                            return hit, None, None
        elif spec == pattern:
            for tgt in targets:
                cand = _normalize_posix_parts([*base_parts, *tgt.split("/")])
                if cand is not None:
                    hit, _ = _match_candidate_js_ts_path(cand, js_ts_file_set, all_file_set)
                    if hit:
                        return hit, None, None

    # 3. tsconfig baseUrl resolution if configured (e.g. baseUrl: "src")
    if base_url is not None:
        cand = _normalize_posix_parts([*base_parts, *spec.split("/")])
        if cand is not None:
            hit, _ = _match_candidate_js_ts_path(cand, js_ts_file_set, all_file_set)
            if hit:
                return hit, None, None

    # 4. Node built-in vs external npm package
    top_pkg = spec.split("/", 1)[0]
    if top_pkg in NODE_BUILTIN_MODULES:
        return None, None, None
    if spec.startswith("@") and "/" in spec:
        parts = spec.split("/")
        pkg_name = f"{parts[0]}/{parts[1]}"
    else:
        pkg_name = top_pkg
    return None, pkg_name, None


def analyze_dependencies(repo: Any = None) -> dict[str, Any]:
    """Analyze internal Python and JS/TS dependencies and build React Flow graph data."""
    repo_obj = _resolve_repo_object(repo)
    repo_root = Path(repo_obj.working_tree_dir or ".").resolve()

    all_files, files_truncated = _walk_repo_files(repo_root)
    all_file_set = {p.relative_to(repo_root).as_posix() for p in all_files}
    lang_counts: Counter[str] = Counter()
    py_files: list[Path] = []
    js_ts_files: list[Path] = []

    for fpath in all_files:
        ext = fpath.suffix.lower()
        if ext in LANGUAGE_BY_EXTENSION:
            lang_counts[LANGUAGE_BY_EXTENSION[ext]] += 1
        if ext == ".py":
            py_files.append(fpath)
        elif ext in JS_TS_EXTENSIONS:
            js_ts_files.append(fpath)

    unsupported_languages = sorted(
        lang for lang in lang_counts if lang not in SUPPORTED_DEP_LANGUAGES
    )
    limitations: list[str] = []
    if unsupported_languages:
        limitations.append(
            "Dependency parsing currently supports Python, JavaScript, and TypeScript. "
            f"Detected other languages ({', '.join(unsupported_languages)}) were not dependency-parsed."
        )
    if files_truncated:
        limitations.append(
            f"File scanning stopped at the configured limit of {MAX_FILES_ANALYZED} files."
        )

    module_index = _build_python_module_index(repo_root, py_files)
    path_to_module = {v: k for k, v in module_index.items()}
    stdlib_modules = getattr(sys, "stdlib_module_names", frozenset())

    edge_imports: dict[tuple[str, str], set[str]] = defaultdict(set)
    external_packages: Counter[str] = Counter()
    parse_errors: list[dict[str, str]] = []
    unresolved_imports: list[dict[str, str]] = []
    loc_by_file: dict[str, int] = {}

    # 1. Python AST dependency extraction
    for py_path in py_files:
        rel_posix = py_path.relative_to(repo_root).as_posix()
        try:
            source = py_path.read_text(encoding="utf-8", errors="replace")
            loc_by_file[rel_posix] = len(source.splitlines())
            tree = ast.parse(source, filename=rel_posix)
        except SyntaxError as exc:
            parse_errors.append(
                {"file": rel_posix, "error": f"SyntaxError: {exc.msg} (line {exc.lineno})"}
            )
            continue
        except Exception as exc:
            parse_errors.append({"file": rel_posix, "error": str(exc)})
            continue

        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    mod = alias.name
                    internal_hits = _resolve_import_target(rel_posix, mod, [], 0, module_index)
                    if internal_hits:
                        for target in internal_hits:
                            if target != rel_posix:
                                edge_imports[(rel_posix, target)].add(mod)
                    else:
                        top_pkg = mod.split(".", 1)[0]
                        if top_pkg and top_pkg not in stdlib_modules:
                            external_packages[top_pkg] += 1
            elif isinstance(node, ast.ImportFrom):
                mod = node.module
                names = [a.name for a in node.names]
                internal_hits = _resolve_import_target(
                    rel_posix, mod, names, node.level, module_index
                )
                if internal_hits:
                    label = f"{'.' * node.level}{mod or ''}"
                    for target in internal_hits:
                        if target != rel_posix:
                            edge_imports[(rel_posix, target)].add(label or target)
                elif node.level > 0:
                    unresolved_imports.append(
                        {
                            "source": rel_posix,
                            "specifier": f"{'.' * node.level}{mod or ''}",
                            "reason": "unresolved relative Python import",
                        }
                    )
                elif mod:
                    top_pkg = mod.split(".", 1)[0]
                    if top_pkg and top_pkg not in stdlib_modules:
                        external_packages[top_pkg] += 1

    # 2. JavaScript / TypeScript dependency extraction
    js_ts_file_set = {p.relative_to(repo_root).as_posix() for p in js_ts_files}
    base_url, path_aliases = _load_js_ts_path_config(repo_root)

    for js_path in js_ts_files:
        rel_posix = js_path.relative_to(repo_root).as_posix()
        try:
            source = js_path.read_text(encoding="utf-8", errors="replace")
            loc_by_file[rel_posix] = len(source.splitlines())
        except Exception as exc:
            parse_errors.append({"file": rel_posix, "error": str(exc)})
            continue

        for spec in _extract_js_ts_specifiers(source):
            internal_target, ext_pkg, unresolved_reason = _resolve_js_ts_specifier(
                rel_posix, spec, js_ts_file_set, all_file_set, base_url, path_aliases
            )
            if internal_target and internal_target != rel_posix:
                edge_imports[(rel_posix, internal_target)].add(spec)
            elif ext_pkg:
                external_packages[ext_pkg] += 1
            elif unresolved_reason:
                unresolved_imports.append(
                    {"source": rel_posix, "specifier": spec, "reason": unresolved_reason}
                )

    in_degree: Counter[str] = Counter()
    out_degree: Counter[str] = Counter()
    for src, dst in edge_imports:
        out_degree[src] += 1
        in_degree[dst] += 1

    analyzed_code_files = [*py_files, *js_ts_files]
    top_dir_counts: Counter[str] = Counter()
    for code_path in analyzed_code_files:
        parts = code_path.relative_to(repo_root).parts
        top_dir_counts[parts[0] if len(parts) > 1 else "(root)"] += 1

    major_files = sorted(
        [p.relative_to(repo_root).as_posix() for p in analyzed_code_files],
        key=lambda p: (in_degree[p] + out_degree[p], in_degree[p]),
        reverse=True,
    )
    major_set = {p for p in major_files[:5] if (in_degree[p] + out_degree[p]) > 0}

    nodes: list[dict[str, Any]] = []
    for idx, code_path in enumerate(analyzed_code_files):
        rel_posix = code_path.relative_to(repo_root).as_posix()
        lang_label = LANGUAGE_BY_EXTENSION.get(code_path.suffix.lower(), "Other")
        col = idx % 5
        row = idx // 5
        nodes.append(
            {
                "id": rel_posix,
                "type": "default",
                "position": {"x": col * 240, "y": row * 110},
                "data": {
                    "label": code_path.name,
                    "path": rel_posix,
                    "module": path_to_module.get(rel_posix, rel_posix),
                    "language": lang_label,
                    "in_degree": in_degree[rel_posix],
                    "out_degree": out_degree[rel_posix],
                    "lines_of_code": loc_by_file.get(rel_posix, 0),
                    "is_major_module": rel_posix in major_set,
                },
            }
        )

    edges: list[dict[str, Any]] = []
    for (src, dst), imports in sorted(edge_imports.items()):
        edges.append(
            {
                "id": f"{src}->{dst}",
                "source": src,
                "target": dst,
                "type": "smoothstep",
                "data": {"imports": sorted(imports)},
            }
        )

    major_modules = [
        {
            "path": path,
            "module": path_to_module.get(path, path),
            "dependents_count": in_degree[path],
            "dependencies_count": out_degree[path],
        }
        for path in major_files[:10]
        if (in_degree[path] + out_degree[path]) > 0
    ]

    result = {
        "total_files_analyzed": len(all_files),
        "python_files_count": len(py_files),
        "js_ts_files_count": len(js_ts_files),
        "supported_files_count": len(analyzed_code_files),
        "dependency_relationships": len(edges),
        "nodes": nodes,
        "edges": edges,
        "major_modules": major_modules,
        "directory_summary": dict(top_dir_counts.most_common(15)),
        "external_dependencies": [pkg for pkg, _ in external_packages.most_common(30)],
        "unresolved_imports": unresolved_imports[:100],
        "unresolved_imports_count": len(unresolved_imports),
        "languages_detected": dict(lang_counts.most_common()),
        "unsupported_languages": unsupported_languages,
        "limitations": limitations,
        "parse_errors": parse_errors,
    }
    _ACTIVE_STATE["dependency_graph"] = result
    return result


# ---------------------------------------------------------------------------
# 11. Repository Search (Keyword + Exact Git Operations)
# ---------------------------------------------------------------------------


def _extract_keywords(query: str) -> list[str]:
    """Extract ranked search keywords from a natural-language query."""
    tokens = re.findall(r"[A-Za-z0-9_./-]+", query)
    keywords: list[str] = []
    seen: set[str] = set()
    for tok in tokens:
        clean = tok.strip(".,?!:;\"'()[]{}")
        low = clean.lower()
        if len(low) < 2 or low in STOPWORDS:
            continue
        if low not in seen:
            seen.add(low)
            keywords.append(clean)
    return keywords


def _read_readme_excerpt(repo_root: Path) -> Optional[dict[str, str]]:
    """Find and read a bounded excerpt of the repository README if present."""
    for candidate in sorted(repo_root.iterdir()):
        if candidate.is_file() and candidate.name.lower().startswith("readme"):
            try:
                content = candidate.read_text(encoding="utf-8", errors="replace")
                return {
                    "path": candidate.name,
                    "content": content[:6000] + ("\n... [truncated]" if len(content) > 6000 else ""),
                }
            except Exception:
                return None
    return None


def search_repository(query: str, repo: Any = None) -> dict[str, Any]:
    """Search commits, file names, changed paths, README, code, and diffs."""
    repo_obj = _resolve_repo_object(repo)
    repo_root = Path(repo_obj.working_tree_dir or ".").resolve()

    history = _ACTIVE_STATE.get("history")
    if not history or str(repo_obj.working_tree_dir) != str(_ACTIVE_STATE.get("local_path")):
        history = extract_git_history(repo_obj)

    commits = history.get("commits", [])
    keywords = _extract_keywords(query)
    sha_candidates = SHA_TOKEN_RE.findall(query)

    # 1. Exact SHA lookup via Git
    exact_commits: list[dict[str, Any]] = []
    seen_exact_shas: set[str] = set()
    for token in sha_candidates:
        try:
            resolved = repo_obj.commit(token)
            if resolved.hexsha not in seen_exact_shas:
                seen_exact_shas.add(resolved.hexsha)
                exact_commits.append(get_commit_diff(repo_obj, resolved.hexsha))
        except Exception:
            continue

    # 2. Keyword scoring across commit messages and changed file paths
    scored_commits: list[tuple[int, dict[str, Any]]] = []
    for c in commits:
        msg_low = c.get("message", "").lower()
        files_low = " ".join(c.get("changed_files", [])).lower()
        score = 0
        for kw in keywords:
            kw_low = kw.lower()
            if kw_low in msg_low:
                score += 3
            if kw_low in files_low:
                score += 2
        if score > 0:
            scored_commits.append((score, c))

    scored_commits.sort(key=lambda item: (item[0], item[1].get("timestamp", "")), reverse=True)
    matched_commits = [c for _, c in scored_commits[:8]]

    # 3. Git pickaxe (-S) search for feature/function introduction queries
    pickaxe_commits: list[dict[str, Any]] = []
    if not _is_repo_empty(repo_obj) and keywords:
        # Prefer code-like identifiers first, then longest keywords
        ranked_kws = sorted(
            keywords,
            key=lambda k: ("_" in k or "/" in k or "." in k, len(k)),
            reverse=True,
        )[:3]
        seen_pickaxe: set[str] = set()
        for kw in ranked_kws:
            if len(kw) < 3:
                continue
            try:
                # All branches, oldest first: the first hit is where the text was introduced.
                out = repo_obj.git.log("--all", "--reverse", "-i", "-S", kw, "--pretty=format:%H")
                out = "\n".join(out.splitlines()[:5])
                for line in out.splitlines():
                    sha = line.strip()
                    if sha and sha not in seen_pickaxe:
                        seen_pickaxe.add(sha)
                        c_obj = repo_obj.commit(sha)
                        pickaxe_commits.append(
                            {
                                "sha": c_obj.hexsha,
                                "short_sha": c_obj.hexsha[:7],
                                "message": (c_obj.message or "").strip(),
                                "author_name": c_obj.author.name if c_obj.author else "",
                                "timestamp": c_obj.committed_datetime.isoformat(),
                                "matched_term": kw,
                            }
                        )
            except git.GitCommandError:
                continue

    # 4. File paths & source code search
    all_files, _ = _walk_repo_files(repo_root)
    matched_files: list[dict[str, Any]] = []
    matched_snippets: list[dict[str, Any]] = []

    for fpath in all_files:
        rel_posix = fpath.relative_to(repo_root).as_posix()
        rel_low = rel_posix.lower()
        name_score = sum(4 for kw in keywords if kw.lower() in rel_low)

        content_score = 0
        snippet_lines: list[str] = []
        if (
            fpath.name.lower() not in IGNORED_LOCKFILES
            and fpath.stat().st_size <= MAX_SEARCH_FILE_BYTES
        ):
            try:
                raw = fpath.read_bytes()
                if b"\x00" not in raw[:1024]:
                    lines = raw.decode("utf-8", errors="replace").splitlines()
                    for line_no, line in enumerate(lines, start=1):
                        line_low = line.lower()
                        hits = sum(1 for kw in keywords if kw.lower() in line_low)
                        if hits > 0:
                            content_score += hits
                            if len(snippet_lines) < 6:
                                snippet_lines.append(f"L{line_no}: {line[:200]}")
            except Exception:
                pass

        total_score = name_score + min(content_score, 10)
        if total_score > 0:
            matched_files.append({"path": rel_posix, "score": total_score})
            if snippet_lines:
                matched_snippets.append(
                    {
                        "path": rel_posix,
                        "score": total_score,
                        "snippets": snippet_lines,
                    }
                )

    matched_files.sort(key=lambda item: item["score"], reverse=True)
    matched_snippets.sort(key=lambda item: item["score"], reverse=True)

    # 5. Relevant diffs for top exact / pickaxe / matched commits
    relevant_diffs: list[dict[str, Any]] = list(exact_commits)
    added_diff_shas = {d.get("sha") for d in relevant_diffs if d.get("sha")}
    for c in [*pickaxe_commits[:2], *matched_commits[:2]]:
        sha = c["sha"]
        if sha not in added_diff_shas:
            added_diff_shas.add(sha)
            relevant_diffs.append(get_commit_diff(repo_obj, sha))

    return {
        "query": query,
        "keywords": keywords,
        "exact_commits": exact_commits,
        "matched_commits": matched_commits,
        "pickaxe_commits": pickaxe_commits[:6],
        "matched_files": matched_files[:15],
        "matched_code_snippets": matched_snippets[:8],
        "readme_excerpt": _read_readme_excerpt(repo_root),
        "relevant_diffs": relevant_diffs[:4],
    }


# ---------------------------------------------------------------------------
# 12. Gemini LLM Integration (google-genai)
# ---------------------------------------------------------------------------


def ask_gemini(question: str, context: str) -> dict[str, Any]:
    """Send repository evidence and user question to the configured Gemini Flash model."""
    load_credentials()
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model_id = os.getenv("GEMINI_MODEL", "").strip()

    if not api_key:
        return {
            "success": False,
            "answer": None,
            "model": model_id or None,
            "error": (
                f"GEMINI_API_KEY is missing. Please set it in {KEYS_ENV_PATH} "
                "before asking Gemini questions."
            ),
        }
    if not model_id:
        return {
            "success": False,
            "answer": None,
            "model": None,
            "error": (
                f"GEMINI_MODEL is missing. Please set a Gemini Flash model ID in {KEYS_ENV_PATH}."
            ),
        }

    prompt = (
        f"USER QUESTION:\n{question.strip()}\n\n"
        f"REPOSITORY EVIDENCE CONTEXT:\n{context.strip()}"
    )

    client = genai.Client(api_key=api_key)
    max_attempts = 2
    for attempt in range(1, max_attempts + 1):
        try:
            response = client.models.generate_content(
                model=model_id,
                contents=prompt,
                config=genai_types.GenerateContentConfig(
                    system_instruction=GEMINI_SYSTEM_INSTRUCTION,
                    temperature=0.2,
                ),
            )
            text = (getattr(response, "text", None) or "").strip()
            if not text:
                return {
                    "success": False,
                    "answer": None,
                    "model": model_id,
                    "error": "Gemini returned an empty response.",
                }
            return {
                "success": True,
                "answer": text,
                "model": model_id,
                "error": None,
            }
        except genai_errors.APIError as exc:
            msg = _redact_secrets(str(exc))
            upper_msg = msg.upper()
            code = getattr(exc, "code", None)
            if code == 503 and attempt < max_attempts:
                time.sleep(2)
                continue
            if (
                code == 429
                or "RESOURCE_EXHAUSTED" in upper_msg
                or "RATE LIMIT" in upper_msg
                or "RATE_LIMIT" in upper_msg
            ):
                err_msg = "Gemini API rate limit or quota exceeded. Please try again later."
            elif code == 404 or "NOT_FOUND" in upper_msg or (code == 400 and "MODEL" in upper_msg):
                err_msg = (
                    f"Configured GEMINI_MODEL '{model_id}' is unavailable or invalid. "
                    "Update GEMINI_MODEL in keys.env to a valid Gemini Flash model ID (e.g. gemini-3.5-flash)."
                )
            elif code in (401, 403) or "API_KEY" in upper_msg:
                err_msg = "Gemini API authentication failed. Verify GEMINI_API_KEY in keys.env."
            else:
                err_msg = f"Gemini API error: {msg}"
            return {"success": False, "answer": None, "model": model_id, "error": err_msg}
        except Exception as exc:
            return {
                "success": False,
                "answer": None,
                "model": model_id,
                "error": f"Failed to query Gemini: {_redact_secrets(str(exc))}",
            }
    return {"success": False, "answer": None, "model": model_id, "error": "Gemini request failed."}


# ---------------------------------------------------------------------------
# 13. Repository Chatbot
# ---------------------------------------------------------------------------


def _compare_two_commits(repo_obj: git.Repo, sha_a: str, sha_b: str) -> dict[str, Any]:
    """Compute actual diff summary and bounded patches between two commits."""
    try:
        commit_a = repo_obj.commit(sha_a)
        commit_b = repo_obj.commit(sha_b)
    except Exception as exc:
        return {"found": False, "error": f"Unable to resolve commits for comparison: {exc}"}

    diff_index = commit_a.diff(commit_b, create_patch=True, find_renames=True)
    changes: list[str] = []
    patches: list[str] = []
    remaining = MAX_DIFF_CHARS

    for item in diff_index:
        ctype = _classify_diff_change_type(item)
        path = item.b_path or item.a_path or ""
        changes.append(f"{ctype}: {path}")
        patch = _decode_diff_patch(item)
        if remaining > 0 and patch:
            snippet = patch[:remaining]
            remaining -= len(snippet)
            patches.append(f"--- {path} ---\n{snippet}")

    return {
        "found": True,
        "from_sha": commit_a.hexsha,
        "to_sha": commit_b.hexsha,
        "changes": changes[:60],
        "patches": "\n".join(patches),
    }


def _find_mentioned_files(question: str, all_rel_paths: list[str]) -> list[str]:
    """Identify repository file paths referenced in the user's question."""
    q_low = question.lower()
    exact_hits = [p for p in all_rel_paths if p.lower() in q_low]
    if exact_hits:
        return exact_hits[:4]

    basename_hits: list[str] = []
    tokens = {t.strip(".,?!:;\"'`()[]").lower() for t in question.split()}
    for p in all_rel_paths:
        if Path(p).name.lower() in tokens:
            basename_hits.append(p)
    return basename_hits[:4]


def repository_chat(question: str, repo: Any = None) -> dict[str, Any]:
    """Answer natural-language repository questions strictly from retrieved Git/code evidence."""
    if not isinstance(question, str) or not question.strip():
        return {
            "success": False,
            "question": question,
            "answer": None,
            "evidence_used": None,
            "error": "Question cannot be empty.",
        }

    repo_obj = _resolve_repo_object(repo)
    repo_root = Path(repo_obj.working_tree_dir or ".").resolve()

    history = _ACTIVE_STATE.get("history")
    if not history or str(repo_obj.working_tree_dir) != str(_ACTIVE_STATE.get("local_path")):
        history = extract_git_history(repo_obj)

    dep_graph = _ACTIVE_STATE.get("dependency_graph")
    if not dep_graph or str(repo_obj.working_tree_dir) != str(_ACTIVE_STATE.get("local_path")):
        dep_graph = analyze_dependencies(repo_obj)

    all_files, _ = _walk_repo_files(repo_root)
    all_rel_paths = [p.relative_to(repo_root).as_posix() for p in all_files]
    q_low = question.lower()

    context_sections: list[str] = []
    evidence_used: dict[str, Any] = {
        "commits_inspected": [],
        "files_inspected": [],
        "dependency_nodes_inspected": [],
    }

    # Repository Metadata
    metadata = _ACTIVE_STATE.get("metadata") or {}
    context_sections.append(
        "REPOSITORY METADATA:\n"
        f"- Owner/Repo: {metadata.get('full_name') or _ACTIVE_STATE.get('owner')}/{_ACTIVE_STATE.get('repo_name')}\n"
        f"- Description: {metadata.get('description')}\n"
        f"- Default Branch: {metadata.get('default_branch')}\n"
        f"- Primary Language (GitHub): {metadata.get('language')}\n"
        f"- Total Commits Extracted: {history.get('total_commits', 0)}\n"
        f"- Total Branches: {history.get('total_branches', 0)} ({history.get('branches', [])[:10]})\n"
        f"- Total Files Analyzed: {dep_graph.get('total_files_analyzed', len(all_rel_paths))}\n"
        f"- Dependency Relationships (Python internal): {dep_graph.get('dependency_relationships', 0)}\n"
        f"- Languages Detected: {dep_graph.get('languages_detected', {})}\n"
        f"- Analysis Limitations: {dep_graph.get('limitations', [])}"
    )

    # Project structure & README
    if any(
        phrase in q_low
        for phrase in ("what does", "about", "overview", "structure", "architecture", "purpose", "do?")
    ):
        tree_preview = "\n".join(f"  - {p}" for p in all_rel_paths[:80])
        context_sections.append(
            f"PROJECT FILE STRUCTURE (showing {min(len(all_rel_paths), 80)} of {len(all_rel_paths)} files):\n"
            f"{tree_preview}"
        )
        readme = _read_readme_excerpt(repo_root)
        if readme:
            evidence_used["files_inspected"].append(readme["path"])
            context_sections.append(f"README ({readme['path']}):\n{readme['content']}")

    # Compare two commits or inspect specific commits
    sha_tokens = SHA_TOKEN_RE.findall(question)
    valid_shas: list[str] = []
    for tok in sha_tokens:
        try:
            valid_shas.append(repo_obj.commit(tok).hexsha)
        except Exception:
            continue

    if len(valid_shas) >= 2 and any(w in q_low for w in ("compare", "diff", "between", "vs")):
        cmp_data = _compare_two_commits(repo_obj, valid_shas[0], valid_shas[1])
        if cmp_data.get("found"):
            evidence_used["commits_inspected"].extend([cmp_data["from_sha"], cmp_data["to_sha"]])
            context_sections.append(
                f"COMMIT COMPARISON ({cmp_data['from_sha']} -> {cmp_data['to_sha']}):\n"
                f"Changed files: {cmp_data['changes']}\n"
                f"Diffs:\n{cmp_data['patches']}"
            )
    elif valid_shas:
        for sha in valid_shas[:2]:
            d = get_commit_diff(repo_obj, sha)
            if d.get("found"):
                evidence_used["commits_inspected"].append(d["sha"])
                patches = "\n".join(
                    f"[{f['change_type']}] {f['path']}\n{f['patch']}" for f in d["files"]
                )
                context_sections.append(
                    f"COMMIT DETAILS ({d['sha']}):\n"
                    f"Author: {d['author_name']}, Date: {d['timestamp']}\n"
                    f"Message: {d['message']}\n"
                    f"Added: {d['added_files']}, Modified: {d['modified_files']}, "
                    f"Deleted: {d['deleted_files']}, Renamed: {d['renamed_files']}\n"
                    f"Patches:\n{patches}"
                )
    elif any(w in q_low for w in ("this commit", "that commit", "the commit")) and _ACTIVE_STATE.get(
        "last_referenced_sha"
    ):
        d = get_commit_diff(repo_obj, _ACTIVE_STATE["last_referenced_sha"])
        if d.get("found"):
            evidence_used["commits_inspected"].append(d["sha"])
            context_sections.append(
                f"REFERENCED COMMIT ({d['sha']}):\n"
                f"Author: {d['author_name']}, Date: {d['timestamp']}\n"
                f"Message: {d['message']}\n"
                f"Added: {d['added_files']}, Modified: {d['modified_files']}, "
                f"Deleted: {d['deleted_files']}, Renamed: {d['renamed_files']}"
            )

    # Latest changes
    if any(w in q_low for w in ("latest", "recent", "last commit", "newest")) and history.get("commits"):
        recent = history["commits"][:5]
        recent_lines = [
            f"- {c['sha']} ({c['short_sha']}) | {c['timestamp']} | {c['author_name']} | "
            f"{c['summary']} | files={c['changed_files']}"
            for c in recent
        ]
        context_sections.append("LATEST COMMITS:\n" + "\n".join(recent_lines))
        latest_diff = get_commit_diff(repo_obj, recent[0]["sha"])
        if latest_diff.get("found"):
            evidence_used["commits_inspected"].append(latest_diff["sha"])
            patches = "\n".join(
                f"[{f['change_type']}] {f['path']}\n{f['patch']}" for f in latest_diff["files"]
            )
            context_sections.append(f"LATEST COMMIT DIFF ({latest_diff['sha']}):\n{patches}")

    # File evolution / specific file mentions
    mentioned_files = _find_mentioned_files(question, all_rel_paths)
    if not mentioned_files and any(w in q_low for w in ("this file", "that file")) and _ACTIVE_STATE.get(
        "last_referenced_file"
    ):
        mentioned_files = [_ACTIVE_STATE["last_referenced_file"]]

    for rel_file in mentioned_files[:2]:
        f_hist = get_file_history(rel_file, repo_obj)
        evidence_used["files_inspected"].append(rel_file)
        if f_hist.get("found"):
            hist_lines = [
                f"- {c['sha']} ({c['short_sha']}) | {c['timestamp']} | {c['author_name']} | {c['summary']}"
                for c in f_hist["commits"][:12]
            ]
            context_sections.append(
                f"FILE HISTORY FOR {rel_file} ({f_hist['total_commits']} commits):\n"
                + "\n".join(hist_lines)
            )
        if repo_obj.head.is_valid():
            f_content = get_file_at_commit(rel_file, repo_obj.head.commit.hexsha, repo_obj)
            if f_content.get("found") and f_content.get("content"):
                context_sections.append(
                    f"CURRENT CONTENT OF {rel_file} (at HEAD {f_content['commit_sha'][:7]}):\n"
                    f"{f_content['content'][:6000]}"
                )

    # Dependency queries
    if any(w in q_low for w in ("depend", "import", "module", "uses", "used by")):
        edges = dep_graph.get("edges", [])
        matching_edges = [
            e
            for e in edges
            if any(
                kw.lower() in e["source"].lower() or kw.lower() in e["target"].lower()
                for kw in _extract_keywords(question)
            )
            or any(f in (e["source"], e["target"]) for f in mentioned_files)
        ]
        if matching_edges:
            edge_lines = [
                f"- {e['source']} imports {e['target']} ({e['data'].get('imports', [])})"
                for e in matching_edges[:30]
            ]
            evidence_used["dependency_nodes_inspected"].extend(
                sorted({e["source"] for e in matching_edges[:30]} | {e["target"] for e in matching_edges[:30]})
            )
            context_sections.append("MATCHING INTERNAL DEPENDENCIES:\n" + "\n".join(edge_lines))
        elif dep_graph.get("major_modules"):
            context_sections.append(
                f"DEPENDENCY SUMMARY:\nMajor modules: {dep_graph['major_modules']}\n"
                f"External packages: {dep_graph.get('external_dependencies', [])}"
            )

    # Keyword + pickaxe repository search for feature introduction & general questions
    search_res = search_repository(question, repo_obj)
    if search_res.get("pickaxe_commits"):
        pk_lines = [
            f"- {c['sha']} ({c['short_sha']}) | term='{c['matched_term']}' | "
            f"{c['timestamp']} | {c['author_name']} | {c['message'].splitlines()[0]}"
            for c in search_res["pickaxe_commits"]
        ]
        context_sections.append(
            "GIT PICKAXE HISTORY (commits adding/removing matching terms):\n" + "\n".join(pk_lines)
        )
    if search_res.get("matched_commits"):
        mc_lines = [
            f"- {c['sha']} ({c['short_sha']}) | {c['timestamp']} | {c['summary']} | files={c['changed_files']}"
            for c in search_res["matched_commits"][:6]
        ]
        context_sections.append("KEYWORD-MATCHED COMMITS:\n" + "\n".join(mc_lines))
    if search_res.get("matched_code_snippets"):
        snip_blocks = []
        for item in search_res["matched_code_snippets"][:5]:
            evidence_used["files_inspected"].append(item["path"])
            snip_blocks.append(f"File: {item['path']}\n" + "\n".join(item["snippets"]))
        context_sections.append("MATCHED SOURCE CODE SNIPPETS:\n" + "\n---\n".join(snip_blocks))
    if search_res.get("relevant_diffs") and not valid_shas:
        for rd in search_res["relevant_diffs"][:2]:
            if rd.get("found"):
                evidence_used["commits_inspected"].append(rd["sha"])
                patches = "\n".join(
                    f"[{f['change_type']}] {f['path']}\n{f['patch']}" for f in rd["files"]
                )
                context_sections.append(
                    f"RELEVANT HISTORICAL DIFF ({rd['sha']} - {rd['message'].splitlines()[0]}):\n{patches}"
                )

    # Recent conversation turns for follow-up continuity
    if _ACTIVE_STATE["chat_history"]:
        recent_chat = _ACTIVE_STATE["chat_history"][-3:]
        chat_lines = [f"Q: {turn['question']}\nA: {turn['answer'][:400]}" for turn in recent_chat]
        context_sections.append("PRIOR CHAT CONTEXT:\n" + "\n---\n".join(chat_lines))

    full_context = "\n\n====================\n\n".join(context_sections)
    ai_response = ask_gemini(question, full_context)

    if ai_response["success"] and ai_response.get("answer"):
        _ACTIVE_STATE["chat_history"].append(
            {"question": question, "answer": ai_response["answer"]}
        )

    evidence_used["commits_inspected"] = sorted(set(evidence_used["commits_inspected"]))
    evidence_used["files_inspected"] = sorted(set(evidence_used["files_inspected"]))
    evidence_used["dependency_nodes_inspected"] = sorted(
        set(evidence_used["dependency_nodes_inspected"])
    )

    return {
        "success": ai_response["success"],
        "question": question,
        "answer": ai_response.get("answer"),
        "model": ai_response.get("model"),
        "evidence_used": evidence_used,
        "error": ai_response.get("error"),
    }


# ---------------------------------------------------------------------------
# 14. Reusable Orchestrator Helper (for future FastAPI integration)
# ---------------------------------------------------------------------------


def analyze_repository(url: str) -> dict[str, Any]:
    """Run validation, cloning, history extraction, commit graph, and dependency analysis."""
    clone_res = clone_repository(url)
    if not clone_res["success"]:
        return {
            "success": False,
            "clone": clone_res,
            "history": None,
            "commit_graph": None,
            "dependency_graph": None,
            "error": clone_res.get("error"),
        }

    repo_obj = git.Repo(clone_res["local_path"])
    history = extract_git_history(repo_obj)
    commit_graph = build_commit_graph(history)
    dep_graph = analyze_dependencies(repo_obj)

    return {
        "success": True,
        "clone": clone_res,
        "history": history,
        "commit_graph": commit_graph,
        "dependency_graph": dep_graph,
        "error": None,
    }


# ---------------------------------------------------------------------------
# 15. Simple Interactive Command-Line Testing Interface
# ---------------------------------------------------------------------------


def run_cli() -> None:
    """Interactive terminal interface for validating, analyzing, and chatting with a repo."""
    creds = load_credentials()
    if not creds["keys_env_exists"]:
        print()
        print(format_missing_keys_instructions())
        print()
    elif not creds["has_gemini_api_key"] or not creds["has_gemini_model"]:
        print(
            f"\nWarning: GEMINI_API_KEY or GEMINI_MODEL is not set in {KEYS_ENV_PATH}. "
            "Git analysis will work, but AI chat requires Gemini credentials.\n"
        )

    while True:
        print("\nEnter GitHub repository URL:")
        try:
            url = input().strip()
        except (EOFError, KeyboardInterrupt):
            print("\nExiting.")
            return

        if url.lower() in {"exit", "quit"}:
            print("Exiting.")
            return

        print("\nChecking repository...\n")
        validation = validate_github_repo(url)
        if not validation["valid"]:
            print("Repository is INVALID.")
            print(f"Reason: {validation['error']}")
            print("Please try again (or type 'exit' to quit).")
            continue

        print("Repository is VALID.\n")
        print(f"Owner: {validation['owner']}")
        print(f"Repository: {validation['repo']}")

        try:
            proceed = input("\nProceed with analysis? (y/n): ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print("\nExiting.")
            return

        if proceed not in {"y", "yes"}:
            continue

        print("\nCloning repository...\n")
        clone_res = clone_repository(url)
        if not clone_res["success"]:
            print(f"Clone failed: {clone_res['error']}")
            continue

        if clone_res["reused_existing"]:
            print("Repository workspace reused and refreshed successfully.\n")
        else:
            print("Repository cloned successfully.\n")

        for warn in clone_res.get("warnings", []):
            print(f"Note: {warn}")

        repo_obj = git.Repo(clone_res["local_path"])
        history = extract_git_history(repo_obj)
        build_commit_graph(history)
        dep_graph = analyze_dependencies(repo_obj)

        print("ANALYSIS SUMMARY\n")
        print(f"Total commits: {history['total_commits']}")
        print(f"Total branches: {history['total_branches']}")
        print(f"Total files analysed: {dep_graph['total_files_analyzed']}")
        print(f"Dependency relationships: {dep_graph['dependency_relationships']}\n")

        if dep_graph.get("limitations"):
            for note in dep_graph["limitations"]:
                print(f"Note: {note}")
            print()

        print("Commit graph data generated successfully.\n")
        print("Dependency graph data generated successfully.\n")
        print("You can now ask questions about the repository (type 'exit' to quit).\n")

        while True:
            try:
                question = input("Question: ").strip()
            except (EOFError, KeyboardInterrupt):
                print("\nTesting completed.")
                return

            if not question:
                continue
            if question.lower() in {"exit", "quit"}:
                print("\nTesting completed.")
                return

            chat_res = repository_chat(question, repo_obj)
            if chat_res["success"]:
                print(f"\nAnswer: {chat_res['answer']}\n")
            else:
                print(f"\nError: {chat_res['error']}\n")


if __name__ == "__main__":
    run_cli()
